import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AndroidDevice, sleep, waitFor } from '../../../scripts/android-device.mjs';

const outDir = path.dirname(fileURLToPath(import.meta.url));
const device = new AndroidDevice('aa8d50d0', 'http://127.0.0.1:7683');
const results = {};
let cdp;
let injectedId;

const INIT_SOURCE = String.raw`(() => {
  if (window.__c260InitInstalled) return;
  window.__c260InitInstalled = true;
  const mode = localStorage.getItem('c260Mode') || 'real';
  window.__bridgeCalls = [];
  window.__prefsWrites = 0;
  window.__prefsDoneAt = null;
  window.__bodyAt = null;
  window.__prefsDoneAtBody = null;

  const tryPatch = () => {
    const b = window.__wyndPush;
    if (!b || typeof b.postMessage !== 'function' || b.__c260Patched) return;
    try {
      Object.defineProperty(b, '__c260Patched', { value: true, enumerable: false });
      const origPost = b.postMessage.bind(b);
      b.postMessage = (raw) => {
        const m = JSON.parse(raw);
        window.__bridgeCalls.push({ op: m.op, t: Math.round(performance.now()) });
        const fake = (result) => setTimeout(() => { if (b.onmessage) b.onmessage({ data: JSON.stringify({ id: m.id, result }) }); }, 15);
        if (mode === 'bridge-drop') { fake(null); return; }
        if (mode === 'distributor-fail' || mode === 'no-distributor') {
          if (m.op === 'status') { fake({ enabled: false, allowed: true, reason: '' }); return; }
          if (m.op === 'servers') {
            const nd = mode === 'no-distributor';
            fake({ installed: false, distributorInstalled: !nd, selected: false, package: nd ? '' : 'io.heckel.ntfy', label: nd ? '' : 'ntfy', servers: [], active: '' });
            return;
          }
          if (m.op === 'registration') { fake({}); return; }
          if (m.op === 'enable') { fake({ enabled: false, allowed: true, reason: 'distributor' }); return; }
          if (m.op === 'disable') { fake({ enabled: false, allowed: true, reason: '' }); return; }
        }
        return origPost(raw);
      };
      window.__patchSuccess = true;
    } catch (e) { window.__patchErr = String(e); }
  };
  tryPatch();
  const patchTimer = setInterval(tryPatch, 2);
  setTimeout(() => clearInterval(patchTimer), 10000);
})();`;

async function tapRect(rect) {
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x, y, radiusX: 1, radiusY: 1, force: 1 }]
  });
  await sleep(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

const DOM_PROBE = `(() => {
  const text = document.body.innerText;
  const sw = document.querySelector('button[role="switch"]');
  const buttons = [...document.querySelectorAll('button')].map(b => (b.textContent || '').trim());
  const upLinks = document.querySelectorAll('a[href="https://unifiedpush.org/users/distributors/"]').length;
  const rectOfSwitch = sw ? sw.getBoundingClientRect().toJSON() : null;
  const rows = {};
  for (const label of ['Новые записи', 'Комментарии к моим записям', 'Реакции']) {
    const els = [...document.querySelectorAll('*')].filter(e => e.children.length === 0 && (e.textContent || '').trim() === label);
    if (els[0]) rows[label] = +els[0].getBoundingClientRect().top.toFixed(2);
  }
  return {
    url: location.href,
    path: location.pathname,
    text,
    switchChecked: sw ? sw.getAttribute('aria-checked') : null,
    switchDisabled: sw ? sw.disabled : null,
    rectOfSwitch,
    btnRects: buttons.filter(t => t === 'Установить Wynd Push' || t === 'Использовать встроенные').length,
    btnLayout: [...document.querySelectorAll('button')].filter(b => (b.textContent || '').trim() === 'Установить Wynd Push' || (b.textContent || '').trim() === 'Использовать встроенные').map(b => { const r = b.getBoundingClientRect(); return { left: +r.left.toFixed(1), right: +r.right.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1) }; }),
    hasP1: text.includes('В этой версии приложения нет пуш-уведомлений через сервисы Google. Для получения пуш-уведомлений необходимо поставить отдельную программу или использовать встроенный механизм доставки.'),
    hasP2: text.includes('Для доставки уведомлений подойдёт Wynd Push или любое приложение из списка доставщиков UnifiedPush. Встроенные уведомления работают без отдельной программы — Wynd сам проверяет серверы.'),
    hasReadError: text.includes('Не удалось прочитать настройку уведомлений.'),
    hasFalseNotInstalled: text.includes('Приложение для доставки уведомлений на телефоне не установлено'),
    hasInstallButton: buttons.includes('Установить Wynd Push'),
    upLinks,
    rows,
    overflow: document.documentElement.scrollWidth > innerWidth
  };
})()`;

async function setModeAndGo(mode, route, predicate, label, timeoutSec = 30) {
  await cdp.evaluate(`localStorage.setItem('c260Mode', ${JSON.stringify(mode)}); true`);
  const base = new URL((await cdp.evaluate('location.href')).startsWith('http://127.0.0.1') ? await cdp.evaluate('location.href') : 'http://127.0.0.1:7683/').origin;
  await cdp.navigate(base + route);
  await waitFor(() => cdp.evaluate(predicate), label, timeoutSec * 1000);
  await sleep(300);
}

const origin = 'http://127.0.0.1:7683';


let netMode = 'real';
let prefsWritesNet = 0;
let notifyDoneTs = null;
const netListener = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.method === 'Fetch.requestPaused') {
    const { requestId, request } = m.params;
    if (request.method !== 'GET') prefsWritesNet += 1;
    if (netMode === 'fail-prefs') {
      cdp.send('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => {});
    } else if (netMode === 'slow-prefs' && request.method === 'GET') {
      setTimeout(() => { cdp.send('Fetch.continueRequest', { requestId }).catch(() => {}); }, 6000);
    } else {
      cdp.send('Fetch.continueRequest', { requestId }).catch(() => {});
    }
  } else if (m.method === 'Network.responseReceived' && m.params.response.url.includes('/notify_prefs')) {
    notifyDoneTs = Date.now();
  }
};

try {
  device.start();
  cdp = await device.connect();
  cdp.socket.addEventListener('message', netListener);
  await cdp.send('Network.enable');
  await waitFor(() => cdp.evaluate('document.body && document.body.innerText.trim().length > 0'), 'initial body');

  const saved = await cdp.evaluate(`JSON.stringify({
    href: location.href,
    k: localStorage.getItem('wynd:push-banner-dismiss'),
    c: localStorage.getItem('wynd:push-banner-later-count'),
    s: sessionStorage.getItem('wynd:push-banner-dismiss-once')
  })`);
  results.saved = JSON.parse(saved);

  const injected = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: INIT_SOURCE });
  injectedId = injected.identifier;

  if (process.env.ONLY !== 'APP') {
  // 0. Реальный мост debug без обёртки (контроль живого моста)
  await setModeAndGo('real', '/settings/app/notify', `document.body.innerText.includes('Уведомления на этом телефоне')`, 'real notify body');
  await sleep(800);
  const realProbe = await cdp.evaluate(DOM_PROBE);
  results.realBridge = realProbe;
  device.screenshot(path.join(outDir, 'android-00-real-bridge-notify.png'));

  // 1. Сбой чтения моста (C260): ошибка чтения видна, ложного блока установки нет
  await setModeAndGo('bridge-drop', '/settings/app/notify', `document.body.innerText.includes('Уведомления на этом телефоне')`, 'n1 notify body');
  await sleep(600);
  const s1 = await cdp.evaluate(DOM_PROBE);
  results.s1BridgeDrop = s1;
  assert.equal(s1.switchChecked, 'false', 'S1: switch OFF');
  assert.equal(s1.hasReadError, true, 'S1: строка ошибки чтения видна');
  assert.equal(s1.hasFalseNotInstalled, false, 'S1: ложного «не установлено» нет');
  assert.equal(s1.hasInstallButton, false, 'S1: кнопки установки не показаны');
  assert.equal(s1.overflow, false, 'S1: нет горизонтального переполнения');
  device.screenshot(path.join(outDir, 'android-s1-bridge-drop.png'));
  results.s1BridgeDrop = s1;

  // 2. Чужой дистрибьютор (ntfy), включение возвращает reason=distributor — реальный тап, откат в OFF
  await setModeAndGo('distributor-fail', '/settings/app/notify', `!!document.querySelector('button[role="switch"]:not([disabled])')`, 's2 switch ready');
  const beforeTap = await cdp.evaluate(DOM_PROBE);
  await tapRect(beforeTap.rectOfSwitch);
  // Ждём, пока enable уйдёт в мост, и затем ползунок вернётся в OFF
  await waitFor(async () => (await cdp.evaluate('window.__bridgeCalls.filter(c => c.op === "enable").length')) >= 1, 'enable called');
  await sleep(1500);
  const s2 = await cdp.evaluate(DOM_PROBE);
  assert.equal(s2.switchChecked, 'false', 'S2: после отказа reason=distributor Switch откатился в OFF на телефоне');
  assert.equal(s2.hasP1, true, 'S2: абзац P1 текста владельца виден');
  assert.equal(s2.hasP2, true, 'S2: абзац P2 текста владельца виден');
  assert.equal(s2.hasInstallButton, true, 'S2: кнопки видны');
  assert.equal(s2.upLinks, 1, 'S2: ровно одна ссылка на список');
  device.screenshot(path.join(outDir, 'android-s2-distributor-failed-off.png'));
  results.s2AfterFailedEnable = { ...s2, bridgeCalls: await cdp.evaluate('window.__bridgeCalls') };

  // 3. Переход с баннера улицы при reason=distributor (C262)
  await cdp.evaluate(`(() => {
    localStorage.removeItem('wynd:push-banner-dismiss');
    localStorage.removeItem('wynd:push-banner-later-count');
    sessionStorage.removeItem('wynd:push-banner-dismiss-once');
    localStorage.setItem('c260Mode', 'distributor-fail');
    return true;
  })()`);
  await cdp.navigate(origin + '/circles');
  await waitFor(() => cdp.evaluate(`!!document.querySelector('.push-banner') && document.querySelector('.push-banner').innerText.includes('Уведомления выключены')`), 'street push banner visible', 25000);
  await cdp.evaluate(`document.querySelector('.push-banner').scrollIntoView({block: 'center'}); true`);
  await sleep(300);
  device.screenshot(path.join(outDir, 'android-s3a-street-banner.png'));
  const bannerBtnRect = await cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('.push-banner button')].find(x => (x.textContent || '').trim() === 'Включить');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  })()`);
  assert(bannerBtnRect, 'кнопка «Включить» найдена на баннере улицы');
  await tapRect(bannerBtnRect);
  await waitFor(async () => (await cdp.evaluate('location.pathname')) === '/settings/app/notify', 'goto /settings/app/notify after street banner tap');
  await waitFor(() => cdp.evaluate(`document.body.innerText.includes('механизм доставки.')`), 'notify P1 after street transition');
  await sleep(900);
  const s3 = await cdp.evaluate(DOM_PROBE);
  assert.equal(s3.path, '/settings/app/notify', 'S3: переход на экран Уведомлений');
  assert.equal(s3.hasP1 && s3.hasP2 && s3.hasInstallButton, true, 'S3: единый путь после перехода с улицы виден');
  device.screenshot(path.join(outDir, 'android-s3b-after-banner-notify.png'));
  results.s3StreetBanner = s3;

  // 4. Дистрибьюторов нет вообще — путь идентичен ранее ненастроенным (§48 «Без Wynd Push» в модели C262)
  await setModeAndGo('no-distributor', '/settings/app/notify', `document.body.innerText.includes('Уведомления на этом телефоне')`, 's4 notify body');
  await sleep(500);
  const s4 = await cdp.evaluate(DOM_PROBE);
  assert.equal(s4.switchChecked, 'false', 'S4: Switch OFF');
  assert.equal(s4.switchDisabled, true, 'S4: Switch disabled при полном отсутствии дистрибьюторов');
  assert.equal(s4.hasP1 && s4.hasP2 && s4.hasInstallButton, true, 'S4: кнопки и пояснение на месте (нет пустого молчащего тумблера)');
  assert.equal(s4.upLinks, 1, 'S4: одна ссылка на список');
  const blockOf = (t) => { const i = t.indexOf('В этой версии приложения нет пуш-уведомлений'); const endMark = '— Wynd сам проверяет серверы.'; const j = t.indexOf(endMark); return i >= 0 && j >= i ? t.slice(i, j + endMark.length) : ''; };
  assert(blockOf(s4.text).length > 0 && blockOf(s4.text) === blockOf(s3.text), 'S4: блок пути настройки текстом и порядком идентичен пути после неудачного включения с ntfy');
  device.screenshot(path.join(outDir, 'android-s4-no-distributor-unified.png'));
  results.s4NoDistributor = s4;

  }

  // 5. Экран «Приложение»: медленный /notify_prefs (6 с задержка на CDP Fetch) — первый кадр до ответа сети
  netMode = 'slow-prefs';
  prefsWritesNet = 0;
  notifyDoneTs = null;
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*notify_prefs*' }] });
  await cdp.evaluate(`localStorage.setItem('c260Mode', 'real'); true`);
  const navT0 = Date.now();
  await cdp.send('Page.navigate', { url: origin + '/settings/app' });
  await waitFor(() => cdp.evaluate(`(document.body && document.body.innerText || '').includes('Новые записи') && (document.body.innerText || '').includes('ТЕМА')`).catch(() => false), 'a1 first body visible', 20000);
  const firstSeenAt = Date.now();
  const a1FirstMeta = { firstBodyAfterNavMs: firstSeenAt - navT0, prefsDoneBeforeFirstBody: notifyDoneTs !== null && notifyDoneTs <= firstSeenAt, prefsDoneBeforeFirstBodyStrict: notifyDoneTs !== null };
  a1FirstMeta.prefsDoneBeforeBody = notifyDoneTs !== null && notifyDoneTs <= firstSeenAt;
  const a1First = await cdp.evaluate(DOM_PROBE);
  assert.equal(a1FirstMeta.prefsDoneBeforeBody, false, 'S5: первый кадр «Приложения» появился до ответа /notify_prefs');
  assert(a1FirstMeta.firstBodyAfterNavMs < 2500, `S5: первый кадр не ждёт 6-с сеть (мс=${a1FirstMeta.firstBodyAfterNavMs})`);
  device.screenshot(path.join(outDir, 'android-s5a-app-first-body.png'));
  await waitFor(() => notifyDoneTs !== null, 'slow prefs response received', 15000);
  await sleep(1500);
  const a1After = await cdp.evaluate(DOM_PROBE);
  device.screenshot(path.join(outDir, 'android-s5b-app-after-network.png'));
  const rowDy = {};
  for (const k of Object.keys(a1First.rows)) rowDy[k] = +(a1After.rows[k] - a1First.rows[k]).toFixed(2);
  assert(Object.values(rowDy).every(v => Math.abs(v) < 0.5), `S5: строки не сдвигаются (dy=${JSON.stringify(rowDy)})`);
  results.s5SlowPrefs = { first: a1FirstMeta, networkPrefsDoneMs: notifyDoneTs - navT0, rowTopsFirst: a1First.rows, rowTopsAfter: a1After.rows, rowDy, bodyFirstText: a1First.text.slice(0, 500) };

  // 6. Экран «Приложение»: сбой /notify_prefs — запись умолчаний на сервер 0
  netMode = 'fail-prefs';
  prefsWritesNet = 0;
  await cdp.send('Page.navigate', { url: origin + '/settings/app' });
  await waitFor(() => cdp.evaluate(`(document.body && document.body.innerText || '').includes('Новые записи') && (document.body.innerText || '').includes('ТЕМА')`).catch(() => false), 'a2 body visible', 20000);
  await sleep(3500);
  const a2Probe = await cdp.evaluate(DOM_PROBE);
  const a2Meta = { bodyTextStart: a2Probe.text.slice(0, 300), prefsWrites: prefsWritesNet };
  assert.equal(a2Meta.prefsWrites, 0, 'S6: при сбое /notify_prefs клиент не пишет умолчания на сервер');
  device.screenshot(path.join(outDir, 'android-s6-app-fail-prefs.png'));
  results.s6FailPrefs = { ...a2Meta, switchChecked: a2Probe.switchChecked, rows: a2Probe.rows };
  netMode = 'real';
  await cdp.send('Fetch.disable');

  console.log('LIVE_C260_C262_OK', JSON.stringify({
    s1: results.s1BridgeDrop ? { readErr: results.s1BridgeDrop.hasReadError, installBtn: results.s1BridgeDrop.hasInstallButton } : 'skipped',
    s2: results.s2AfterFailedEnable ? { switchChecked: results.s2AfterFailedEnable.switchChecked, p1: results.s2AfterFailedEnable.hasP1 } : 'skipped',
    s5: { firstBodyMs: a1FirstMeta.firstBodyAfterNavMs, prefsDoneBeforeBody: a1FirstMeta.prefsDoneBeforeBody, rowDy },
    s6: { prefsWrites: a2Meta.prefsWrites },
    runtimeExceptions: cdp.exceptions.length
  }, null, 2));
} catch (error) {
  console.error('LIVE_C260_C262_FAILED', error);
  if (cdp) {
    try {
      console.error('DIAG url:', await cdp.evaluate('location.href'));
      console.error('DIAG text:', (await cdp.evaluate('document.body.innerText')).slice(0, 500));
      console.error('DIAG netMode:', netMode, 'notifyDoneTs:', notifyDoneTs, 'prefsWritesNet:', prefsWritesNet, 'exceptions:', cdp.exceptions);
    } catch (e2) { console.error('DIAG err:', e2.message); }
  }
  process.exitCode = 1;
} finally {
  try {
    if (cdp) {
      await cdp.evaluate(`localStorage.removeItem('c260Mode'); true`).catch(() => {});
      if (results.saved) {
        const s = results.saved;
        await cdp.evaluate(`(() => {
          const setOrDel = (k, v) => v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v);
          setOrDel('wynd:push-banner-dismiss', ${JSON.stringify(s.k)});
          setOrDel('wynd:push-banner-later-count', ${JSON.stringify(s.c)});
          ${JSON.stringify(s.s)} == null ? sessionStorage.removeItem('wynd:push-banner-dismiss-once') : sessionStorage.setItem('wynd:push-banner-dismiss-once', ${JSON.stringify(s.s)});
          return true;
        })()`).catch(() => {});
      }
      await cdp.evaluate(`localStorage.removeItem('c260Mode'); true`).catch(() => {});
      if (injectedId) await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: injectedId }).catch(() => {});
      if (results.saved?.href) await cdp.navigate(results.saved.href).catch(() => {});
      try { await cdp.send('Fetch.disable'); } catch {}
      cdp.close();
    }
  } catch {}
  const fs = await import('node:fs');
  fs.writeFileSync(path.join(outDir, 'live-results.json'), JSON.stringify(results, null, 2) + '\n');
}
