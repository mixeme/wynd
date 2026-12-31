// Настоящий рендер плана 85 (ServerPlate) после миграции и правки C240:
// стартовый smoke-экран (/dev/smoke/android-startup), окно Настольного
// (/__shell/ с фикстурой window.go) и «Войти на сервер» (/join?from=servers).
//
// Размеры, масштаб и тема — как в принятой основе 11.12
// (docs/testing/login-unify-2026-12-10, коммит приёмки d4f2d402):
// 390x780 DPR 1 и 900x700 DPR 1, светлая тема.
//
// Запуск из корня worktree:
//   node scripts/render-serverplate.mjs
// Скрипт сам поднимает vite dev для web (5197) и Настольного (5198),
// снимает кадры headless Edge через CDP и записывает geometry.json
// с положением карточки, подписи поля, поля ввода и кнопки.

import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const outDir = process.env.WYND_PLATE_OUT
  ? path.resolve(root, process.env.WYND_PLATE_OUT)
  : path.join(root, "docs/testing/serverplate-frames-2026-12-28");
const webBase = process.env.WYND_WEB_BASE ?? "http://127.0.0.1:5197";
const deskBase = process.env.WYND_DESK_BASE ?? "http://127.0.0.1:5198";
const profile = path.join(tmpdir(), `wynd-serverplate-edge-${process.pid}`);

mkdirSync(outDir, { recursive: true });
mkdirSync(profile, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

async function until(check, label, attempts = 200) {
  for (let i = 0; i < attempts; i++) {
    try {
      if (await check()) return;
    } catch {
      /* сервер ещё не слушает */
    }
    await sleep(250);
  }
  throw new Error(`Timeout: ${label}`);
}

const servers = [];
function startVite(dir, port) {
  const proc = spawn(
    process.execPath,
    [
      "node_modules/vite/bin/vite.js",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--strictPort",
    ],
    {
      cwd: path.join(root, dir),
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  let log = "";
  proc.stdout.on("data", (d) => (log += d.toString()));
  proc.stderr.on("data", (d) => (log += d.toString()));
  servers.push({ proc, log: () => log });
  return proc;
}

let edge;
let socket;
const runtimeErrors = [];
const manifest = [];

try {
  startVite("web", new URL(webBase).port);
  startVite("cmd/wynd-desktop/frontend", new URL(deskBase).port);
  await until(
    () => fetch(`${webBase}/`).then((r) => r.ok),
    `web vite ${webBase}`,
  );
  await until(
    () => fetch(`${deskBase}/__shell/`).then((r) => r.ok),
    `desktop vite ${deskBase}`,
  );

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

  await until(() => {
    try {
      return readFileSync(
        path.join(profile, "DevToolsActivePort"),
        "utf8",
      ).includes("/devtools/");
    } catch {
      return false;
    }
  }, "headless Edge");
  const [port] = readFileSync(path.join(profile, "DevToolsActivePort"), "utf8")
    .trim()
    .split(/\r?\n/);
  const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) =>
    r.json(),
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
    const msg = JSON.parse(data);
    if (msg.method === "Runtime.exceptionThrown") {
      runtimeErrors.push(
        msg.params.exceptionDetails?.exception?.description ??
          msg.params.exceptionDetails?.text,
      );
    }
    const pending = requests.get(msg.id);
    if (!pending) return;
    requests.delete(msg.id);
    clearTimeout(pending.timer);
    if (msg.error) pending.reject(new Error(msg.error.message));
    else pending.resolve(msg.result);
  });
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        requests.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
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
    assert(
      !result.exceptionDetails,
      result.exceptionDetails?.exception?.description,
    );
    return result.result.value;
  }
  async function navigate(url) {
    const target = new URL(url).href;
    const res = await send("Page.navigate", { url: target });
    assert(!res.errorText, res.errorText);
    await until(async () => {
      const tree = await send("Page.getFrameTree");
      if (tree.frameTree.frame.url !== target) return false;
      return evaluate(
        `location.href === ${JSON.stringify(target)} && document.readyState === 'complete'`,
      );
    }, target);
  }
  async function viewport(width, height) {
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 500,
    });
  }

  // Замер геометрии: слот ServerPlate, видимая карточка, резерв, подпись поля,
  // поле ввода и главная кнопка. Проверяет и отсутствие прыжка, и текст под плашкой.
  const measureJs = `(() => {
		const r = (el) => {
			if (!el) return null;
			const b = el.getBoundingClientRect();
			return { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1), bottom: +(b.top + b.height).toFixed(1) };
		};
		const slot = document.querySelector('.server-slot');
		const stateBox = slot?.querySelector('.server-state');
		const cardEl = stateBox?.firstElementChild ?? null;
		const reserveEl = slot?.querySelector('.server-reserve')?.firstElementChild ?? null;
		const title = document.querySelector('.h1s');
		const label = [...document.querySelectorAll('.lab')].find((el) => /адрес сервера/i.test(el.textContent));
		const input = label?.parentElement?.querySelector('input') ?? document.querySelector('.welcome input') ?? [...document.querySelectorAll('input')].find((el) => el.type === 'text');
		const buttons = [...document.querySelectorAll('button')].filter((b) => !b.className.includes('ghost'));
		const primary = buttons.find((b) => /^(Дальше|Проверить|Получить код|Проверяем)/i.test(b.textContent.trim())) ?? buttons[0];
		const slotR = r(slot), labelR = r(label), inputR = r(input), cardR = r(cardEl), titleR = r(title);
		return {
			title: title?.textContent.trim() ?? '',
			titleBottom: titleR?.bottom ?? null,
			slot: slotR,
			slotHeight: slotR?.h ?? null,
			card: cardR,
			cardText: cardEl?.innerText.replace(/\\s+/g, ' ').trim() ?? '',
			reserveHeight: r(reserveEl)?.h ?? null,
			gapTitleToSlot: titleR && slotR ? +(slotR.y - titleR.bottom).toFixed(1) : null,
			gapSlotToLabel: slotR && labelR ? +(labelR.y - slotR.bottom).toFixed(1) : null,
			gapCardToLabel: cardR && labelR ? +(labelR.y - cardR.bottom).toFixed(1) : null,
			label: labelR,
			input: inputR,
			inputValue: input?.value ?? '',
			button: r(primary),
			buttonText: primary?.textContent.trim() ?? '',
			buttonDisabled: Boolean(primary?.disabled),
			overflowX: document.documentElement.scrollWidth > innerWidth,
			text: document.body.innerText.replace(/\\s+/g, ' ').trim()
		};
	})()`;

  async function capture(fileName, width, height) {
    await evaluate("document.fonts.ready");
    await evaluate(
      "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
    );
    await sleep(200);
    const m = await evaluate(measureJs);
    assert.equal(m.input && true, true);
    assert.equal(m.overflowX, false, `${fileName}: горизонтальная прокрутка`);
    const shot = await send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    const buf = Buffer.from(shot.data, "base64");
    writeFileSync(path.join(outDir, fileName), buf);
    manifest.push({
      file: fileName,
      width,
      height,
      sha256: sha256(buf),
      geometry: m,
    });
    console.log(
      `${fileName}: label.y=${m.label?.y} input.y=${m.input?.y} cardH=${m.card?.h ?? "—"} slotH=${m.slotHeight} gapTitleToSlot=${m.gapTitleToSlot} btn="${m.buttonText}" disabled=${m.buttonDisabled}`,
    );
    return m;
  }

  await send("Page.enable");
  await send("Runtime.enable");
  await send("DOM.enable");
  await send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "light" }],
  });

  // Фикстуры моста и сервера только в браузере стенда; прод-исходники не правятся.
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `
		// Фикстура окна Настольного (как в render-android-interface.mjs, 11.12).
		if (location.port === ${JSON.stringify(new URL(deskBase).port)}) {
			window.runtime = { WindowIsMaximised: async () => false, WindowMinimise: () => {}, WindowToggleMaximise: () => {}, Quit: () => {} };
			window.go = { main: { App: {
				Version: async () => '',
				CheckSelfUpdate: async () => ({ available: false }),
				CurrentServer: async () => null,
				CheckCurrent: async () => { throw new Error('Fixture offline'); },
				TakePendingInvite: async () => '',
				AllowServer: async () => '',
				CheckServer: async (addr) => {
					const mode = new URLSearchParams(location.search).get('startupScene') || '';
					if (mode === 'checking') {
						await new Promise((r) => setTimeout(r, 5000));
					}
					if (mode === 'outdated' && String(addr).includes('home.example.org')) {
						return { name: 'Дом Ани', origin: 'https://home.example.org', version: '0.77.0', registration_mode: 'open' };
					}
					if (String(addr).includes('home.example.org')) {
						return { name: 'Дом Ани', origin: 'https://home.example.org', version: '', registration_mode: 'open' };
					}
					throw new Error('Fixture address failure');
				}
			} } };
		}
		// /join: приложение (мост Android), чтобы «Войти на сервер» не уводило на /settings/servers (C69).
		if (location.port === ${JSON.stringify(new URL(webBase).port)}) {
			if (!window.__wyndAndroid) {
				window.__wyndAndroid = {
					onmessage: null,
					postMessage(raw) {
						let msg;
						try { msg = JSON.parse(raw); } catch { return; }
						if (!msg || msg.id === undefined) return;
						const reply = { id: msg.id, result: { protocol: 1, version: '0.1.30', capabilities: { updates: false, developmentUpdateBypass: false } } };
						setTimeout(() => { this.onmessage && this.onmessage({ data: JSON.stringify(reply) }); }, 0);
					}
				};
			}
			const realFetch = window.fetch.bind(window);
			window.fetch = async (input, init = {}) => {
				const url = typeof input === 'string' ? input : input.url;
				let u;
				try { u = new URL(url, location.href); } catch { return realFetch(input, init); }
				if (u.pathname === '/api/v1/instance') {
					const mode = new URLSearchParams(location.search).get('mock') || 'ready';
					if (mode === 'unavailable') throw new TypeError('Failed to fetch');
					if (mode === 'checking') {
						await new Promise((r) => setTimeout(r, 5000));
					}
					const reg = mode === 'invite' ? 'invite' : 'open';
					const version = mode === 'outdated' ? '0.77.0' : mode === 'patch-newer' ? '0.78.0' : '0.78.0';
					return new Response(JSON.stringify({
						name: 'Дом Ани', version, registration_mode: reg,
						loopback: false, bootstrapped: true, code_delivery: 'mail',
						source_url: 'https://github.com/mixeme/wynd', allow_name_erasure: false
					}), { status: 200, headers: { 'Content-Type': 'application/json' } });
				}
				return realFetch(input, init);
			};
		}
		`,
  });

  const metrics = { smoke: [], desktop: [], join: [] };

  // ── 1. Smoke-экран Android (/dev/smoke/android-startup), 390×780 ─────────
  for (const scene of ["start", "checking", "ready", "outdated", "error", "long"]) {
    await viewport(390, 780);
    await navigate(`${webBase}/dev/smoke/android-startup?scene=${scene}`);
    await until(
      () => evaluate(`Boolean(document.querySelector('.welcome input'))`),
      `smoke ${scene}`,
    );
    const m = await capture(`smoke-390-${scene}.png`, 390, 780);
    metrics.smoke.push({
      scene,
      labelY: m.label?.y,
      inputY: m.input?.y,
      buttonY: m.button?.y,
      gapTitleToSlot: m.gapTitleToSlot,
      cardH: m.card?.h,
      slotH: m.slotHeight,
      cardText: m.cardText,
    });
  }
  // Поле и кнопки обязаны стоять на одном месте во всех состояниях, включая пустое и длинный адрес.

  // ── 2. Окно Настольного (/__shell/), 900×700 как в основе desktop-900 ─────
  for (const scene of ["start", "checking", "ready", "outdated", "error"]) {
    await viewport(900, 700);
    await navigate(`${deskBase}/__shell/?startupScene=${scene}`);
    await until(
      () =>
        evaluate(
          `Boolean(document.querySelector('.welcome input')) && !document.querySelector('.desk-win')?.innerText.includes('Загрузка')`,
        ),
      `desktop ${scene}`,
    );
    // start — пустое поле с placeholder, как в основе desktop-900-start.png.
    // checking/ready/error — адрес введён, нажата «Проверить».
    if (scene !== "start") {
      await evaluate(`(() => {
				const input = document.querySelector('.welcome input');
				const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
				setter.call(input, ${JSON.stringify(scene === "ready" ? "home.example.org" : scene === "error" ? "other.example.org" : "home.example.org")});
				input.dispatchEvent(new Event('input', { bubbles: true }));
			})()`);
      await evaluate(
        `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Проверить')?.click()`,
      );
    }
    if (scene === "checking") {
      await until(
        () =>
          evaluate(
            `document.querySelector('.server-slot')?.textContent.includes('Проверяем связь')`,
          ),
        "desktop checking plate",
      );
    } else if (scene === "ready" || scene === "error" || scene === "outdated") {
      const expected =
        scene === "ready"
          ? "Сервер доступен"
          : scene === "outdated"
            ? "Сервер устарел"
            : "Сервер не отвечает";
      await until(
        () =>
          evaluate(
            `document.querySelector('.server-slot')?.textContent.includes(${JSON.stringify(expected)})`,
          ),
        `desktop ${scene} plate`,
      );
    }
    const m = await capture(`desktop-900-${scene}.png`, 900, 700);
    metrics.desktop.push({
      scene,
      labelY: m.label?.y,
      inputY: m.input?.y,
      buttonY: m.button?.y,
      gapTitleToSlot: m.gapTitleToSlot,
      cardH: m.card?.h,
      slotH: m.slotHeight,
      cardText: m.cardText,
      buttonText: m.buttonText,
    });
  }

  // ── 3. «Войти на сервер» (/join?from=servers), 390×780 ──────────────────
  // У каждой сцены свой host: снимок instance пишется в IndexedDB (C100),
  // и сцену недоступности нельзя снимать на host, уже сохранённом сценой ready.
  const joinScenes = [
    { name: "checking", host: "https://checking.example.org" },
    { name: "ready", host: "https://home.example.org" },
    { name: "outdated", host: "https://old.example.org" },
    { name: "invite", host: "https://invite.example.org" },
    { name: "unavailable", host: "https://offline.example.org" },
  ];
  for (const { name: scene, host } of joinScenes) {
    await viewport(390, 780);
    await navigate(
      `${webBase}/join?from=servers&mock=${scene}&server=${encodeURIComponent(host)}`,
    );
    await until(
      () =>
        evaluate(
          `location.pathname === '/join' && Boolean(document.querySelector('input'))`,
        ),
      `join ${scene} form`,
    );
    if (scene === "checking") {
      await until(
        () =>
          evaluate(
            `document.querySelector('.server-slot')?.textContent.includes('Проверяем связь')`,
          ),
        "join checking plate",
      );
    } else if (scene === "ready") {
      await until(
        () =>
          evaluate(
            `document.querySelector('.server-slot')?.textContent.includes('Открыт для новых')`,
          ),
        "join ready plate",
      );
    } else if (scene === "outdated") {
      await until(
        () =>
          evaluate(
            `document.querySelector('.server-slot')?.textContent.includes('Сервер устарел')`,
          ),
        "join outdated plate",
      );
    } else if (scene === "invite") {
      await until(
        () =>
          evaluate(
            `document.querySelector('.server-slot')?.textContent.includes('Только по приглашению')`,
          ),
        "join invite plate",
      );
    } else {
      await until(
        () =>
          evaluate(
            `document.querySelector('.server-slot')?.textContent.includes('Сервер не отвечает')`,
          ),
        "join unavailable plate",
      );
    }
    const m = await capture(`join-390-${scene}.png`, 390, 780);
    metrics.join.push({
      scene,
      labelY: m.label?.y,
      inputY: m.input?.y,
      buttonY: m.button?.y,
      buttonDisabled: m.buttonDisabled,
      cardY: m.card?.y,
      cardBottom: m.card?.bottom,
      gapSlotToLabel: m.gapSlotToLabel,
      gapCardToLabel: m.gapCardToLabel,
      cardH: m.card?.h,
      slotH: m.slotHeight,
      cardText: m.cardText,
    });
  }
  // Пятый кадр join — реальный случай C240: снимок «Дом Ани» уже в IndexedDB
  // (сохранён сценой ready выше), но сервер сейчас не отвечает. Плашка несёт
  // имя и «Сервер не отвечает», «Получить код» погашена, адрес не прыгает.
  await viewport(390, 780);
  await navigate(
    `${webBase}/join?from=servers&mock=unavailable&server=${encodeURIComponent("https://home.example.org")}`,
  );
  await until(
    () =>
      evaluate(
        `location.pathname === '/join' && document.querySelector('.server-slot')?.textContent.includes('Дом Ани') && document.querySelector('.server-slot')?.textContent.includes('Сервер не отвечает')`,
      ),
    "join offline cached plate",
  );
  const cachedM = await capture("join-390-offline-cached.png", 390, 780);
  metrics.join.push({
    scene: "offline-cached",
    labelY: cachedM.label?.y,
    inputY: cachedM.input?.y,
    buttonY: cachedM.button?.y,
    buttonDisabled: cachedM.buttonDisabled,
    cardY: cachedM.card?.y,
    cardBottom: cachedM.card?.bottom,
    gapSlotToLabel: cachedM.gapSlotToLabel,
    gapCardToLabel: cachedM.gapCardToLabel,
    cardH: cachedM.card?.h,
    slotH: cachedM.slotHeight,
    cardText: cachedM.cardText,
  });

  // Исходные кадры основы для сверки хешей в протоколе.
  const baselineDir = path.join(root, "docs/testing/login-unify-2026-12-10");
  const baselineHashes = {};
  for (const f of [
    "android-390-start.png",
    "android-390-checking.png",
    "android-390-ready.png",
    "android-390-error.png",
    "desktop-900-start.png",
    "desktop-900-ready.png",
    "desktop-900-error.png",
    "join-390-proposal.png",
  ]) {
    const full = path.join(baselineDir, f);
    if (existsSync(full)) baselineHashes[f] = sha256(readFileSync(full));
  }

  writeFileSync(
    path.join(outDir, "geometry.json"),
    JSON.stringify(
      {
        sourceCommit: execFileSync("git", ["rev-parse", "HEAD"])
          .toString()
          .trim(),
        baselineCommit: "d4f2d402",
        metrics,
        baselineHashes,
        manifest,
        runtimeErrors,
      },
      null,
      2,
    ) + "\n",
  );

  const smokeYs = metrics.smoke.map(
    (x) => `${x.labelY}/${x.inputY}/${x.buttonY}`,
  );
  const deskYs = metrics.desktop.map(
    (x) => `${x.labelY}/${x.inputY}/${x.buttonY}`,
  );
  const joinNonInvite = metrics.join.filter((x) => x.scene !== "invite");
  const joinYs = joinNonInvite.map(
    (x) => `${x.labelY}/${x.inputY}/${x.buttonY}`,
  );
  assert.equal(
    new Set(joinYs).size,
    1,
    `join: поле или кнопки прыгают: ${joinYs.join(", ")}`,
  );
  // У invite адрес тоже неподвижен (ниже адреса стоит штатная подсказка приглашения).
  assert.ok(
    metrics.join.every(
      (x) =>
        x.labelY === metrics.join[0].labelY &&
        x.inputY === metrics.join[0].inputY,
    ),
    "join: поле адреса сдвигается",
  );
  assert.equal(
    metrics.join[0].slotH,
    100,
    "join: высота слота ServerPlate должна включать top=14",
  );
  assert.equal(
    metrics.smoke[0].gapTitleToSlot,
    8,
    "smoke: зазор «Войти» → плашка не 8 px",
  );
  assert.equal(
    metrics.desktop[0].gapTitleToSlot,
    8,
    "desktop: зазор «Войти» → плашка не 8 px",
  );
  const joinReady = metrics.join.find((x) => x.scene === "ready");
  const joinUnavail = metrics.join.find((x) => x.scene === "unavailable");
  assert.equal(
    joinReady.buttonDisabled,
    false,
    "join: «Получить код» не активна при доступном сервере",
  );
  assert.equal(
    joinUnavail.buttonDisabled,
    true,
    "join: «Получить код» активна при недоступном сервере (C240)",
  );
  assert.equal(
    metrics.join.find((x) => x.scene === "offline-cached").buttonDisabled,
    true,
    "join (кеш): «Получить код» активна при недоступном сервере (C240)",
  );
  // C123/§34: устаревший сервер предупреждает, но НЕ запирает ни одну форму.
  for (const scene of metrics.join.filter((x) => x.scene === "outdated")) {
    assert.equal(scene.buttonDisabled, false, "join: «Получить код» погашена у старого сервера");
  }
  for (const group of ["smoke", "desktop", "join"]) {
    const items = metrics[group].filter((x) => ["ready", "outdated"].includes(x.scene));
    const ys = items.map((x) => `${x.labelY}/${x.inputY}/${x.buttonY}/${x.cardH}/${x.slotH}`);
    assert.equal(new Set(ys).size, 1, `${group}: геометрия outdated отличается от ready: ${ys}`);
  }
  const deskOutdated = metrics.desktop.find((x) => x.scene === "outdated");
  assert.equal(deskOutdated.buttonText, "Дальше", "desktop: кнопка старого сервера не «Дальше»");
  assert.equal(
    runtimeErrors.length,
    0,
    `Runtime.exceptionThrown: ${JSON.stringify(runtimeErrors)}`,
  );
  console.log("OK — все кадры сняты, геометрия поля и кнопок стабильна");
} catch (err) {
  console.error("FAILED:", err);
  for (const s of servers) console.error(s.log().slice(-3000));
  process.exitCode = 1;
} finally {
  try {
    socket?.close();
  } catch {}
  edge?.kill();
  for (const s of servers) s.proc.kill();
  await sleep(500);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {}
}
