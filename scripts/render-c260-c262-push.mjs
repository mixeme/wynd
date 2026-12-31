// Настоящий рендер изменяемых состояний экранов «Уведомления» (/settings/app/notify)
// и «Приложение» (/settings/app) для C260 и C262.
// Настоящие Svelte-маршруты на vite dev + headless Edge + CDP Page.captureScreenshot.
// Мост window.__wyndPush и HTTP /api/v1 подменяются в Page.addScriptToEvaluateOnNewDocument
// (сценарий задаётся ключом sessionStorage.renderScenario до навигации).
// Режимы:
//   node scripts/render-c260-c262-push.mjs --out <dir> --mode baseline
//   node scripts/render-c260-c262-push.mjs --out <dir> --mode after
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const argOf = (flag, fallback) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : fallback;
};
const mode = argOf("--mode", "after");
const output = path.resolve(
  root,
  argOf("--out", "docs/testing/c260-c262-push-frames-2026-12-30"),
  mode,
);
mkdirSync(output, { recursive: true });

const port = Number(process.env.WYND_RENDER_PORT ?? argOf("--port", 5231));
const base = `http://127.0.0.1:${port}`;
const WIDTH = Number(argOf("--width", 390));
const HEIGHT = Number(argOf("--height", 844));
const DPR = 2;

const profile = path.join(
  root,
  "tmp",
  `c260-c262-render-${mode}-${process.pid}`,
);
mkdirSync(profile, { recursive: true });

const vite = spawn(
  process.execPath,
  [
    path.join(root, "web/node_modules/vite/bin/vite.js"),
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    "--strictPort",
  ],
  { cwd: path.join(root, "web"), stdio: "ignore", windowsHide: true },
);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, label, attempts = 240) {
  for (let i = 0; i < attempts; i++) {
    if (await check()) return;
    await sleep(250);
  }
  throw new Error(`Timeout: ${label}`);
}

let edge;
let socket;
let cdpPort = 0;
const runtimeErrors = [];
const metrics = {};

try {
  await until(async () => {
    try {
      return (await fetch(`${base}/settings/app`)).ok;
    } catch {
      return false;
    }
  }, "vite dev");

  edge = spawn(
    process.env.WYND_EDGE ??
      "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    [
      "--headless=new",
      "--disable-gpu",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-sync",
      "--hide-scrollbars",
      "about:blank",
    ],
    { windowsHide: true, stdio: "ignore" },
  );
  const portFile = path.join(profile, "DevToolsActivePort");
  await until(() => {
    try {
      return readFileSync(portFile, "utf8").includes("/devtools/");
    } catch {
      return false;
    }
  }, "headless Edge");
  [cdpPort] = readFileSync(portFile, "utf8").trim().split(/\r?\n/).map(Number);
  const targets = await fetch(`http://127.0.0.1:${cdpPort}/json/list`).then(
    (r) => r.json(),
  );
  socket = new WebSocket(
    targets.find((t) => t.type === "page").webSocketDebuggerUrl,
  );
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });

  let sequence = 0;
  const requests = new Map();
  socket.addEventListener("message", ({ data }) => {
    const reply = JSON.parse(data);
    if (reply.method === "Runtime.exceptionThrown")
      runtimeErrors.push(reply.params.exceptionDetails);
    const pending = requests.get(reply.id);
    if (!pending) return;
    requests.delete(reply.id);
    clearTimeout(pending.timer);
    if (reply.error) pending.reject(new Error(reply.error.message));
    else pending.resolve(reply.result);
  });
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        requests.delete(id);
        reject(new Error(method));
      }, 60000);
      requests.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ||
          result.exceptionDetails.text,
      );
    }
    return result.result.value;
  }
  async function navigate(url) {
    const target = new URL(url).href;
    const navigation = await send("Page.navigate", { url: target });
    assert(!navigation.errorText, navigation.errorText);
    await until(async () => {
      try {
        const tree = await send("Page.getFrameTree");
        if (tree.frameTree.frame.url !== target) return false;
        return await evaluate(
          `location.href === ${JSON.stringify(target)} && document.readyState === 'complete'`,
        );
      } catch {
        return false;
      }
    }, target);
  }
  async function setScenario(name) {
    // localStorage доступен с текущего origin и сохраняется до следующего Page.navigate.
    await evaluate(
      `localStorage.setItem('c260c262Scenario', ${JSON.stringify(name)}); true`,
    );
  }
  async function capture(name, suffix = "") {
    await evaluate("document.fonts.ready");
    await evaluate(
      "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
    );
    await sleep(350);
    const geometry = await evaluate(`(() => {
			const text = document.body.innerText.replace(/\\s+/g, ' ').trim();
			const labels = [...document.querySelectorAll('.row-title, .row-label, h1, h2, button[role="switch"]')]
				.map(e => ({ t: (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 40), top: +e.getBoundingClientRect().top.toFixed(2) }))
				.filter(x => x.t);
			const sw = document.querySelector('button[role="switch"]');
			const hints = [...document.querySelectorAll('p, div, span')].filter(e => e.children.length === 0).map(e => e.textContent.trim());
			return {
				url: location.href,
				width: innerWidth,
				height: innerHeight,
				overflow: document.documentElement.scrollWidth > innerWidth,
				switchChecked: sw ? sw.getAttribute('aria-checked') : null,
				switchDisabled: sw ? sw.disabled : null,
				text,
				hasReadError: text.includes('Не удалось прочитать настройку уведомлений.'),
				hasFalseNotInstalled: text.includes('Приложение для доставки уведомлений на телефоне не установлено'),
				hasPushIntro: text.includes('необходимо поставить отдельную программу или использовать встроенный механизм доставки'),
				hasMissingSubscriptionHint: text.includes('нет подписки на уведомления для этого телефона'),
			hasInstallButton: [...document.querySelectorAll('button')].some(b => (b.textContent || '').trim() === 'Установить Wynd Push'),
			unifiedPushLinks: document.querySelectorAll('a[href="https://unifiedpush.org/users/distributors/"]').length,
			hasBuiltinExplanation: text.includes('Встроенные уведомления работают без отдельной программы'),
			hasOldListTail: text.includes('Или выберите другого доставщика из списка'),
				rowTops: [...document.querySelectorAll('button, a, label, h2, h3')].slice(0, 20).map(e => +e.getBoundingClientRect().top.toFixed(2)),
				actionButtons: [...document.querySelectorAll('button')].filter(b => ['Установить Wynd Push', 'Использовать встроенные'].includes((b.textContent || '').trim())).map(b => {
					const r = b.getBoundingClientRect();
					const range = document.createRange();
					range.selectNodeContents(b);
					const lines = new Set([...range.getClientRects()].map(x => Math.round(x.top))).size;
					return { text: b.textContent.trim(), left: +r.left.toFixed(2), top: +r.top.toFixed(2), width: +r.width.toFixed(2), height: +r.height.toFixed(2), lines, lineHeight: getComputedStyle(b).lineHeight, whiteSpace: getComputedStyle(b).whiteSpace };
				}),
				actionHints: [...document.querySelectorAll('.hint')].filter(h => (h.textContent || '').includes('В этой версии приложения нет пуш') || (h.textContent || '').includes('Для доставки уведомлений подойдёт')).map(h => { const r = h.getBoundingClientRect(); return { left: +r.left.toFixed(2), top: +r.top.toFixed(2), bottom: +r.bottom.toFixed(2), width: +r.width.toFixed(2) }; })
			};
		})()`);
    assert.equal(geometry.width, WIDTH, name + " width");
    assert.equal(geometry.height, HEIGHT, name + " height");
    assert.equal(geometry.overflow, false, name + " overflow");
    const shot = await send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    const png = Buffer.from(shot.data, "base64");
    const filename = `${name}${suffix}.png`;
    writeFileSync(path.join(output, filename), png);
    geometry.sha256 = createHash("sha256").update(png).digest("hex");
    geometry.file = filename;
    metrics[filename] = geometry;
    console.log(
      `${filename}: switch=${geometry.switchChecked} readErr=${geometry.hasReadError} falseInstall=${geometry.hasFalseNotInstalled} pushIntro=${geometry.hasPushIntro} subHint=${geometry.hasMissingSubscriptionHint}`,
    );
    return geometry;
  }

  // Новый документ: подменяем мост __wyndPush и HTTP /api/v1 ДО скриптов SvelteKit.
  await send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "light" }],
  });
  await send("Emulation.setDeviceMetricsOverride", {
    width: WIDTH,
    height: HEIGHT,
    deviceScaleFactor: DPR,
    mobile: true,
  });
  await send("Page.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `
			(() => {
				if (window.__c260c262MockInstalled) return;
				window.__c260c262MockInstalled = true;
				const scenario = () => localStorage.getItem('c260c262Scenario') || 'n5-normal-off';
				window.__bridgeLog = [];
				window.__prefsRequests = [];
				const serversNormal = { installed: true, distributorInstalled: true, selected: true, package: 'mixeme.wynd.push', installedRelease: true, label: 'Wynd Push', active: 'https://push.example.org', servers: [{ address: 'https://push.example.org', active: true }] };
				const replyOf = (msg) => {
					const op = msg.op;
					const s = scenario();
					window.__bridgeLog.push(op);
					if (op === 'builtinStatus') return { mode: 'off' };
					if (op === 'builtinSetMode') return { mode: msg.mode || 'off' };
					if (op === 'installState') return {};
					if (op === 'installStart' || op === 'installApply') return { state: 'downloading' };
					if (s === 'n1-bridge-error') {
						if (op === 'status' || op === 'servers' || op === 'registration') return null;
						if (op === 'enable' || op === 'disable') return { enabled: false, allowed: true, reason: '' };
					}
					if (s === 'n2-distributor-missing') {
						if (op === 'status') return { enabled: false, allowed: true, reason: '' };
						if (op === 'servers') return { installed: false, distributorInstalled: true, selected: false, package: '', label: 'ntfy', active: '', servers: [] };
						if (op === 'registration') return {};
						if (op === 'enable') return { enabled: false, allowed: true, reason: 'distributor' };
						if (op === 'disable') return { enabled: false, allowed: true, reason: '' };
					}
					if (s === 'n3-subscription-missing') {
						if (op === 'status') return { enabled: true, allowed: true, reason: '' };
						if (op === 'servers') return serversNormal;
						if (op === 'registration') return {};
						if (op === 'enable') return { enabled: false, allowed: true, reason: '' };
					}
					if (s === 'n4-no-distributor') {
						if (op === 'status') return { enabled: false, allowed: true, reason: '' };
						if (op === 'servers') return { installed: false, distributorInstalled: false, selected: false, package: '', servers: [], active: '' };
						if (op === 'registration') return {};
						if (op === 'enable') return { enabled: false, allowed: true, reason: 'distributor' };
					}
					if (s === 'a1-slow-prefs' || s === 'a2-fail-prefs') {
						if (op === 'status') return { enabled: true, allowed: true, reason: '' };
						if (op === 'servers') return serversNormal;
						if (op === 'registration') return { subscription: { endpoint: 'https://push.example.org/up/abc', p256dh: 'p', auth: 'a' } };
						if (op === 'enable' || op === 'disable') return { enabled: op === 'enable', allowed: true, reason: '' };
					}
					// n5-normal-off и умолчание
					if (op === 'status') return { enabled: false, allowed: true, reason: '' };
					if (op === 'servers') return serversNormal;
					if (op === 'registration') return {};
					if (op === 'enable') return { enabled: true, allowed: true, reason: '' };
					if (op === 'disable') return { enabled: false, allowed: true, reason: '' };
					return {};
				};
				const portObj = {
					onmessage: null,
					postMessage(raw) {
						const msg = JSON.parse(raw);
						const result = replyOf(msg);
						setTimeout(() => {
							if (typeof portObj.onmessage === 'function') {
								portObj.onmessage({ data: JSON.stringify({ id: msg.id, result }) });
							}
						}, 10);
					}
				};
				Object.defineProperty(window, '__wyndPush', { value: portObj, configurable: true });

				const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
				const realFetch = window.fetch.bind(window);
				window.fetch = async (input, init = {}) => {
					const url = typeof input === 'string' ? input : (input && input.url) || String(input);
					if (url.includes('/notify_prefs')) {
						const method = (init.method || 'GET').toUpperCase();
						window.__prefsRequests.push({ url, method, t: Math.round(performance.now()) });
						const s = scenario();
						if (method !== 'GET') return json({ posts: true, comments_mine: true, reactions: false });
						if (s === 'a1-slow-prefs') {
							await new Promise(r => setTimeout(r, 6000));
							window.__prefsDoneAt = performance.now();
							return json({ posts: false, comments_mine: true, reactions: false });
						}
						if (s === 'a2-fail-prefs') {
							await new Promise(r => setTimeout(r, 800));
							return json({ error: 'unavailable' }, 503);
						}
						return json({ posts: true, comments_mine: true, reactions: false });
					}
					if (url.includes('/api/v1/instance')) {
						return json({ name: 'Wynd', version: '0.77.5', push_server: 'https://push.example.org', vapid_public_key: 'BEl62iUYgUivxIkv69yViEuiBiE95ye71xE2Y5c9h9s', code_delivery: 'mail', registration_mode: 'invite', bootstrapped: true, loopback: false, push_enabled: true });
					}
					if (url.includes('/api/v1/sessions')) {
						return json([]);
					}
					if (url.includes('/api/v1/')) {
						return json({ ok: true, items: [], circles: [], servers: [] });
					}
					return realFetch(input, init);
				};
				window.EventSource = class { constructor() { this.readyState = 0; } addEventListener() {} removeEventListener() {} close() {} };
			})();
		`,
  });

  // Засеваем штатную сессию через сам модуль хранилища клиента (точное имя БД и keyPath).
  await navigate(`${base}/settings/app`);
  await sleep(500);
  const seededCount = await evaluate(`(async () => {
		const m = await import('/src/lib/idb/db.ts');
		await m.putSession({ origin: '', name: 'Wynd', email: 'anya@example.org', token: 'token-1', account_id: 'a1', signed_in_at: '2026-12-20T10:00:00Z' });
		return (await m.listSessions()).length;
	})()`);
  console.log("seeded sessions:", seededCount);
  assert(seededCount >= 1, "session must be seeded");

  const suffix = mode === "baseline" ? "" : "";
  // --- Экран «Уведомления» ---
  // n1: сбой чтения моста при загрузке
  await setScenario("n1-bridge-error");
  await navigate(`${base}/settings/app/notify`);
  await until(
    () =>
      evaluate(
        `document.body.innerText.includes('Уведомления на этом телефоне')`,
      ),
    "n1 body",
  );
  const n1 = await capture("notify-n1-bridge-error", suffix);
  if (mode === "after") {
    assert.equal(n1.hasReadError, true, "n1: видна строка ошибки чтения");
    assert.equal(
      n1.hasFalseNotInstalled,
      false,
      "n1: нет ложного «приложение не установлено»",
    );
    assert.equal(
      n1.hasInstallButton,
      false,
      "n1: при ошибке чтения моста кнопок установки нет",
    );
  }

  // n2: стоит чужой UP-дистрибьютор, включение возвращает reason=distributor — реальный клик Switch
  await setScenario("n2-distributor-missing");
  await navigate(`${base}/settings/app/notify`);
  await until(
    () =>
      evaluate(
        `!!document.querySelector('button[role="switch"]:not([disabled])')`,
      ),
    "n2 switch enabled",
  );
  await capture("notify-n2-before-tap", suffix);
  await evaluate(
    `document.querySelector('button[role="switch"]').click(); true`,
  );
  await sleep(900);
  const n2 = await capture("notify-n2-distributor-failed-after-tap", suffix);
  if (mode === "after") {
    assert.equal(
      n2.switchChecked,
      "false",
      "n2: после отказа моста Switch откатился в OFF",
    );
    assert.equal(
      n2.hasPushIntro,
      true,
      "n2: текст про Google и доставщик виден при OFF",
    );
    assert.equal(
      n2.hasInstallButton,
      true,
      "n2: в едином пути настройки видна кнопка «Установить Wynd Push»",
    );
    assert.equal(
      n2.hasFalseNotInstalled,
      false,
      "n2: отдельной строки «не установлено» нет",
    );
  }

  // n3: push включён в мосте, но подписки нет (missing при начальном чтении — без клика)
  await setScenario("n3-subscription-missing");
  await navigate(`${base}/settings/app/notify`);
  await until(
    () =>
      evaluate(
        `document.body.innerText.includes('Уведомления на этом телефоне')`,
      ),
    "n3 body",
  );
  const n3 = await capture("notify-n3-subscription-missing", suffix);
  if (mode === "after") {
    assert.equal(n3.switchChecked, "false");
    assert.equal(
      n3.hasMissingSubscriptionHint,
      true,
      "n3: missingHint видна при OFF",
    );
    assert.equal(
      n3.hasInstallButton,
      true,
      "n3: кнопки пути настройки видны и при missing",
    );
  }

  // n4 и n5 — единый OFF-путь настройки (меняется намеренно по варианту А + Google-текст)
  await setScenario("n4-no-distributor");
  await navigate(`${base}/settings/app/notify`);
  await until(
    () =>
      evaluate(
        `document.body.innerText.includes('Уведомления на этом телефоне')`,
      ),
    "n4 body",
  );
  const n4 = await capture("notify-n4-no-distributor-control", suffix);

  await setScenario("n5-normal-off");
  await navigate(`${base}/settings/app/notify`);
  await until(
    () =>
      evaluate(
        `document.body.innerText.includes('Уведомления на этом телефоне')`,
      ),
    "n5 body",
  );
  const n5 = await capture("notify-n5-normal-off-control", suffix);
  if (mode === "after") {
    assert.equal(
      n4.hasPushIntro,
      true,
      "n4: текст про Google виден и при полном отсутствии дистрибьюторов",
    );
    assert.equal(n4.hasInstallButton, true, "n4: кнопки установки на месте");
    for (const [name, m] of [["n2", n2], ["n3", n3], ["n4", n4], ["n5", n5]]) {
      assert.equal(m.unifiedPushLinks, 1, `${name}: ссылка на список доставщиков ровно одна`);
      assert.equal(m.hasBuiltinExplanation, true, `${name}: есть объяснение встроенных уведомлений`);
      assert.equal(m.hasOldListTail, false, `${name}: дублирующей строки списка нет`);
    }
    assert.equal(n1.hasBuiltinExplanation, false, "n1: при ошибке чтения моста блок настройки не показывается");
    assert.equal(
      n2.text,
      n4.text,
      "n2 (после неудачи, ntfy стоит) и n4 (дистрибьюторов нет): текст OFF-пути идентичен",
    );
    assert.equal(
      n4.text,
      n5.text,
      "n4 и n5 (обычный OFF): текст OFF-пути идентичен",
    );
    assert(n2.text.includes("Для доставки уведомлений подойдёт Wynd Push или любое приложение из списка доставщиков UnifiedPush. Встроенные уведомления работают без отдельной программы — Wynd сам проверяет серверы."), "n2: нижний абзац текста владельца совпадает дословно");
    assert(n2.text.indexOf("механизм доставки.") < n2.text.indexOf("Установить Wynd Push") && n2.text.indexOf("Установить Wynd Push") < n2.text.indexOf("Для доставки уведомлений подойдёт Wynd Push"), "n2: порядок абзац -> кнопки -> абзац");
    if (WIDTH === 360) {
      for (const [name, m] of [["n2", n2], ["n3", n3], ["n4", n4], ["n5", n5]]) {
        assert.equal(m.actionButtons.length, 2, `${name}: обе кнопки на месте`);
        const [b1, b2] = m.actionButtons;
        assert.equal(b1.left, 16, `${name}: левый край кнопки 1 на полях 16 px`);
        assert.equal(b2.left, 16, `${name}: левый край кнопки 2 на полях 16 px`);
        assert.equal(b1.width, WIDTH - 32, `${name}: ширина кнопки 1 = колонке текста`);
        assert.equal(b2.width, WIDTH - 32, `${name}: ширина кнопки 2 = колонке текста`);
        assert.equal(b1.lines, 1, `${name}: подпись кнопки 1 в одну строку`);
        assert.equal(b2.lines, 1, `${name}: подпись кнопки 2 в одну строку`);
        assert(Math.abs(b1.height - b2.height) <= 2, `${name}: высоты кнопок отличаются только рамкой ghost (${b1.height} / ${b2.height})`);
        for (const h of m.actionHints) {
          assert.equal(h.left, b1.left, `${name}: левый край абзаца совпадает с кнопками`);
          assert.equal(h.width, b1.width, `${name}: ширина абзаца совпадает с кнопками`);
        }
        assert(b2.top - b1.top >= b1.height, `${name}: кнопки идут друг под другом`);
      }
    }
  }

  // --- Экран «Приложение» (/settings/app): сеть /notify_prefs не держит первый кадр ---
  await setScenario("a1-slow-prefs");
  const navStart = Date.now();
  await send("Page.navigate", { url: `${base}/settings/app` });
  await until(
    () =>
      evaluate(
        `!!document.body && document.body.innerText.includes('Уведомления') && document.querySelectorAll('button[role="switch"]').length > 0`,
      ),
    "a1 body visible",
    600,
  );
  const a1FirstMs = Date.now() - navStart;
  const prefsDoneBeforeFirstBody = await evaluate(
    `window.__prefsDoneAt != null`,
  );
  const a1First = await capture("app-a1-slow-prefs-first-body", suffix);
  // Ждём фактического завершения сетевого /notify_prefs (задержанного на 6 с) и применения состояния.
  await until(
    () => evaluate(`window.__prefsDoneAt != null`),
    "a1 prefs done",
    120,
  );
  await sleep(900);
  const a1After = await capture("app-a1-slow-prefs-after-network", suffix);
  metrics["timing-a1"] = {
    firstBodyAfterCommitMs: a1FirstMs,
    prefsDoneBeforeFirstBody,
    mode,
  };
  if (mode === "after") {
    assert.equal(
      prefsDoneBeforeFirstBody,
      false,
      "a1: первый кадр «Приложения» показан до ответа сетевого /notify_prefs",
    );
    assert(
      a1FirstMs < 2500,
      `a1: первый кадр «Приложения» не ждёт медленную сеть /notify_prefs, получено ${a1FirstMs} мс`,
    );
    assert.equal(a1First.switchChecked !== null, true);
  }

  // a2: сбой /notify_prefs — нет молчаливой перезаписи серверных настроек (нет PUT/POST)
  await setScenario("a2-fail-prefs");
  await navigate(`${base}/settings/app`);
  await until(
    () =>
      evaluate(
        `document.body.innerText.includes('Уведомления') && document.querySelectorAll('button[role="switch"]').length > 0`,
      ),
    "a2 body",
  );
  await sleep(1500);
  const a2PrefsWrites = await evaluate(
    `window.__prefsRequests.filter(r => r.method !== 'GET').length`,
  );
  const a2 = await capture("app-a2-fail-prefs-settled", suffix);
  if (mode === "after") {
    assert.equal(
      a2PrefsWrites,
      0,
      "a2: при сбое чтения /notify_prefs клиент не пишет умолчания на сервер",
    );
  }
  metrics["prefs-writes-a2"] = a2PrefsWrites;
  metrics["runtime-errors"] = runtimeErrors.length;

  writeFileSync(
    path.join(output, `metrics-${mode}.json`),
    JSON.stringify(metrics, null, 2) + "\n",
  );
  console.log(
    `RENDER_${mode.toUpperCase()}_OK firstBodyA1=${a1FirstMs}ms prefsDoneBeforeFirstBody=${prefsDoneBeforeFirstBody} runtimeErrors=${runtimeErrors.length}`,
  );
} finally {
  try {
    socket?.close();
  } catch {}
  try {
    edge?.kill();
  } catch {}
  try {
    vite.kill();
  } catch {}
  await sleep(600);
  if (existsSync(profile)) {
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {}
  }
}
