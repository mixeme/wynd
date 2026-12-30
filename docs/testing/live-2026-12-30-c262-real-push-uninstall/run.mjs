import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AndroidDevice, sleep, waitFor } from '../../../scripts/android-device.mjs';

const outDir = path.dirname(fileURLToPath(import.meta.url));
const adbPath = 'D:/android-env/sdk/platform-tools/adb.exe';
const serial = 'aa8d50d0';
const backupApk = 'D:/tmp/wynd-push-backup/wynd-push.apk';
const device = new AndroidDevice(serial, 'http://127.0.0.1:7683');

function adbRaw(...args) {
  return execFileSync(adbPath, ['-s', serial, ...args], { encoding: 'utf8', timeout: 30000, windowsHide: true }).trim();
}

const results = {};
let cdp;

try {
  // 0. Исходный скрин Wynd Push копируем в протокол (до удаления)
  fs.copyFileSync('D:/tmp/wynd-push-backup/push-before-uninstall.png', path.join(outDir, 'live-s48-0-push-before-uninstall.png'));

  // Останавливаем prod, чтобы пока Push удалён prod не перерегистрировался куда-то
  adbRaw('shell', 'am', 'force-stop', 'mixeme.wynd');
  adbRaw('shell', 'am', 'force-stop', 'mixeme.wynd.debug');

  // ЧЕСТНОЕ удаление пакета Wynd Push
  const un = adbRaw('shell', 'pm', 'uninstall', 'mixeme.wynd.push');
  console.log('pm uninstall:', un);
  results.uninstallOutput = un;
  const pkgs = adbRaw('shell', 'pm', 'list', 'packages');
  assert(!pkgs.split(/\r?\n/).includes('package:mixeme.wynd.push'), 'Пакет mixeme.wynd.push действительно удалён из системы');
  assert(pkgs.split(/\r?\n/).includes('package:io.heckel.ntfy'), 'ntfy остаётся в системе (условие §48)');
  results.packageGoneAfterUninstall = true;
  results.ntfyStillInstalled = true;

  device.start();
  cdp = await device.connect();
  await waitFor(() => cdp.evaluate('document.body && document.body.innerText.trim().length > 0').catch(() => false), 'debug body');

  results.bannerFlagsSaved = await cdp.evaluate(`JSON.stringify({
    k: localStorage.getItem('wynd:push-banner-dismiss'),
    c: localStorage.getItem('wynd:push-banner-later-count'),
    s: sessionStorage.getItem('wynd:push-banner-dismiss-once')
  })`);
  await cdp.evaluate(`localStorage.removeItem('wynd:push-banner-dismiss'); localStorage.removeItem('wynd:push-banner-later-count'); sessionStorage.removeItem('wynd:push-banner-dismiss-once'); true`);

  // Чтение реального моста напрямую через port (с сохранением чужого onmessage)
  const bridgeState = await cdp.evaluate(`new Promise((resolve) => {
    const p = window.__wyndPush;
    const prev = p.onmessage;
    const out = {};
    let pending = 3;
    const done = () => { if (pending === 0) { p.onmessage = prev; resolve(out); } };
    const ops = [['status', {}], ['servers', {}], ['builtinStatus', {}]];
    const ids = ops.map((_, i) => 950000 + i);
    p.onmessage = (ev) => {
      try {
        const m = JSON.parse(ev.data);
        const idx = ids.indexOf(m.id);
        if (idx >= 0) { out[ops[idx][0]] = m.result ?? null; pending -= 1; done(); return; }
      } catch {}
      if (prev) prev(ev);
    };
    ops.forEach(([op], i) => p.postMessage(JSON.stringify({ id: ids[i], op })));
  })`, true);
  results.realBridgeState = bridgeState;

  // Экран «Уведомления» на живом мосте без обёрток
  await cdp.navigate('http://127.0.0.1:7683/settings/app/notify');
  await waitFor(() => cdp.evaluate(`(document.body && document.body.innerText || '').includes('Уведомления на этом телефоне')`).catch(() => false), 'notify body after uninstall', 20000);
  await sleep(1500);
  const notifyProbe = await cdp.evaluate(`(() => {
    const sw = document.querySelector('button[role="switch"]');
    const buttons = [...document.querySelectorAll('button')].map(b => (b.textContent || '').trim());
    const text = document.body.innerText;
    return {
      text,
      switchChecked: sw ? sw.getAttribute('aria-checked') : null,
      switchDisabled: sw ? sw.disabled : null,
      hasInstallBtn: buttons.includes('Установить Wynd Push'),
      hasBuiltinBtn: buttons.includes('Использовать встроенные'),
      hasP1: text.includes('Для получения пуш-уведомлений необходимо поставить отдельную программу'),
      hasP2: text.includes('Встроенные уведомления работают без отдельной программы'),
      upLinks: document.querySelectorAll('a[href="https://unifiedpush.org/users/distributors/"]').length
    };
  })()`);
  results.notifyAfterRealUninstall = notifyProbe;
  device.screenshot(path.join(outDir, 'live-s48-1-notify-after-real-uninstall.png'));

  // Улица и баннер на живом мосте
  await cdp.navigate('http://127.0.0.1:7683/circles');
  await sleep(2500);
  const streetProbe = await cdp.evaluate(`(() => {
    const banner = document.querySelector('.push-banner');
    return { url: location.href, hasBanner: !!banner, bannerText: banner ? banner.innerText : null, textStart: document.body.innerText.slice(0, 400) };
  })()`);
  results.streetAfterRealUninstall = streetProbe;
  device.screenshot(path.join(outDir, 'live-s48-2-street-after-real-uninstall.png'));

  console.log('REAL_UNINSTALL_STEP_DONE', JSON.stringify({
    notifySwitch: notifyProbe.switchChecked,
    notifySwitchDisabled: notifyProbe.switchDisabled,
    hasInstallBtn: notifyProbe.hasInstallBtn,
    hasBuiltinBtn: notifyProbe.hasBuiltinBtn,
    hasP1: notifyProbe.hasP1,
    hasP2: notifyProbe.hasP2,
    bannerText: streetProbe.bannerText
  }));
} catch (e) {
  console.error('REAL_UNINSTALL_STEP_ERROR', e);
  results.error = String(e);
  process.exitCode = 1;
} finally {
  // Возвращаем Wynd Push в систему сразу в любом случае
  const inst = execFileSync(adbPath, ['-s', serial, 'install', backupApk], { encoding: 'utf8', timeout: 120000 }).trim();
  console.log('reinstall Wynd Push APK:', inst);
  results.reinstallOutput = inst;
  const pkgLine = adbRaw('shell', 'dumpsys', 'package', 'mixeme.wynd.push').split(/\r?\n/).filter(l => l.includes('versionName')).slice(0, 1).join(' ').trim();
  results.restoredVersionLine = pkgLine;
  console.log('restored:', pkgLine);
  if (cdp) {
    try {
      const b = results.bannerFlagsSaved ? JSON.parse(results.bannerFlagsSaved) : { k: null, c: null, s: null };
      await cdp.evaluate(`(() => {
        const setOrDel = (k, v) => v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v);
        setOrDel('wynd:push-banner-dismiss', ${JSON.stringify(b.k)});
        setOrDel('wynd:push-banner-later-count', ${JSON.stringify(b.c)});
        ${JSON.stringify(b.s)} == null ? sessionStorage.removeItem('wynd:push-banner-dismiss-once') : sessionStorage.setItem('wynd:push-banner-dismiss-once', ${JSON.stringify(b.s)});
        return true;
      })()`).catch(() => {});
    } catch {}
    cdp.close();
  }
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2) + '\n');
}
