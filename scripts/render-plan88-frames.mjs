// Настоящий рендер кадров плана 88 (/join?from=servers) для приёмки владельцем.
// Стенд повторяет scripts/render-serverplate.mjs: vite dev для web/, фикстура
// __wyndAndroid и window.fetch (/api/v1/instance) в браузере, headless Edge CDP.
// Исходники маршрута скрипт не меняет — снимает то, что лежит в worktree.
//
// Запуск из корня worktree:
//   WYND_PLAN88_OUT=docs/testing/plan88-join-frames-2027-01-01 node scripts/render-plan88-frames.mjs
// или с WYND_PLAN88_MODE=baseline — снимает текущую основу для сверки.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const outDir = path.resolve(
  root,
  process.env.WYND_PLAN88_OUT ?? "docs/testing/plan88-join-frames-2027-01-01",
);
const mode = process.env.WYND_PLAN88_MODE ?? "proposal";
const profile = path.join(tmpdir(), `wynd-p88-edge-${process.pid}`);

mkdirSync(outDir, { recursive: true });
mkdirSync(profile, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

const freePort = await new Promise((resolve) => {
  const srv = net.createServer();
  srv.listen(0, "127.0.0.1", () => {
    const p = srv.address().port;
    srv.close(() => resolve(p));
  });
});
const webBase = `http://127.0.0.1:${freePort}`;

const vite = spawn(
  process.execPath,
  [
    "node_modules/vite/bin/vite.js",
    "--host",
    "127.0.0.1",
    "--port",
    String(freePort),
    "--strictPort",
  ],
  {
    cwd: path.join(root, "web"),
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  },
);
let viteLog = "";
vite.stdout.on("data", (d) => (viteLog += d.toString()));
vite.stderr.on("data", (d) => (viteLog += d.toString()));

let edge;
let socket;
const runtimeErrors = [];
const manifest = [];

async function until(check, label, attempts = 240) {
  for (let i = 0; i < attempts; i++) {
    try {
      if (await check()) return;
    } catch {}
    await sleep(250);
  }
  throw new Error(`Timeout: ${label}`);
}

try {
  await until(
    () => fetch(`${webBase}/`).then((r) => r.ok),
    `web vite ${webBase}`,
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
      "--force-device-scale-factor=1",
      "--force-color-profile=srgb",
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

  let seq = 0;
  const pending = new Map();
  socket.addEventListener("message", ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.method === "Runtime.exceptionThrown") {
      runtimeErrors.push(
        msg.params.exceptionDetails?.exception?.description ??
          msg.params.exceptionDetails?.text,
      );
    }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.error) p.reject(new Error(msg.error.message));
    else p.resolve(msg.result);
  });
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 60000);
      pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const r = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    assert(!r.exceptionDetails, r.exceptionDetails?.exception?.description);
    return r.result.value;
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

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 780,
    deviceScaleFactor: 1,
    mobile: true,
  });
  await send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: "light" },
      { name: "prefers-reduced-motion", value: "reduce" },
    ],
  });

  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `
			if (!window.__wyndAndroid) {
				window.__wyndAndroid = {
					onmessage: null,
					postMessage(raw) {
						let msg;
						try { msg = JSON.parse(raw); } catch { return; }
						if (!msg || msg.id === undefined) return;
						const reply = { id: msg.id, result: { protocol: 1, version: '0.1.33', capabilities: { updates: false, developmentUpdateBypass: false } } };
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
					if (mode === 'checking') await new Promise((r) => setTimeout(r, 5000));
					const reg = mode === 'invite' ? 'invite' : mode === 'closed' ? 'closed' : 'open';
					return new Response(JSON.stringify({
						name: 'Дом Ани', version: '0.78.0', registration_mode: reg,
						loopback: false, bootstrapped: true, code_delivery: 'mail',
						source_url: 'https://github.com/mixeme/wynd', allow_name_erasure: false
					}), { status: 200, headers: { 'Content-Type': 'application/json' } });
				}
				return realFetch(input, init);
			};
		`,
  });

  const measureJs = `(() => {
		const r = (el) => {
			if (!el) return null;
			const b = el.getBoundingClientRect();
			return { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1), bottom: +(b.top + b.height).toFixed(1) };
		};
		const slot = document.querySelector('.server-slot');
		const addrLabel = [...document.querySelectorAll('.lab')].find((el) => /адрес сервера/i.test(el.textContent));
		const addrInput = addrLabel?.parentElement?.querySelector('input[type="text"]') ?? document.querySelector('input[type="text"]');
		const mailLabel = [...document.querySelectorAll('.lab')].find((el) => el.textContent.trim().toLowerCase() === 'почта');
		const codeBtn = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Получить код');
		const qrBtn = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Сканировать QR-код');
		const allBtns = [...document.querySelectorAll('button')].filter((b) => b.textContent.trim());
		const lastVisible = [...allBtns].filter((b) => { const bb = b.getBoundingClientRect(); return bb.width > 0 && bb.height > 0; }).pop();
		const fb = document.querySelector('.form-body');
		return {
			title: document.querySelector('.bar .t')?.textContent.trim() ?? '',
			slot: r(slot),
			addrLabelText: addrLabel?.textContent.trim() ?? '',
			addrLabel: r(addrLabel),
			addrInput: r(addrInput),
			addrValue: addrInput?.value ?? '',
			placeholder: addrInput?.placeholder ?? '',
			mailLabel: r(mailLabel),
			codeBtn: r(codeBtn),
			codeDisabled: Boolean(codeBtn?.disabled),
			qrBtn: r(qrBtn),
			lastBottom: lastVisible ? r(lastVisible).bottom : null,
			formBodyOverflowY: fb ? fb.scrollHeight > fb.clientHeight : false,
			overflowX: document.documentElement.scrollWidth > innerWidth,
			text: document.body.innerText.replace(/\\s+/g, ' ').trim()
		};
	})()`;

  let viewport = { width: 390, height: 780 };
  async function capture(fileName, scene, assertState) {
    await evaluate("document.fonts.ready");
    await evaluate(
      "new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
    );
    await sleep(250);
    const m = await evaluate(measureJs);
    assert.equal(m.overflowX, false, `${fileName}: горизонтальная прокрутка`);
    if (assertState) assertState(m);
    const shot = await send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    const buf = Buffer.from(shot.data, "base64");
    writeFileSync(path.join(outDir, fileName), buf);
    manifest.push({
      file: fileName,
      scene,
      width: viewport.width,
      height: viewport.height,
      dpr: 1,
      theme: "light",
      sha256: sha256(buf),
      geometry: m,
    });
    console.log(
      `${fileName}: addrLabel.y=${m.addrLabel?.y} addrInput.y=${m.addrInput?.y} mail.y=${m.mailLabel?.y} code.y=${m.codeBtn?.y} qr.y=${m.qrBtn?.y} lastBottom=${m.lastBottom} scrollY=${m.formBodyOverflowY}`,
    );
    return m;
  }

  const approvedDir = path.join(
    root,
    "docs/testing/serverplate-frames-2026-12-28",
  );
  const approvedMatch = {};

  if (mode === "baseline") {
    await navigate(
      `${webBase}/join?from=servers&mock=ready&server=${encodeURIComponent("https://home.example.org")}`,
    );
    await until(
      () =>
        evaluate(
          `document.querySelector('.server-slot')?.textContent.includes('Открыт для новых')`,
        ),
      "base ready",
    );
    const mr = await capture("base-390-ready.png", "ready");
    approvedMatch["base-390-ready.png"] = {
      approvedSha256: sha256(
        readFileSync(path.join(approvedDir, "join-390-ready.png")),
      ),
      identicalToApproved:
        mr &&
        sha256(readFileSync(path.join(outDir, "base-390-ready.png"))) ===
          sha256(readFileSync(path.join(approvedDir, "join-390-ready.png"))),
    };
    await navigate(
      `${webBase}/join?from=servers&mock=invite&server=${encodeURIComponent("https://invite.example.org")}`,
    );
    await until(
      () =>
        evaluate(
          `document.querySelector('.server-slot')?.textContent.includes('Только по приглашению')`,
        ),
      "base invite",
    );
    await capture("base-390-invite.png", "invite");
    approvedMatch["base-390-invite.png"] = {
      approvedSha256: sha256(
        readFileSync(path.join(approvedDir, "join-390-invite.png")),
      ),
      identicalToApproved:
        sha256(readFileSync(path.join(outDir, "base-390-invite.png"))) ===
        sha256(readFileSync(path.join(approvedDir, "join-390-invite.png"))),
    };
  } else if (mode !== "ep") {
    const sizes = [
      { tag: "390", width: 390, height: 780 },
      { tag: "900", width: 900, height: 700 },
    ];
    const scenes = [
      {
        name: "ready",
        host: "https://home.example.org",
        wait: "Открыт для новых",
      },
      {
        name: "invite",
        host: "https://invite.example.org",
        wait: "Только по приглашению",
      },
      {
        name: "closed",
        host: "https://closed.example.org",
        wait: "Регистрация на этом сервере закрыта",
      },
      {
        name: "unavailable",
        host: "https://offline.example.org",
        wait: "Сервер не отвечает",
      },
    ];
    for (const size of sizes) {
      viewport = { width: size.width, height: size.height };
      await send("Emulation.setDeviceMetricsOverride", {
        width: size.width,
        height: size.height,
        deviceScaleFactor: 1,
        mobile: true,
      });
      await sleep(200);
      // Пустое поле: честный старт /join?from=servers без параметра server для v2
      // (реальный новый старт), для прежних режимов — очистка после предзаполненного.
      if (mode === "v2" || mode === "v3") {
        await navigate(`${webBase}/join?from=servers&mock=ready`);
      } else {
        await navigate(
          `${webBase}/join?from=servers&mock=ready&server=${encodeURIComponent("https://home.example.org")}`,
        );
        await until(
          () => evaluate(`document.querySelector('.server-slot')?.textContent.includes('Открыт для новых')`),
          `${size.tag} empty base`,
        );
        await evaluate(`(() => {
				const input = document.querySelector('input[type="text"]');
				const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
				setter.call(input, '');
				input.dispatchEvent(new Event('input', { bubbles: true }));
				input.dispatchEvent(new Event('change', { bubbles: true }));
				input.blur();
			})()`);
      }
      await until(
        () =>
          evaluate(
            `(() => { const i = document.querySelector('input[type="text"]'); return i && i.value === '' && document.querySelector('.server-slot')?.getAttribute('aria-busy') !== 'true' && !document.querySelector('.server-slot')?.textContent.includes('Открыт для новых'); })()`,
          ),
        `${size.tag} empty state`,
      );
      await sleep(300);
      await capture(`p88-${mode}-${size.tag}-empty.png`, "empty", (m) => {
        assert.equal(
          m.codeDisabled,
          true,
          "empty: кнопка «Получить код» должна быть пассивна",
        );
      });

      for (const s of scenes) {
        await navigate(
          `${webBase}/join?from=servers&mock=${s.name}&server=${encodeURIComponent(s.host)}`,
        );
        await until(
          () =>
            evaluate(
              `location.pathname === '/join' && document.body.innerText.includes(${JSON.stringify(s.wait)})`,
            ),
          `proposal ${size.tag} ${s.name}`,
        );
        await capture(`p88-${mode}-${size.tag}-${s.name}.png`, s.name, (m) => {
          assert.equal(
            m.codeDisabled,
            s.name === "unavailable",
            `${s.name}: неверное состояние кнопки «Получить код»`,
          );
        });
      }

      // Проверка сервера: плашка занята, кнопка пассивна, поле не сдвинуто.
      await navigate(
        `${webBase}/join?from=servers&mock=checking&server=${encodeURIComponent("https://checking.example.org")}`,
      );
      await until(
        () =>
          evaluate(
            `document.querySelector('.server-slot')?.getAttribute('aria-busy') === 'true'`,
          ),
        `proposal ${size.tag} checking`,
      );
      await capture(`p88-${mode}-${size.tag}-checking.png`, "checking", (m) => {
        assert.equal(
          m.codeDisabled,
          true,
          "checking: кнопка «Получить код» должна быть пассивна",
        );
      });

      // Иностранная ссылка-приглашение, вставленная в объединённое поле — настоящее событие paste.
      await navigate(
        `${webBase}/join?from=servers&mock=ready&server=${encodeURIComponent("https://home.example.org")}`,
      );
      await until(
        () =>
          evaluate(
            `document.querySelector('.server-slot')?.textContent.includes('Открыт для новых')`,
          ),
        "foreign base ready",
      );
      await evaluate(`(() => {
				const input = document.querySelector('input[type="text"]');
				const dt = new DataTransfer();
				dt.setData('text/plain', 'https://other.example.org/invite/abc12345');
				const ev = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
				input.dispatchEvent(ev);
				return ev.defaultPrevented;
			})()`);
      await until(
        () =>
          evaluate(
            `document.body.innerText.includes('Ссылка ведёт на другой сервер')`,
          ),
        "foreign link hint",
      );
      await capture(`p88-${mode}-${size.tag}-foreign-link.png`, "foreign-link");
    }
  }

  if (mode === "ep") {
    const sizes = [
      { tag: "390", width: 390, height: 780, labelY: 264 },
      { tag: "900", width: 900, height: 700, labelY: 233.4 },
    ];
    const titles = {
      a: "Адрес сервера",
      b: "Сервер пока не указан",
      c: "Сервер для входа",
    };
    for (const v of ["a", "b", "c"]) {
      for (const size of sizes) {
        viewport = { width: size.width, height: size.height };
        await send("Emulation.setDeviceMetricsOverride", {
          width: size.width,
          height: size.height,
          deviceScaleFactor: 1,
          mobile: true,
        });
        await sleep(200);
        // Пустой старт с плашкой пустого адреса: честное открытие без server.
        await navigate(
          `${webBase}/join?from=servers&mock=ready&ep=${v}`,
        );
        await until(
          () =>
            evaluate(
              `(() => { const slot = document.querySelector('.server-slot'); return slot && slot.textContent.includes(${JSON.stringify(titles[v])}) && document.querySelector('input[type="text"]')?.value === ''; })()`,
            ),
          `ep-${v} ${size.tag} empty`,
        );
        await capture(`p88-ep-${v}-${size.tag}-empty.png`, `ep-${v}-empty`, (m) => {
          assert.equal(m.codeDisabled, true, `ep-${v} empty: кнопка кода пассивна`);
          assert.equal(m.addrLabel.y, size.labelY, `ep-${v} empty: label.y совпадает с v3`);
          assert.equal(m.overflowX, false);
          assert.equal(m.formBodyOverflowY, false);
        });

        // Ответ сервера: та же позиция плашки и полей (0 px сдвига).
        await navigate(
          `${webBase}/join?from=servers&mock=ready&ep=${v}&server=${encodeURIComponent("https://home.example.org")}`,
        );
        await until(
          () =>
            evaluate(
              `document.querySelector('.server-slot')?.textContent.includes('Открыт для новых')`,
            ),
          `ep-${v} ${size.tag} ready`,
        );
        await capture(`p88-ep-${v}-${size.tag}-ready.png`, `ep-${v}-ready`, (m) => {
          assert.equal(m.codeDisabled, false, `ep-${v} ready: кнопка кода активна`);
          assert.equal(m.addrLabel.y, size.labelY, `ep-${v} ready: label.y без сдвига`);
        });
      }
    }
  }

  assert.equal(
    runtimeErrors.length,
    0,
    `Runtime errors: ${JSON.stringify(runtimeErrors)}`,
  );
  const sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
  }).trim();
  const routeSha256 = sha256(
    readFileSync(path.join(root, "web/src/routes/join/+page.svelte")),
  );
  writeFileSync(
    path.join(
      outDir,
      mode === "baseline" ? "baseline-geometry.json" : `geometry-${mode}.json`,
    ),
    JSON.stringify(
      mode === "baseline"
        ? {
            mode,
            sourceCommit,
            routeSha256,
            webBase,
            manifest,
            approvedMatch,
            runtimeErrors,
          }
        : {
            mode,
            sourceCommit,
            capturedRouteSha256: routeSha256,
            webBase,
            manifest,
            approvedMatch,
            runtimeErrors,
          },
      null,
      2,
    ) + "\n",
  );
  console.log("OK — кадры сняты, ошибок рантайма нет");
} catch (err) {
  console.error("FAILED:", err);
  console.error(viteLog.slice(-4000));
  process.exitCode = 1;
} finally {
  try {
    socket?.close();
  } catch {}
  try {
    edge?.kill("SIGKILL");
  } catch {}
  vite.kill("SIGKILL");
  await sleep(500);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {}
}
