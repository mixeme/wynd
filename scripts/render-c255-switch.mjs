// C255: настоящий рендер смены круга на широком интерфейсе (кроссфейд только .split-main).
// Маршрут /circles/c1 → /circles/c2, «Настройки A → круг B», холодный круг без кэша.
// Сеть подменяется только перехватом window.fetch в странице. Vite — программно в этом процессе.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const outDir = path.join(root, "docs/testing/c255-circle-switch-2026-12-28");
const portNum = Number(process.env.WYND_PORT || 5208);
const base = process.env.WYND_BASE ?? `http://127.0.0.1:${portNum}`;
const profile = path.join(tmpdir(), `wynd-c255-edge-${process.pid}`);
mkdirSync(outDir, { recursive: true });
for (const f of readdirSync(outDir))
  if (f.endsWith(".png")) rmSync(path.join(outDir, f), { force: true });
mkdirSync(profile, { recursive: true });

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, label, attempts = 200, interval = 100) {
  for (let i = 0; i < attempts; i++) {
    try {
      if (await check()) return;
    } catch {
      /* ещё не готово */
    }
    await sleep(interval);
  }
  throw new Error(`Timeout: ${label}`);
}

const viteEntry = pathToFileURL(
  path.join(root, "web/node_modules/vite/dist/node/index.js"),
).href;
const { createServer } = await import(viteEntry);
const viteServer = await createServer({
  root: path.join(root, "web"),
  logLevel: "error",
  server: { host: "127.0.0.1", port: portNum, strictPort: true },
});
await viteServer.listen();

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

let socket;
let debugCapture;
const runtimeErrors = [];
const frames = [];
const scenarios = {};
const traces = {};

try {
  await until(() => fetch(`${base}/`).then((r) => r.ok), `vite dev ${portNum}`);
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
  await new Promise((res, rej) => {
    socket.addEventListener("open", res, { once: true });
    socket.addEventListener("error", rej, { once: true });
  });
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener("message", ({ data }) => {
    const msg = JSON.parse(data);
    if (
      msg.method === "Runtime.consoleAPICalled" &&
      msg.params.type === "error"
    ) {
      runtimeErrors.push(
        msg.params.args.map((a) => a.value ?? a.description).join(" "),
      );
    }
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
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 60000);
      pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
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
    const r = await send("Page.navigate", { url: target });
    assert(!r.errorText, r.errorText);
    await until(async () => {
      const tree = await send("Page.getFrameTree");
      if (tree.frameTree.frame.url !== target) return false;
      return evaluate(
        `location.href === ${JSON.stringify(target)} && document.readyState === 'complete'`,
      );
    }, target);
  }
  async function setSize(width, height = 900) {
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(300);
  }
  async function clickAt(x, y, button = "left") {
    await send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button,
      buttons: button === "right" ? 2 : 1,
      clickCount: 1,
    });
    await send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button,
      buttons: 0,
      clickCount: 1,
    });
  }
  async function rowPos(matchText) {
    const pos = await evaluate(`(() => {
			const r = [...document.querySelectorAll('.split-side .r')].find((el) => el.textContent.includes(${JSON.stringify(matchText)}));
			if (!r) return null;
			const b = r.getBoundingClientRect();
			return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
		})()`);
    assert.ok(pos, `Строка не найдена: ${matchText}`);
    return pos;
  }

  await send("Page.enable");
  await send("Runtime.enable");
  await send("DOM.enable");
  await send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: "light" },
      { name: "prefers-reduced-motion", value: "no-preference" },
    ],
  });
  await setSize(1440, 900);

  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `
		window.__rejects = [];
		window.addEventListener('unhandledrejection', (e) => window.__rejects.push(String(e.reason?.stack || e.reason)));
		window.__feedDelayMs = 0;
		window.__serverBump = false;
		window.__feedResponses = {};
		window.__vtTotal = 0;
		window.__vtRecords = [];
		if (typeof document.startViewTransition === 'function') {
			const origVt = document.startViewTransition.bind(document);
			document.startViewTransition = (cb) => {
				window.__vtTotal += 1;
				const clsAtStart = document.documentElement.className;
				const rec = { tStart: performance.now(), clsAtStart, tReady: null, tDone: null, panelSamples: [] };
				window.__vtRecords.push(rec);
				const vt = origVt(cb);
				vt.ready.then(() => {
					rec.tReady = performance.now();
					const tick = () => {
						const dt = performance.now() - rec.tReady;
						if (dt > 700) return;
						rec.panelSamples.push([
							Math.round(dt),
							getComputedStyle(document.documentElement, '::view-transition-old(circle-panel)').opacity,
							getComputedStyle(document.documentElement, '::view-transition-new(circle-panel)').opacity
						]);
						requestAnimationFrame(tick);
					};
					requestAnimationFrame(tick);
				}).catch(() => {});
				vt.finished.then(() => { rec.tDone = performance.now(); }, () => { rec.tDone = performance.now(); });
				return vt;
			};
		}
		(() => {
			const circles = [
				{ id: 'c1', name: 'Большой семейный круг', color: 'olive', status: 'active', unread: 3, last_read_seq: 41, last_summary: 'Аня: фотографии с зимней прогулки уже в альбоме', last_at: '2026-12-28T09:20:00Z' },
				{ id: 'c2', name: 'Дача и соседи', color: 'teal', status: 'active', unread: 0, last_read_seq: 12, last_summary: 'Петя: ключ от калитки у Вити', last_at: '2026-12-27T18:10:00Z' },
				{ id: 'c3', name: 'Походы выходного дня', color: 'indigo', status: 'active', unread: 1, last_read_seq: 8, last_summary: 'Вика: маршрут на субботу готов', last_at: '2026-12-28T07:05:00Z' },
				{ id: 'c4', name: 'Старые друзья', color: 'terracotta', status: 'active', unread: 0, last_read_seq: 50, last_summary: 'Игорь: встретимся в феврале', last_at: '2026-12-24T20:15:00Z' }
			];
			const groups = [{ name: 'Семья', circle_ids: ['c1', 'c2'] }];
			const postsFor = (cid) => {
				const map = {
					c1: [
						{ id: 'c1-p1', body: 'Аня: фотографии с зимней прогулки уже в альбоме. Лес за рекой стоял весь в инее, снег скрипел под ногами.', author_name: 'Аня', seq: 41 },
						{ id: 'c1-p2', body: 'Михаил: тётя Оля обещала прислать рецепт блинов — пусть никто не теряет, я сохранил в закладках.', author_name: 'Михаил', seq: 40 },
						{ id: 'c1-p3', body: 'Аня: в субботу в двенадцать обед у бабушки, стол накрываем заранее.', author_name: 'Аня', seq: 39 }
					],
					c2: [
						{ id: 'c2-p1', body: 'Петя: ключ от калитки у Вити, заезжайте за ним после шести. Лопату для снега поставил у забора.', author_name: 'Петя', seq: 12 },
						{ id: 'c2-p2', body: 'Света: соседи с участка номер четыре зовут в субботу чистить дорогу к реке.', author_name: 'Света', seq: 11 },
						{ id: 'c2-p3', body: 'Петя: у теплицы тент сдуло ветром, надо подтянуть верёвки до снегопада.', author_name: 'Петя', seq: 10 }
					],
					c3: [
						{ id: 'c3-p1', body: 'Вика: маршрут на субботу готов, старт у южного входа парка в девять утра. Возьмите термосы.', author_name: 'Вика', seq: 8 },
						{ id: 'c3-p2', body: 'Костя: погода обещает минус пять без ветра, можно идти налегке.', author_name: 'Костя', seq: 7 }
					]
				};
				return (map[cid] || map.c1).map((p, i) => ({
					id: p.id, body: p.body, entry_date: '2026-12-28', author_name: p.author_name,
					identity_id: i % 2 === 0 ? 'i1' : 'i2', created_at: '2026-12-28T0' + (8 - i) + ':10:00Z',
					event_seq: p.seq, comments: [], reactions: [], media: []
				}));
			};
			const json = (body, status = 200) => new Response(JSON.stringify(body), {
				status, headers: { 'Content-Type': 'application/json' }
			});
			const real = window.fetch.bind(window);
			window.fetch = async (input, init = {}) => {
				const url = typeof input === 'string' ? input : input.url;
				const u = new URL(url, location.href);
				if (!u.pathname.startsWith('/api/v1/')) return real(input, init);
				const p = u.pathname.slice('/api/v1'.length);
				if (u.pathname.includes('/sync') || p === '/sync') {
					return new Response(new ReadableStream({ start() {} }), { headers: { 'Content-Type': 'text/event-stream' } });
				}
				if (p === '/instance') return json({ name: 'Дом Ани', version: '0.77.3', registration_mode: 'open', loopback: false, bootstrapped: true, code_delivery: 'mail', source_url: 'https://github.com/mixeme/wynd' });
				if (p === '/pay/status') {
					return json({ required: false, expires_at: '2027-01-15T12:00:00Z', expired: false, pending: false, banner: null, dismissed: false, reminder: false });
				}
				if (p === '/circles') return json({ circles, groups });
				if (p === '/pending-circle-joins') return json({ circle_ids: [] });
				const seg = p.split('/');
				if (seg[1] === 'circles' && seg.length === 4 && seg[3] === 'members') {
					return json({ members: [
						{ identity_id: 'i1', account_id: 'a1', name: 'Аня', status: 'active' },
						{ identity_id: 'i2', account_id: 'a2', name: 'Михаил', status: 'active' }
					] });
				}
				if (seg[1] === 'circles' && seg.length === 4 && seg[3] === 'feed') {
					const cid = seg[2];
					const delay = window.__feedDelayMs || 0;
					if (delay > 0) await new Promise((r) => setTimeout(r, delay));
					window.__feedResponses[cid] = (window.__feedResponses[cid] || 0) + 1;
					const bump = window.__serverBump ? [{
						id: cid + '-srv', body: 'Свежее сообщение из сети: ответ сервера дошёл уже после открытия круга.',
						entry_date: '2026-12-28', author_name: 'Михаил', identity_id: 'i2', created_at: '2026-12-28T10:05:00Z',
						event_seq: 98, comments: [], reactions: [], media: []
					}] : [];
					return json({ circle_id: cid, posts: [...bump, ...postsFor(cid)], events: [] });
				}
				if (seg[1] === 'circles' && seg.length === 4 && seg[3] === 'quota') {
					return json({ used_bytes: 104857600, quota_bytes: 5368709120, post_count: 42 });
				}
				if (seg[1] === 'circles' && seg.length === 4 && seg[3] === 'invites') {
					return json({ invites: [] });
				}
				if (seg[1] === 'circles' && seg.length === 3 && seg[2]) {
					const c = circles.find((x) => x.id === seg[2]) || circles[0];
					return json({ id: c.id, name: c.name, color: c.color, status: 'active', edit_window_sec: null, is_owner: true, can_settings: true, invite_who: 'all', identity_id: 'i1', identity_name: 'Аня', has_others: true, responses_unread: 0 });
				}
				if ((init.method || 'GET').toUpperCase() !== 'GET') return json({ status: 'ok', read_seq: 41 });
				return json({ circles: [], posts: [], hits: [], items: [], status: 'ok' });
			};
		})();
		`,
  });

  await navigate(`${base}/circles`);
  await until(
    async () =>
      evaluate(
        `indexedDB.databases().then((dbs) => dbs.some((d) => d.name === 'wynd' && (d.version || 0) >= 2))`,
      ),
    "app IndexedDB",
  );
  const seeded = await evaluate(`(async () => {
		const db = await new Promise((res, rej) => {
			const req = indexedDB.open('wynd');
			req.onsuccess = () => res(req.result);
			req.onerror = () => rej(req.error);
		});
		await new Promise((res, rej) => {
			const tx = db.transaction('sessions', 'readwrite');
			tx.objectStore('sessions').put({
				origin: '', name: 'Дом Ани', email: 'anya@example.org',
				token: 'token-seed', account_id: 'a1', signed_in_at: '2026-12-01T10:00:00Z'
			});
			tx.oncomplete = res; tx.onerror = () => rej(tx.error);
		});
		db.close();
		return 'ok';
	})()`);
  assert.equal(seeded, "ok");

  const probeExpr = (clockVar = "window.__tClick") => `(() => {
		const main = document.querySelector('.split-main');
		const side = document.querySelector('.split-side');
		const loadingEls = [...new Set(document.querySelectorAll('.loading'))];
		return {
			dt: ${clockVar} ? Math.round((performance.now() - ${clockVar}) * 10) / 10 : null,
			path: location.pathname,
			panelTransition: document.documentElement.classList.contains('circle-panel-transition'),
			screenTransition: document.documentElement.classList.contains('screen-transition'),
			header: document.querySelector('.split-main .cbar .top .t')?.textContent.trim() ?? null,
			posts: document.querySelectorAll('.split-main .post').length,
			firstPost: (document.querySelector('.split-main .post')?.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 60),
			loadingDom: main ? main.querySelectorAll('.loading').length : 0,
			loadingVisible: loadingEls.filter((el) => Number(getComputedStyle(el).opacity) > 0.05).length,
			sideX: side ? Math.round(side.getBoundingClientRect().x * 10) / 10 : null,
			mainX: main ? Math.round(main.getBoundingClientRect().x * 10) / 10 : null,
			sideWidth: side ? Math.round(side.getBoundingClientRect().width) : null,
			oldPanelOpacity: document.documentElement.classList.contains('circle-panel-transition') ? getComputedStyle(document.documentElement, '::view-transition-old(circle-panel)').opacity : null,
			newPanelOpacity: document.documentElement.classList.contains('circle-panel-transition') ? getComputedStyle(document.documentElement, '::view-transition-new(circle-panel)').opacity : null,
			feedResp: { ...(window.__feedResponses || {}) }
		};
	})()`;

  async function probe() {
    return evaluate(probeExpr());
  }
  async function waitCircle(namePart, postTextPart, label) {
    await until(
      async () => {
        const m = await evaluate(`(() => {
				const h = document.querySelector('.split-main .cbar .top .t')?.textContent || '';
				const txt = document.querySelector('.split-main')?.innerText || '';
				const hasLoading = Boolean(document.querySelector('.split-main .loading'));
				return { ok: h.includes(${JSON.stringify(namePart)}) && txt.includes(${JSON.stringify(postTextPart)}) && !hasLoading };
			})()`);
        return m.ok;
      },
      label,
      150,
      100,
    );
    await evaluate("document.fonts.ready");
    await sleep(350);
  }

  async function armRowClickClock(matchText, mode = "click") {
    await evaluate(`(() => {
			const r = [...document.querySelectorAll('.split-side .r')].find((el) => el.textContent.includes(${JSON.stringify(matchText)}));
			if (${mode === "popstate"}) {
				window.addEventListener('popstate', () => { window.__tClick = performance.now(); }, { capture: true, once: true });
			} else if (r) {
				r.addEventListener('click', () => { window.__tClick = performance.now(); }, { capture: true, once: true });
			}
		})()`);
  }

  async function startTrace() {
    await evaluate(`(() => {
			clearInterval(window.__traceTimer);
			window.__traceVtBase = window.__vtTotal;
			window.__traceSamples = [];
			const snap = () => {
				const main = document.querySelector('.split-main');
				const side = document.querySelector('.split-side');
				window.__traceSamples.push({
					dt: window.__tClick ? Math.round((performance.now() - window.__tClick) * 10) / 10 : null,
					path: location.pathname,
					panelTransition: document.documentElement.classList.contains('circle-panel-transition'),
					screenTransition: document.documentElement.classList.contains('screen-transition'),
					header: document.querySelector('.split-main .cbar .top .t')?.textContent.trim() ?? null,
					posts: main ? main.querySelectorAll('.post').length : 0,
					loadingDom: main ? main.querySelectorAll('.loading').length : 0,
					loadingVisible: [...new Set(document.querySelectorAll('.loading'))].filter((el) => Number(getComputedStyle(el).opacity) > 0.05).length,
					sideX: side ? Math.round(side.getBoundingClientRect().x) : null,
					mainX: main ? Math.round(main.getBoundingClientRect().x) : null
				});
			};
			window.__traceTimer = setInterval(snap, 8);
		})()`);
  }

  async function stopTrace() {
    return evaluate(
      `(() => { clearInterval(window.__traceTimer); window.__traceTimer = null; return { samples: window.__traceSamples || [], vtCount: (window.__vtTotal - (window.__traceVtBase || 0)) }; })()`,
    );
  }

  async function shot(name, label, targetMs = null) {
    if (targetMs !== null) {
      await evaluate(`new Promise((resolve) => {
				const tick = () => (performance.now() - window.__tClick >= ${targetMs} ? resolve(true) : setTimeout(tick, 3));
				tick();
			})`);
    }
    const pre = await probe();
    const s = await send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    const post = await probe();
    const buf = Buffer.from(s.data, "base64");
    writeFileSync(path.join(outDir, name), buf);
    const entry = {
      file: name,
      label,
      sha256: sha256(buf),
      viewport: await evaluate("({ w: innerWidth, h: innerHeight })"),
      dtStartMs: pre.dt,
      dtEndMs: post.dt,
      pre,
      post,
    };
    frames.push(entry);
    console.log(
      `${name}: dt=${pre.dt}..${post.dt}ms header="${pre.header}" posts=${pre.posts} loadingDom=${pre.loadingDom} oldOp=${pre.oldPanelOpacity} newOp=${pre.newPanelOpacity} panel=${pre.panelTransition} screen=${pre.screenTransition}`,
    );
    return entry;
  }

  // Один снимок ровно на стадии кроссфейда: ждём vt.ready (новый кадр уже подготовлен
  // и начал растворяться), выдерживаем afterReadyMs и сразу берём кадр без лишних запросов.
  async function shotAtReadyPlus(name, label, afterReadyMs, scrubMs = null) {
    await until(
      () =>
        evaluate(
          `Boolean(window.__vtRecords.length && window.__vtRecords[window.__vtRecords.length - 1].tReady !== null)`,
        ),
      `vt.ready для ${name}`,
      200,
      4,
    );
    const t = await evaluate(`(() => {
				const rec = window.__vtRecords[window.__vtRecords.length - 1];
				return { now: performance.now(), tReady: rec.tReady, tStart: rec.tStart, tClick: window.__tClick || 0 };
			})()`);
    const offsetEpoch = Date.now() - t.now;
    const targetEpoch = offsetEpoch + t.tReady + afterReadyMs;
    const waitMs = targetEpoch - Date.now();
    if (waitMs > 0) await sleep(waitMs);
    const setup = await evaluate(`(() => {
			let all = [];
			try { all = [...document.getAnimations({ subtree: true }), ...document.documentElement.getAnimations({ subtree: true })]; } catch (e) {}
			const seen = new Set();
			const vtAnims = all.filter((a) => {
				if (seen.has(a)) return false;
				seen.add(a);
				const nm = String(a.animationName || '');
				let pe = '';
				try { pe = String(a.pseudoElement || ''); } catch {}
				return nm.startsWith('circle-panel') || pe.includes('view-transition');
			});
			window.__scrubbedVtAnims = vtAnims;
			if (${scrubMs !== null} && vtAnims.length) {
				for (const a of vtAnims) { try { a.pause(); a.currentTime = ${scrubMs ?? 0}; } catch {} }
			}
			return { count: vtAnims.length, names: vtAnims.map((a) => String(a.animationName || '') || 'pseudo') };
		})()`);
    if (scrubMs !== null && setup.count) await sleep(80);
    const s = await send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    const after = await evaluate(`(() => {
			const out = { now: performance.now(), panel: document.documentElement.classList.contains('circle-panel-transition') };
			for (const a of (window.__scrubbedVtAnims || [])) { try { a.play(); } catch {} }
			window.__scrubbedVtAnims = [];
			return out;
		})()`);
    const buf = Buffer.from(s.data, "base64");
    writeFileSync(path.join(outDir, name), buf);
    const entry = {
      file: name,
      label,
      sha256: sha256(buf),
      viewport: await evaluate("({ w: innerWidth, h: innerHeight })"),
      afterReadyRequestedMs: afterReadyMs,
      scrubMs,
      matchedVtAnimations: setup.count,
      matchedVtAnimationNames: setup.names,
      captureReturnedMs: Math.round(after.now - t.now),
      afterReadyReturnedMs: Math.round(after.now - t.tReady),
      panelStillActiveAfterCapture: after.panel,
      tReadyAfterClickMs: t.tClick ? Math.round(t.tReady - t.tClick) : null,
    };
    frames.push(entry);
    console.log(
      `${name}: ready+${afterReadyMs}ms (returned at ready+${entry.afterReadyReturnedMs}ms, panel=${after.panel})`,
    );
    return entry;
  }

  function summarizeTrace(samples, afterPath, expectHeader, label) {
    const after = samples.filter((s) => s.path === afterPath);
    const idleAfter = after.filter((x) => !x.panelTransition);
    const s = {
      label,
      samplesCount: samples.length,
      samplesAfterCommit: after.length,
      samplesWithPanelClass: samples.filter((x) => x.panelTransition).length,
      samplesWithScreenClass: samples.filter((x) => x.screenTransition).length,
      afterCommitLoadingVisibleMax: Math.max(
        0,
        ...after.map((x) => x.loadingVisible),
      ),
      afterTransitionIdleLoadingDomMax: Math.max(
        0,
        ...idleAfter.map((x) => x.loadingDom),
      ),
      afterCommitWrongHeader: after.filter((x) => x.header !== expectHeader)
        .length,
      afterVtDoneWrongHeader: (() => {
        const maxPanelDt = Math.max(
          0,
          ...samples.filter((x) => x.panelTransition).map((x) => x.dt),
        );
        return after.filter(
          (x) => x.dt > maxPanelDt && x.header !== expectHeader,
        ).length;
      })(),
      afterVtDoneLoadingDomMax: (() => {
        const maxPanelDt = Math.max(
          0,
          ...samples.filter((x) => x.panelTransition).map((x) => x.dt),
        );
        return Math.max(
          0,
          ...after.filter((x) => x.dt > maxPanelDt).map((x) => x.loadingDom),
        );
      })(),
      wrongHeaderSamples: after
        .filter((x) => x.header !== expectHeader)
        .slice(0, 5)
        .map((x) => ({
          dt: x.dt,
          header: x.header,
          posts: x.posts,
          panel: x.panelTransition,
        })),
      sideXRange: [
        Math.min(...samples.map((x) => x.sideX)),
        Math.max(...samples.map((x) => x.sideX)),
      ],
      mainXRange: [
        Math.min(...samples.map((x) => x.mainX)),
        Math.max(...samples.map((x) => x.mainX)),
      ],
    };
    scenarios[label] = s;
    return s;
  }

  debugCapture = async () => {
    const info = await evaluate(
      `({ href: location.href, text: document.body.innerText.slice(0, 600) })`,
    );
    console.error(
      "DEBUG PAGE:",
      JSON.stringify(info),
      "RUNTIME ERRORS:",
      JSON.stringify(runtimeErrors),
    );
    const dbg = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(
      path.join(outDir, "debug-failure.png"),
      Buffer.from(dbg.data, "base64"),
    );
  };

  // ── Подготовка: открыть A, прогреть B и вернуться в A (у обоих кругов снимки в IndexedDB) ──
  await navigate(`${base}/circles/c1`);
  await waitCircle(
    "Большой семейный круг",
    "Аня: фотографии с зимней прогулки",
    "первичная загрузка A",
  );
  await until(
    () => evaluate(`(window.__feedResponses.c1 || 0) >= 1`),
    "ответ ленты A",
  );

  let pB = await rowPos("Дача и соседи");
  await clickAt(pB.x, pB.y);
  await waitCircle("Дача и соседи", "Петя: ключ от калитки", "прогрев B");
  await until(
    () => evaluate(`(window.__feedResponses.c2 || 0) >= 1`),
    "ответ ленты B",
  );

  let pA = await rowPos("Большой семейный круг");
  await clickAt(pA.x, pA.y);
  await waitCircle(
    "Большой семейный круг",
    "Аня: фотографии с зимней прогулки",
    "возврат в A",
  );
  await until(
    () => evaluate(`(window.__feedResponses.c1 || 0) >= 2`),
    "второй ответ ленты A",
  );

  // ── Сценарий 1: круг A → круг B при медленной сети ленты (1400 мс) и тёплом снимке ──
  await evaluate(`window.__feedDelayMs = 1400; window.__serverBump = true;`);
  const respBBefore1 = (await probe()).feedResp.c2 || 0;
  await shot(
    "1-a-before.png",
    "Круг A («Большой семейный круг») до переключения, окно 1440×900",
  );
  await evaluate(`window.__vtRecords = [];`);
  await armRowClickClock("Дача и соседи");
  await startTrace();
  pB = await rowPos("Дача и соседи");
  await clickAt(pB.x, pB.y);
  await shotAtReadyPlus(
    "2-a-to-b-crossfade-early.png",
    "A → B: начало кроссфейда правой колонки (кривая CSS на 12 мс, прогон 1)",
    0,
    12,
  );
  await until(
    () =>
      evaluate(
        `!document.documentElement.classList.contains('circle-panel-transition')`,
      ),
    "окончание кроссфейда A→B",
    120,
    20,
  );
  const f4 = await shot(
    "4-a-to-b-after-crossfade.png",
    "A → B: кроссфейд завершён — шапка и лента B из снимка, сеть ещё молчит",
  );
  await evaluate(
    `new Promise((r) => setTimeout(r, Math.max(0, 950 - (performance.now() - window.__tClick))))`,
  );
  const f5 = await shot(
    "5-a-to-b-network-pending.png",
    "A → B: сеть ленты всё ещё задержана — кадр B стоит без мигания (совпадает с кадром 4)",
  );
  await until(
    () => evaluate(`(window.__feedResponses.c2 || 0) > ${respBBefore1}`),
    "сетевой ответ ленты B",
    80,
    50,
  );
  await until(
    () =>
      evaluate(
        `(document.querySelector('.split-main')?.innerText || '').includes('Свежее сообщение из сети')`,
      ),
    "свежая запись из сети в ленте B",
    80,
    50,
  );
  await shot(
    "6-a-to-b-network-done.png",
    "A → B: после ответа сети ленты — свежая запись поверх снимка",
  );
  const trPass1 = await stopTrace();
  traces["a-to-b-pass1"] = trPass1.samples;
  const s1 = summarizeTrace(
    traces["a-to-b-pass1"],
    "/circles/c2",
    "Дача и соседи",
    "A → B (тёплый снимок, сеть 1400 мс)",
  );
  s1.vtCount = trPass1.vtCount;
  s1.framesEqual4And5 = f4.sha256 === f5.sha256;
  s1.viewTransition = await evaluate(`(() => {
		const r = window.__vtRecords[0];
		return r ? { clsAtStart: r.clsAtStart, tReadyAfterClickMs: r.tReady ? Math.round(r.tReady - window.__tClick) : null, durationMs: r.tDone ? Math.round(r.tDone - r.tStart) : null, opacityCurve: r.panelSamples.slice(0, 26) } : null;
	})()`);

  // ── Сценарий 1б: повтор A → B для кадра середины кроссфейда (ready+75 мс) ──
  pA = await rowPos("Большой семейный круг");
  await clickAt(pA.x, pA.y);
  await waitCircle(
    "Большой семейный круг",
    "Аня: фотографии с зимней прогулки",
    "возврат B → A перед вторым прогоном",
  );
  await until(
    () =>
      evaluate(
        `!document.documentElement.classList.contains('circle-panel-transition')`,
      ),
    "VT B→A завершён",
    120,
    20,
  );
  await sleep(250);
  await evaluate(`window.__vtRecords = [];`);
  await armRowClickClock("Дача и соседи");
  await startTrace();
  pB = await rowPos("Дача и соседи");
  await clickAt(pB.x, pB.y);
  await shotAtReadyPlus(
    "3-a-to-b-crossfade-mid.png",
    "A → B: середина кроссфейда правой панели (кривая CSS на 75 мс, прогон 2)",
    0,
    75,
  );
  await until(
    () =>
      evaluate(
        `!document.documentElement.classList.contains('circle-panel-transition')`,
      ),
    "окончание второго кроссфейда A→B",
    120,
    20,
  );
  const trPass2 = (await stopTrace()).samples;
  traces["a-to-b-pass2"] = trPass2;
  const s1b = summarizeTrace(
    trPass2,
    "/circles/c2",
    "Дача и соседи",
    "A → B (второй прогон, кадр середины кроссфейда)",
  );
  s1b.viewTransition = await evaluate(`(() => {
		const r = window.__vtRecords[0];
		return r ? { clsAtStart: r.clsAtStart, tReadyAfterClickMs: r.tReady ? Math.round(r.tReady - window.__tClick) : null, opacityCurve: r.panelSamples.slice(0, 26) } : null;
	})()`);

  // ── Сценарий 2: «Настройки A → круг B» (через «Назад» к предыдущему кругу B) ──
  await evaluate(`(() => {
		const a = document.createElement('a');
		a.href = '/circles/c1/settings';
		document.body.appendChild(a);
		a.click();
		a.remove();
	})()`);
  await until(
    () =>
      evaluate(
        `location.pathname === '/circles/c1/settings' && (document.querySelector('.split-main')?.innerText || '').includes('Настройки круга') && !document.querySelector('.split-main .loading')`,
      ),
    "экран настроек A",
    120,
    100,
  );
  await until(
    () =>
      evaluate(
        `!document.documentElement.classList.contains('circle-panel-transition')`,
      ),
    "VT в настройки A завершён",
    120,
    20,
  );
  await sleep(500);
  await evaluate(`window.__feedDelayMs = 1200;`);
  await shot(
    "7-settings-a-before.png",
    "Настройки круга A до нажатия «Назад» к кругу B (окно 1440×900)",
  );
  await evaluate(`window.__vtRecords = [];`);
  await armRowClickClock("", "popstate");
  await startTrace();
  await evaluate(`history.back()`);
  await shotAtReadyPlus(
    "8-settings-a-to-b-crossfade.png",
    "Настройки A → круг B (popstate): середина кроссфейда правой панели (кривая CSS на 75 мс)",
    0,
    75,
  );
  await until(
    () =>
      evaluate(
        `!document.documentElement.classList.contains('circle-panel-transition')`,
      ),
    "окончание кроссфейда настройки→B",
    120,
    20,
  );
  await shot(
    "9-settings-a-to-b-after.png",
    "Настройки A → круг B: кроссфейд завершён — слева улочка, справа лента B, сеть ещё молчит",
  );
  const trSet = await stopTrace();
  traces["settings-a-to-b"] = trSet.samples;
  const s2 = summarizeTrace(
    traces["settings-a-to-b"],
    "/circles/c2",
    "Дача и соседи",
    "Настройки A → круг B (popstate)",
  );
  s2.viewTransition = await evaluate(`(() => {
		const r = window.__vtRecords[0];
		return r ? { clsAtStart: r.clsAtStart, tReadyAfterClickMs: r.tReady ? Math.round(r.tReady - window.__tClick) : null, opacityCurve: r.panelSamples.slice(0, 26) } : null;
	})()`);

  // ── Сценарий 3: холодный круг C без снимка в кэше при сети ленты 2000 мс ──
  pA = await rowPos("Большой семейный круг");
  await clickAt(pA.x, pA.y);
  await waitCircle(
    "Большой семейный круг",
    "Аня: фотографии с зимней прогулки",
    "возврат в A перед холодным кругом",
  );
  await until(
    () =>
      evaluate(
        `!document.documentElement.classList.contains('circle-panel-transition')`,
      ),
    "VT завершён перед холодным кругом",
  );
  await evaluate(`window.__feedDelayMs = 2000;`);
  const respCBefore = (await probe()).feedResp.c3 || 0;
  await evaluate(`window.__vtRecords = [];`);
  await armRowClickClock("Походы выходного дня");
  await startTrace();
  const pC = await rowPos("Походы выходного дня");
  await clickAt(pC.x, pC.y);
  await shotAtReadyPlus(
    "10-cold-c3-crossfade.png",
    "Холодный круг C без снимка: кадр кроссфейда в шапку C (кривая CSS на 60 мс)",
    0,
    60,
  );
  await evaluate(
    `new Promise((r) => setTimeout(r, Math.max(0, 1200 - (performance.now() - window.__tClick))))`,
  );
  await shot(
    "11-cold-c3-network-pending.png",
    "Холодный круг C: ~1200 мс — шапка и поле ввода C на месте, внутри панели знак ожидания сети",
  );
  await until(
    () => evaluate(`(window.__feedResponses.c3 || 0) > ${respCBefore}`),
    "сетевой ответ холодного круга C",
    100,
    100,
  );
  await until(
    () =>
      evaluate(
        `(document.querySelectorAll('.split-main .post').length) >= 2 && !document.querySelector('.split-main .loading')`,
      ),
    "лента холодного круга C загружена",
    80,
    100,
  );
  await sleep(450);
  await shot(
    "12-cold-c3-loaded.png",
    "Холодный круг C: сеть ответила — лента C на экране",
  );
  const trCold = await stopTrace();
  traces["cold-c3"] = trCold.samples;
  scenarios["Холодный круг C без снимка (сеть 2000 мс)"] = {
    afterCommitWrongHeader: trCold.samples.filter(
      (x) => x.path === "/circles/c3" && x.header !== "Походы выходного дня",
    ).length,
    afterCommitLoadingDomMax: Math.max(
      0,
      ...trCold.samples
        .filter((x) => x.path === "/circles/c3")
        .map((x) => x.loadingDom),
    ),
    loadingVisibleInShot11:
      frames.find((f) => f.file === "11-cold-c3-network-pending.png")?.pre
        .loadingVisible ?? null,
  };

  // ── Сценарий 4: ступень 200 (1280×860) и режим prefers-reduced-motion ──
  await evaluate(`window.__feedDelayMs = 800;`);
  await setSize(1280, 860);
  await sleep(250);
  pA = await rowPos("Большой семейный круг");
  await clickAt(pA.x, pA.y);
  await waitCircle(
    "Большой семейный круг",
    "Аня: фотографии с зимней прогулки",
    "ступень 200 круг A",
  );
  await until(
    () =>
      evaluate(
        `!document.documentElement.classList.contains('circle-panel-transition')`,
      ),
    "VT завершён на 1280",
  );
  await evaluate(`window.__vtRecords = [];`);
  await armRowClickClock("Дача и соседи");
  pB = await rowPos("Дача и соседи");
  await clickAt(pB.x, pB.y);
  await shotAtReadyPlus(
    "13-step200-a-to-b-crossfade.png",
    "Ступень 200 px (окно 1280×860): кадр кроссфейда A → B (кривая CSS на 65 мс)",
    0,
    65,
  );
  assert.equal((await probe()).sideWidth, 200, "на 1280 остаётся ступень 200");

  await send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: "light" },
      { name: "prefers-reduced-motion", value: "reduce" },
    ],
  });
  await evaluate(
    `window.__feedDelayMs = 0; window.__vtTotalMark = window.__vtTotal; window.__tClick = performance.now();`,
  );
  pB = await rowPos("Дача и соседи");
  await clickAt(pB.x, pB.y);
  await until(
    () => evaluate(`location.pathname === '/circles/c2'`),
    "переключение при reduced motion",
  );
  await sleep(150);
  const reducedVtDelta = await evaluate(
    `window.__vtTotal - window.__vtTotalMark`,
  );
  const reducedM = await probe();
  scenarios["prefers-reduced-motion: reduce"] = {
    viewTransitionsStarted: reducedVtDelta,
    finalHeader: reducedM.header,
    panelTransition: reducedM.panelTransition,
  };
  assert.equal(
    reducedVtDelta,
    0,
    "при reduced motion View Transition не запускается",
  );

  const dirtyWebSrc = execFileSync(
    "git",
    ["status", "--porcelain", "--", "web/src"],
    { cwd: root },
  )
    .toString()
    .trim();
  writeFileSync(
    path.join(outDir, "manifest.json"),
    JSON.stringify(
      {
        sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root })
          .toString()
          .trim(),
        dirtyWebSrc: dirtyWebSrc ? dirtyWebSrc.split("\n") : [],
        theme: "light",
        deviceScaleFactor: 1,
        frames,
        scenarios,
        runtimeErrors,
      },
      null,
      2,
    ) + "\n",
  );
  writeFileSync(
    path.join(outDir, "traces.json"),
    JSON.stringify(traces, null, 2) + "\n",
  );

  // Автопроверки по трейсам и кадрам.
  assert.equal(
    frames.length,
    13,
    `ожидалось 13 кадров, получено ${frames.length}`,
  );
  for (const f of frames) {
    if (f.pre) {
      assert.equal(
        f.pre.screenTransition || f.post.screenTransition,
        false,
        `${f.file}: screen-transition не должен появляться`,
      );
      assert.equal(
        f.pre.sideX,
        f.post.sideX,
        `${f.file}: левая колонка не сдвигается`,
      );
    }
  }
  for (const s of [s1, s1b, s2]) {
    assert.equal(
      s.afterCommitLoadingVisibleMax,
      0,
      `${s.label}: видимого индикатора загрузки нет (${JSON.stringify(s)})`,
    );
    assert.equal(
      s.afterTransitionIdleLoadingDomMax,
      0,
      `${s.label}: после перехода нет блока Loading (${JSON.stringify(s)})`,
    );
    assert.equal(
      s.afterVtDoneWrongHeader,
      0,
      `${s.label}: после завершения кроссфейда нет кадра с чужой/пустой шапкой: ${JSON.stringify(s.wrongHeaderSamples)}`,
    );
    assert.equal(
      s.afterVtDoneLoadingDomMax,
      0,
      `${s.label}: после завершения кроссфейда нет Loading`,
    );
    assert.equal(
      s.samplesWithScreenClass,
      0,
      `${s.label}: screen-transition не запускался`,
    );
    assert.equal(
      s.sideXRange[0],
      s.sideXRange[1],
      `${s.label}: левая панель не сдвигалась по X`,
    );
    assert.equal(
      s.mainXRange[0],
      s.mainXRange[1],
      `${s.label}: правая панель не сдвигалась по X`,
    );
  }
  assert.equal(s1.vtCount, 1, "A → B прошёл ровно через один View Transition");

  assert.equal(
    runtimeErrors.length,
    0,
    `Runtime errors: ${JSON.stringify(runtimeErrors)}`,
  );
  rmSync(path.join(outDir, "debug-failure.png"), { force: true });
  console.log("OK");
} catch (err) {
  console.error("FAILED:", err);
  try {
    await debugCapture?.();
  } catch (e) {
    console.error("debug failed:", e);
  }
  process.exitCode = 1;
} finally {
  try {
    socket?.close();
  } catch {}
  edge.kill();
  await viteServer.close();
  await sleep(400);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {}
}
