// Предварительная приёмка плана 50. Нужны vite dev в web (5173) и
// cmd/wynd-desktop/frontend (5179). Рендерит настоящие Svelte-исходники;
// демонстрационный Wails-мост существует только в отдельном headless-профиле.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";

const root = fileURLToPath(new URL("../", import.meta.url));
const bundle = process.argv.includes("--startup-bundle");
const offlineReview = process.argv.includes("--startup-offline-review");
const startup = bundle || offlineReview || process.argv.includes("--startup");
let bundleServer;
let clientBase = "http://127.0.0.1:5173/dev/smoke/android-startup";
if (bundle) {
  const assets = path.join(
    root,
    "android/app/build/generated/startup-assets/startup",
  );
  bundleServer = createServer((request, response) => {
    const url = new URL(request.url, "http://local");
    const relative = decodeURIComponent(url.pathname).replace(
      /^\/startup\//,
      "",
    );
    const file = path.resolve(assets, relative.replace(/^\//, ""));
    if (!file.startsWith(assets + path.sep)) {
      response.writeHead(403);
      response.end();
      return;
    }
    try {
      response.setHeader(
        "Content-Type",
        {
          ".html": "text/html",
          ".js": "text/javascript",
          ".css": "text/css",
          ".woff2": "font/woff2",
          ".svg": "image/svg+xml",
        }[path.extname(file)] ?? "application/octet-stream",
      );
      response.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'",
      );
      response.end(readFileSync(file));
    } catch {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise((resolve, reject) => {
    bundleServer.once("error", reject);
    bundleServer.listen(0, "127.0.0.1", resolve);
  });
  clientBase = `http://127.0.0.1:${bundleServer.address().port}/startup/index.html`;
}
const output = path.join(
  root,
  offlineReview
    ? "dev/screens/shots/android-pc3-implementation-2026-11-18"
    : bundle
      ? "dev/screens/shots/android-startup-bundle-2026-11-17"
      : startup
        ? "dev/screens/shots/android-startup-cards-2026-11-17"
        : "dev/screens/shots/android-interface-preview-2026-11-16",
);
const profile = path.join(
  root,
  "tmp",
  `android-interface-render-${process.pid}`,
);
mkdirSync(output, { recursive: true });
mkdirSync(profile, { recursive: true });
const edge = spawn(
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
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, label) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (await check()) return;
    await sleep(250);
  }
  throw new Error(`Timeout: ${label}`);
}
let socket;
let browserSocket;
const errors = [];
const captures = [];
const layoutChecks = [];
try {
  const portFile = path.join(profile, "DevToolsActivePort");
  await until(() => {
    try {
      return readFileSync(portFile, "utf8").includes("/devtools/");
    } catch {
      return false;
    }
  }, "headless Edge");
  const [port, browserPath] = readFileSync(portFile, "utf8")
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
    const reply = JSON.parse(data);
    if (reply.method === "Runtime.exceptionThrown")
      errors.push(reply.params.exceptionDetails);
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
      }, 30000);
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
  async function waitElement(selector) {
    await until(
      () => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`),
      selector,
    );
  }
  async function navigate(url) {
    const target = new URL(url).href;
    const navigation = await send("Page.navigate", { url: target });
    assert(!navigation.errorText, navigation.errorText);
    await until(async () => {
      try {
        const tree = await send("Page.getFrameTree");
        if (
          tree.frameTree.frame.url !== target ||
          (navigation.loaderId &&
            tree.frameTree.frame.loaderId !== navigation.loaderId)
        )
          return false;
        return await evaluate(
          `location.href === ${JSON.stringify(target)} && document.readyState === 'complete' && !!document.body?.textContent?.trim()`,
        );
      } catch {
        return false;
      }
    }, target);
  }
  async function click(label) {
    await evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find((el) =>
        el.getAttribute('aria-label') === ${JSON.stringify(label)} || el.textContent.trim() === ${JSON.stringify(label)});
      if (!button || button.disabled) throw new Error('Unavailable button: ' + ${JSON.stringify(label)});
      button.click();
    })()`);
    await sleep(150);
  }
  async function capture(name, width, height) {
    await evaluate("document.fonts.ready");
    await evaluate(
      `new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
    );
    await sleep(200);
    const geometry = await evaluate(`({
      width: innerWidth, height: innerHeight, dpr: devicePixelRatio,
      overflow: document.documentElement.scrollWidth > innerWidth,
      controlsOutsideViewport: [...document.querySelectorAll('.welcome input, .welcome .btn')].filter(el => {
        const box = el.getBoundingClientRect(); return box.left < 0 || box.right > innerWidth || box.top < 0 || box.bottom > innerHeight;
      }).length,
      feedback: (() => { const el=document.querySelector('.server-state'); return el ? {height:el.clientHeight,scrollHeight:el.scrollHeight} : null; })(),
      elements: [...document.querySelectorAll('.bar, .h1s, h1, .welcome-mark, .welcome-logo, .hint, .lab, .row2, .btn, .dlg, .ib, input')].filter(el => getComputedStyle(el).visibility !== 'hidden').map(el => {
        const r = el.getBoundingClientRect();
        return { text: el.getAttribute('aria-label') || el.textContent.trim(),
          x: r.x, y: r.y, width: r.width, height: r.height, font: getComputedStyle(el).fontSize };
      })
    })`);
    assert.equal(geometry.width, width);
    assert.equal(geometry.height, height);
    assert.equal(geometry.overflow, false, name);
    if (offlineReview || (startup && name.startsWith("android")))
      assert.equal(geometry.controlsOutsideViewport, 0, name);
    if (startup && name.startsWith("android") && geometry.feedback)
      assert(
        geometry.feedback.scrollHeight <= geometry.feedback.height + 1,
        `Hidden card content: ${name}`,
      );
    const shot = await send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    const bytes = Buffer.from(shot.data, "base64");
    writeFileSync(path.join(output, `${name}.png`), bytes);
    captures.push({
      name,
      ...geometry,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    console.log(`${name}: ${width}x${height}`);
  }
  async function captureOfflineReview(width, height) {
    const frames = [["android", `${clientBase}?scene=offline`]];
    if (width >= 500) {
      const desktop = "http://127.0.0.1:5179/__shell/?startupScene=offline";
      frames.unshift(["desktop", desktop]);
    }
    const actions = () =>
      evaluate(`[...document.querySelectorAll('.welcome button')].map(el => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return [x, y, width, height];
      })`);
    for (const [name, url] of frames) {
      await navigate(url);
      await waitElement(".welcome-logo");
      await until(
        () =>
          evaluate(
            "document.querySelector('.welcome .server-card')?.innerText.includes('Сервер не отвечает')",
          ),
        name,
      );
      await capture(`${name}-${width}-offline`, width, height);
      const before = await actions();
      assert.equal(before.length, 2, name);
      await click("Повторить");
      await until(
        () =>
          evaluate(
            "document.querySelector('.welcome .server-card')?.innerText.includes('Проверяем связь…') && document.querySelector('.welcome button:disabled')?.innerText.trim() === 'Повторить'",
          ),
        `${name} retry`,
      );
      await capture(`${name}-${width}-retry`, width, height);
      assert.equal(
        await evaluate(
          "document.querySelector('.welcome :is(h1, .h1s)') !== null",
        ),
        false,
        `${name} repeats the status as a heading`,
      );
      assert.deepEqual(await actions(), before, `${name} actions moved`);
      const check = { name, width, height, offlineActionsStable: true };
      if (name === "android") {
        await click("Другой сервер");
        await waitElement(
          '.welcome input[aria-label="Адрес сервера или приглашение"]',
        );
        assert.equal(
          await evaluate("document.querySelector('.welcome input').value"),
          "",
        );
        check.returnsToAddress = true;
      }
      layoutChecks.push(check);
    }
  }
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "light" }],
  });
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: startup
      ? `
    if (location.port === '5179') {
      const offline = new URLSearchParams(location.search).get('startupScene') === 'offline';
      const saved = {name:'Дом Ани',origin:'https://home.example.org'};
      let checked = false;
      if (${offlineReview}) window.runtime = {WindowIsMaximised: async () => false};
      window.go = {main:{App:{
        Version: async () => '', CheckSelfUpdate: async () => ({available:false}),
        CurrentServer: async () => offline ? saved : null,
        CheckCurrent: async () => {
          if (${offlineReview} && checked) return new Promise(() => {});
          checked = true;
          throw new Error('Fixture offline');
        },
        CheckServer: async (addr) => {
          // Единый вход: home.example.org отвечает, прочие адреса — отказ.
          if (String(addr).includes('home.example.org'))
            return { name: 'Дом Ани', origin: 'https://home.example.org', version: '', registration_mode: 'open' };
          throw new Error('Fixture address failure');
        }
      }}};
    }
    `
      : `
    if (location.port === '5179') {
      const servers = [
        { name: 'Дом Ани', origin: 'https://home.example.org' },
        { name: 'У Славы', origin: 'https://wynd.u-slavy.ru' }
      ];
      window.__wyndIframePath = 'about:blank';
      window.go = { main: { App: {
        Version: async () => '', CheckSelfUpdate: async () => ({ available: false }),
        CurrentServer: async () => servers[0], CheckCurrent: async () => servers[0],
        ListServers: async () => servers,
        PreviewServer: async () => ({ name: 'Файлы', origin: 'https://files.example.org' })
      } } };
    }
  `,
  });
  if (bundle)
    await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `
    if (location.origin === ${JSON.stringify(new URL(clientBase).origin)}) {
      window.__startupSent=[];
      window.__wyndStartup={onmessage:null,postMessage(raw){
        const request=JSON.parse(raw);window.__startupSent.push(request);
        const query=new URLSearchParams(location.search);
        const reply={id:request.id,protocol:1};
        const scene=query.get('scene')||'start';
        if(request.op==='state'){reply.offline=query.has('offline')||scene.startsWith('offline');reply.selected={origin:'https://home.example.org',name:'Дом Ани'};}
        if(request.op==='check') {
          if(scene==='checking')return;
          if(scene==='error'||request.address==='other.example.org')reply.error='failed';
          else reply.preview={origin:'https://home.example.org',name:scene==='long'?'Семейный сервер на даче':'Дом Ани'};
        }
        if(request.op==='open') window.__startupOpened=request.address;
        if(request.op==='retry') return;
        setTimeout(()=>window.__wyndStartup.onmessage?.({data:JSON.stringify(reply)}),request.op==='check'?500:0);
      }};
    }
  `,
    });
  const sizes = [
    [390, 780],
    [360, 640],
  ];
  if (offlineReview) sizes.unshift([500, 640]);
  for (const [width, height] of sizes) {
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: true,
    });
    if (offlineReview) {
      await captureOfflineReview(width, height);
      continue;
    }
    if (startup) {
      for (const baseline of [true, false]) {
        for (const scene of baseline
          ? ["start", "ready", "error", "offline"]
          : [
              "start",
              "checking",
              "ready",
              "error",
              "long",
              "offline",
              "offline-checking",
            ]) {
          const url = baseline
            ? `http://127.0.0.1:5179/__shell/?startupScene=${scene}`
            : `${clientBase}?scene=${scene}`;
          await navigate(url);
          await waitElement(
            scene.startsWith("offline") ? ".welcome-logo" : ".welcome input",
          );
          if (baseline && (scene === "ready" || scene === "error")) {
            // Единый вход: проверка ставит плашку, второй шаг — «Дальше».
            await send("Page.bringToFront");
            await evaluate(`document.querySelector('input').focus()`);
            await send("Input.insertText", {
              text: scene === "ready" ? "home.example.org" : "other.example.org",
            });
            await sleep(100);
            await click("Проверить");
            await until(
              () =>
                evaluate(
                  `document.querySelector('.server-state')?.textContent.includes(${JSON.stringify(scene === "ready" ? "Сервер доступен" : "Сервер не отвечает")})`,
                ),
              scene,
            );
          }
          if (bundle && !baseline) {
            if (scene === "offline-checking") {
              await until(
                () => evaluate(`!!document.querySelector('.welcome-logo')`),
                "offline state",
              );
              await click("Повторить");
            } else if (!scene.startsWith("offline") && scene !== "start") {
              await evaluate(`document.querySelector('input').focus()`);
              await send("Input.insertText", {
                text:
                  scene === "long"
                    ? "family-photos-and-stories.example.org:8443"
                    : "home.example.org",
              });
              await click("Проверить");
            }
          }
          if (!baseline && scene !== "start") {
            const selector = scene.startsWith("offline")
              ? ".welcome .server-card"
              : ".server-state";
            const caption =
              scene === "checking" || scene === "offline-checking"
                ? "Проверяем связь…"
                : scene === "ready" || scene === "long"
                  ? "Сервер доступен"
                  : "Сервер не отвечает";
            await until(
              () =>
                evaluate(
                  `document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(caption)})`,
                ),
              caption,
            );
          }
          await evaluate("document.activeElement?.blur()");
          await capture(
            `${baseline ? "desktop" : "android"}-${width}-${scene}`,
            width,
            height,
          );
        }
      }
      const buttons = (frame) =>
        frame.elements
          .filter((el) =>
            [
              "Проверить",
              "Дальше",
              "Проверяем…",
              "Сканировать QR-код",
              "Фото с QR-кодом",
            ].includes(el.text),
          )
          .map(({ x, y, width, height }) => ({ x, y, width, height }));
      const reference = buttons(
        captures.find((frame) => frame.name === `android-${width}-start`),
      );
      assert.equal(reference.length, 3);
      for (const scene of ["checking", "ready", "error", "long"]) {
        assert.deepEqual(
          buttons(
            captures.find(
              (frame) => frame.name === `android-${width}-${scene}`,
            ),
          ),
          reference,
          `Buttons moved: ${width} ${scene}`,
        );
      }
      const readButtons = () =>
        evaluate(`Array.from(document.querySelectorAll('.welcome .btn')).map(el=>{
        const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};
      })`);
      await navigate(`${clientBase}?scene=ready`);
      if (bundle) {
        await waitElement(".welcome input");
        await evaluate(`document.querySelector('input').focus()`);
        await send("Input.insertText", { text: "home.example.org" });
        await click("Проверить");
      }
      await until(
        () =>
          evaluate(
            `document.querySelector('.server-state')?.textContent.includes('Сервер доступен')`,
          ),
        "ready for live check",
      );
      await evaluate("document.fonts.ready");
      const live = await readButtons();
      await evaluate(
        `document.querySelector('input').focus();document.querySelector('input').select()`,
      );
      await send("Input.insertText", { text: "other.example.org" });
      await sleep(150);
      assert.equal(
        await evaluate(
          `!!document.querySelector('.server-state .server-card')`,
        ),
        false,
      );
      assert.deepEqual(
        await readButtons(),
        live,
        "Buttons moved while clearing response",
      );
      await click("Проверить");
      assert.deepEqual(
        await readButtons(),
        live,
        "Buttons moved when error appeared",
      );
      await navigate(`${clientBase}?scene=offline`);
      await until(
        () =>
          evaluate(
            `document.querySelector('.welcome .server-card')?.textContent.includes('Сервер не отвечает')`,
          ),
        "offline retry check",
      );
      await evaluate("document.fonts.ready");
      const retry = await readButtons();
      await click("Повторить");
      assert.deepEqual(
        await readButtons(),
        retry,
        "Retry button moved while checking",
      );
      layoutChecks.push({
        width,
        staticStates: ["start", "checking", "ready", "error", "long"],
        liveTransitions: ["ready to empty", "empty to error", "offline retry"],
        buttonsStable: true,
      });
      if (bundle) {
        await navigate(`${clientBase}?nativeFixture`);
        await waitElement(".welcome input");
        await evaluate("document.fonts.ready");
        const fixed = await readButtons();
        const target = "https://home.example.org/invite/AbC-7?join=Case";
        await evaluate(`document.querySelector('input').focus()`);
        await send("Input.insertText", { text: target });
        await click("Проверить");
        await until(
          () =>
            evaluate(
              `document.querySelector('.server-state')?.textContent.includes('Проверяем связь')`,
            ),
          "native checking",
        );
        assert.deepEqual(await readButtons(), fixed);
        await until(
          () =>
            evaluate(
              `document.querySelector('.server-state')?.textContent.includes('Сервер доступен')`,
            ),
          "native ready",
        );
        assert.deepEqual(await readButtons(), fixed);
        assert.equal(await evaluate("window.__startupOpened"), undefined);
        await capture(`native-${width}-ready`, width, height);
        await click("Дальше");
        assert.equal(await evaluate("window.__startupOpened"), target);
        assert.deepEqual(await readButtons(), fixed);
        await navigate(`${clientBase}?nativeFixture`);
        await waitElement(".welcome input");
        await evaluate(`document.querySelector('input').focus()`);
        await send("Input.insertText", { text: "home.example.org" });
        await click("Проверить");
        await evaluate(`document.querySelector('input').select()`);
        await send("Input.insertText", { text: "other.example.org" });
        await sleep(650);
        assert.equal(
          await evaluate(
            `!!document.querySelector('.server-state .server-card')`,
          ),
          false,
          "late response restored old server",
        );
        await navigate(`${clientBase}?nativeFixture&offline`);
        await until(
          () =>
            evaluate(
              `document.querySelector('.welcome-logo') && document.querySelector('.welcome .server-card')?.textContent.includes('Дом Ани')`,
            ),
          "native unavailable",
        );
        await evaluate("document.fonts.ready");
        const retryButtons = await readButtons();
        await capture(`native-${width}-offline`, width, height);
        await click("Повторить");
        assert.deepEqual(await readButtons(), retryButtons);
        await click("Другой сервер");
        assert.equal(
          await evaluate(`document.querySelector('input').value`),
          "",
        );
        layoutChecks.push({
          width,
          nativePortFixture: true,
          checks: [
            "check does not select",
            "explicit open preserves invitation",
            "late response ignored",
            "offline retry stable",
            "other server clears form",
          ],
        });
      }
      continue;
    }
    for (const baseline of [true, false]) {
      const prefix = `${baseline ? "desktop" : "android"}-${width}`;
      await navigate(
        baseline
          ? "http://127.0.0.1:5179/__shell/"
          : "http://127.0.0.1:5173/dev/smoke/android-interface",
      );
      if (baseline) {
        await waitElement(".server-host");
        await evaluate(
          `window.postMessage({ type: 'wynd:open-interface' }, location.origin)`,
        );
      }
      await waitElement(".removable-server");
      await capture(`${prefix}-choice`, width, height);
      await click("Убрать сервер «У Славы» из списка");
      await waitElement("[role=dialog]");
      await capture(`${prefix}-confirm`, width, height);
      await click("Оставить");
      assert.equal(
        await evaluate(`!!document.querySelector('[role=dialog]')`),
        false,
      );
      await click("Добавить сервер интерфейса");
      await waitElement("input");
      await send("Page.bringToFront");
      await evaluate(`document.querySelector('input').focus()`);
      await send("Input.insertText", { text: "files.example.org" });
      await sleep(100);
      await send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "Tab",
        code: "Tab",
        windowsVirtualKeyCode: 9,
      });
      await send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "Tab",
        code: "Tab",
        windowsVirtualKeyCode: 9,
      });
      await waitElement(".server-card");
      await capture(`${prefix}-add`, width, height);
    }
  }
  if (startup) {
    // Кадры Настольного в настольном размере: окно ~900×700, форма — колонка
    // 390 по центру.
    await send("Emulation.setDeviceMetricsOverride", {
      width: 900,
      height: 700,
      deviceScaleFactor: 1,
      mobile: false,
    });
    for (const scene of ["start", "ready", "error"]) {
      await navigate(`http://127.0.0.1:5179/__shell/?startupScene=${scene}`);
      await waitElement(".welcome input");
      if (scene !== "start") {
        await send("Page.bringToFront");
        await evaluate(`document.querySelector('input').focus()`);
        await send("Input.insertText", {
          text: scene === "ready" ? "home.example.org" : "other.example.org",
        });
        await sleep(100);
        await click("Проверить");
        await until(
          () =>
            evaluate(
              `document.querySelector('.server-state')?.textContent.includes(${JSON.stringify(scene === "ready" ? "Сервер доступен" : "Сервер не отвечает")})`,
            ),
          scene,
        );
      }
      await evaluate("document.activeElement?.blur()");
      await capture(`desktop-900-${scene}`, 900, 700);
    }
  }
  if (startup) {
    // Кадр предложения «Войти на сервер»: плашка над полем (основа 03.12).
    await send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 780,
      deviceScaleFactor: 1,
      mobile: true,
    });
    await navigate("http://127.0.0.1:5173/join?from=servers");
    await waitElement("input");
    await send("Page.bringToFront");
    await evaluate(
      `document.querySelector('input').focus();document.querySelector('input').select()`,
    );
    await send("Input.insertText", { text: "home.example.org" });
    await sleep(100);
    await send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Tab",
      code: "Tab",
      windowsVirtualKeyCode: 9,
    });
    await send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Tab",
      code: "Tab",
      windowsVirtualKeyCode: 9,
    });
    await until(
      () => evaluate(`document.body?.innerText.includes('Сервер не отвечает')`),
      "join proposal plate",
    );
    await evaluate("document.activeElement?.blur()");
    await capture("join-390-proposal", 390, 780);
  }
  assert.equal(errors.length, 0, JSON.stringify(errors));
  const files = [
    ...(startup
      ? [
          "web/src/routes/dev/smoke/android-startup/+page.svelte",
          "web/src/lib/layouts/PlainLayout.svelte",
          "web/src/lib/components/forms/ScreenTitle.svelte",
          "web/src/lib/components/Mark.svelte",
          "web/src/lib/components/Logo.svelte",
          "web/src/lib/components/forms/FilePicker.svelte",
          "web/src/lib/components/forms/QrScanner.svelte",
        ]
      : []),
    "web/src/routes/dev/smoke/android-interface/+page.svelte",
    "cmd/wynd-desktop/frontend/src/App.svelte",
    "cmd/wynd-desktop/frontend/src/app.css",
    "web/src/lib/layouts/FormLayout.svelte",
    "web/src/lib/components/data/ServerRow.svelte",
    "web/src/lib/components/overlays/ConfirmDialog.svelte",
    "web/src/lib/styles/ui.css",
    "web/src/routes/+layout.svelte",
    "web/src/lib/styles/tokens.css",
    "web/src/lib/components/chrome/PhoneFrame.svelte",
    "web/src/lib/components/chrome/BackBar.svelte",
    "web/src/lib/components/data/Row.svelte",
    "web/src/lib/components/forms/Button.svelte",
    "web/src/lib/components/forms/Hint.svelte",
    "web/src/lib/components/forms/Input.svelte",
    "web/src/lib/components/forms/Label.svelte",
    "web/src/lib/components/forms/IconButton.svelte",
    "web/src/lib/components/overlays/Dialog.svelte",
    "web/src/lib/components/overlays/Scrim.svelte",
    "scripts/render-android-interface.mjs",
    ...(offlineReview
      ? [
          "docs/plans/55-desktop-frames.svelte.txt",
          "docs/plans/56-server-cards-frames.svelte.txt",
        ]
      : []),
    ...(bundle
      ? [
          "web/vite.android-startup.config.ts",
          "web/src/lib/android/startup.ts",
          "web/src/android-startup/main.svelte.ts",
        ]
      : []),
  ];
  writeFileSync(
    path.join(output, "source-sha256.json"),
    JSON.stringify(
      {
        headBeforeRender: execFileSync("git", ["rev-parse", "HEAD"], {
          cwd: root,
          encoding: "utf8",
        }).trim(),
        sources: Object.fromEntries(
          files.map((f) => [
            f,
            createHash("sha256")
              .update(readFileSync(path.join(root, f)))
              .digest("hex"),
          ]),
        ),
        captures,
        layoutChecks,
        errors,
      },
      null,
      2,
    ),
  );
  browserSocket = new WebSocket(`ws://127.0.0.1:${port}${browserPath}`);
  await new Promise((resolve) =>
    browserSocket.addEventListener("open", resolve, { once: true }),
  );
  browserSocket.send(JSON.stringify({ id: 1, method: "Browser.close" }));
  await Promise.race([
    new Promise((resolve) =>
      browserSocket.addEventListener("close", resolve, { once: true }),
    ),
    sleep(3000),
  ]);
} finally {
  socket?.close();
  if (bundleServer) {
    bundleServer.closeAllConnections();
    await new Promise((resolve) => bundleServer.close(resolve));
  }
  browserSocket?.close();
  if (edge.exitCode === null) {
    await Promise.race([
      new Promise((resolve) => edge.once("exit", resolve)),
      sleep(1500),
    ]);
    if (edge.exitCode === null) edge.kill();
  }
  // Только собственный временный профиль под <repo>/tmp, никогда пользовательский.
  assert(
    path
      .resolve(profile)
      .startsWith(path.join(path.resolve(root), "tmp") + path.sep),
  );
  await sleep(1000);
  try {
    rmSync(profile, {
      recursive: true,
      force: true,
      maxRetries: 8,
      retryDelay: 300,
    });
  } catch {
    console.warn(`Temporary profile remains: ${profile}`);
  }
}
