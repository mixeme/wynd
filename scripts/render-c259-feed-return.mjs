// C259: настоящий рендер доработанных анимаций ленты (ветка fix-c259-feed-anim).
// Часть 1 (окно 420×860): жест «потянуть вниз» — отпускание ниже порога и возврат
// после обновления. Плавные фазы высоты .ptr фиксируются паузой CSS-переходов
// через WAAPI (a.pause() + a.currentTime = T, без правки startTime).
// Часть 2 (окно 1440×900 — как в принятом протоколе C256): возврат в ленту с
// новыми записями (из записи назад, где записи уже в общем контроллере; с середины
// ленты — место чтения сохранено; prefers-reduced-motion — мгновенно).
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const outDir = path.join(root, 'docs/testing/c259-feed-return-anim-2026-12-29');
const portNum = Number(process.env.WYND_PORT || 5221);
const base = process.env.WYND_BASE ?? `http://127.0.0.1:${portNum}`;
const profile = path.join(tmpdir(), `wynd-c259-edge-${process.pid}`);
mkdirSync(outDir, { recursive: true });
for (const f of readdirSync(outDir)) {
	if (f.endsWith('.png') || f === 'manifest.json') rmSync(path.join(outDir, f), { force: true });
}
mkdirSync(profile, { recursive: true });

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, label, attempts = 200, interval = 80) {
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

const viteEntry = pathToFileURL(path.join(root, 'web/node_modules/vite/dist/node/index.js')).href;
const { createServer } = await import(viteEntry);
const viteServer = await createServer({
	root: path.join(root, 'web'),
	logLevel: 'error',
	server: { host: '127.0.0.1', port: portNum, strictPort: true }
});
await viteServer.listen();

const edge = spawn(
	process.env.WYND_EDGE ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
	[
		'--headless=new',
		'--disable-gpu',
		'--remote-debugging-port=0',
		`--user-data-dir=${profile}`,
		'--no-first-run',
		'--no-default-browser-check',
		'--disable-sync',
		'--hide-scrollbars',
		'about:blank'
	],
	{ windowsHide: true, stdio: 'ignore' }
);

let socket;
const runtimeErrors = [];
const frames = [];
const scenarios = {};

try {
	await until(() => fetch(`${base}/`).then((r) => r.ok), `vite dev ${portNum}`);
	await until(() => {
		try {
			return readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').includes('/devtools/');
		} catch {
			return false;
		}
	}, 'headless Edge');
	const [port] = readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').trim().split(/\r?\n/);
	const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
	socket = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
	await new Promise((res, rej) => {
		socket.addEventListener('open', res, { once: true });
		socket.addEventListener('error', rej, { once: true });
	});
	let sequence = 0;
	const pending = new Map();
	socket.addEventListener('message', ({ data }) => {
		const msg = JSON.parse(data);
		if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
			runtimeErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
		}
		if (msg.method === 'Runtime.exceptionThrown') {
			runtimeErrors.push(msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text);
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
		const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
		assert(!r.exceptionDetails, r.exceptionDetails?.exception?.description);
		return r.result.value;
	}
	async function navigate(url) {
		const target = new URL(url).href;
		const r = await send('Page.navigate', { url: target });
		assert(!r.errorText, r.errorText);
		await until(async () => {
			const tree = await send('Page.getFrameTree');
			if (tree.frameTree.frame.url !== target) return false;
			return evaluate(`location.href === ${JSON.stringify(target)} && document.readyState === 'complete'`);
		}, target);
	}
	async function setSize(width, height) {
		await send('Emulation.setDeviceMetricsOverride', {
			width,
			height,
			deviceScaleFactor: 1,
			mobile: width < 600
		});
		await sleep(300);
	}
	async function rawShot(name, label, extra = {}) {
		const s = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
		const buf = Buffer.from(s.data, 'base64');
		writeFileSync(path.join(outDir, name), buf);
		const entry = { file: name, label, sha256: sha256(buf), ...extra };
		frames.push(entry);
		console.log(`${name}: saved (${(buf.length / 1024).toFixed(1)} KB)`);
		return entry;
	}
	// Пауза всех активных анимаций списка предиката через WAAPI и проверка фазы t.
	async function shotAtPausedAnims(name, label, selectorJs, tMs, extra = {}) {
		await evaluate(`(async () => {
			const list = ${selectorJs};
			for (const a of list) { if (a.playState !== 'paused') a.pause(); a.currentTime = ${tMs}; }
			await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		})()`);
		const before = await evaluate(`(() => {
			const list = ${selectorJs};
			return { ok: list.length > 0 && list.every((a) => a.playState === 'paused' && Math.abs(Number(a.currentTime) - ${tMs}) < 0.5), bandH: document.querySelector('.ptr')?.getBoundingClientRect().height ?? null, n1Top: document.querySelector('.feed .post[data-post-id="n1"]')?.getBoundingClientRect().top ?? null };
		})()`);
		assert.ok(before.ok, `${name}: анимации не на паузе на t=${tMs}`);
		const s = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
		const after = await evaluate(`(() => {
			const list = ${selectorJs};
			return { ok: list.every((a) => a.playState === 'paused' && Math.abs(Number(a.currentTime) - ${tMs}) < 0.5), bandH: document.querySelector('.ptr')?.getBoundingClientRect().height ?? null, n1Top: document.querySelector('.feed .post[data-post-id="n1"]')?.getBoundingClientRect().top ?? null };
		})()`);
		assert.ok(after.ok && before.bandH === after.bandH && before.n1Top === after.n1Top, `${name}: сцена ушла во время снимка`);
		const buf = Buffer.from(s.data, 'base64');
		writeFileSync(path.join(outDir, name), buf);
		frames.push({
			file: name,
			label: `${label} (T = ${tMs} мс)`,
			sha256: sha256(buf),
			viewport: await evaluate('({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio })'),
			timelineTMs: tMs,
			geometry: after,
			captureMethod: 'WAAPI pause + currentTime, проверка paused и неизменности до/после снимка'
		});
		console.log(`${name}: saved, bandH=${after.bandH}, n1Top=${after.n1Top}`);
		return after;
	}

	await send('Page.enable');
	await send('Runtime.enable');
	await send('Emulation.setEmulatedMedia', {
		features: [
			{ name: 'prefers-color-scheme', value: 'light' },
			{ name: 'prefers-reduced-motion', value: 'no-preference' }
		]
	});

	await send('Page.addScriptToEvaluateOnNewDocument', {
		source: `
		window.__rejects = [];
		window.addEventListener('unhandledrejection', (e) => window.__rejects.push(String(e.reason?.stack || e.reason)));
		window.__syncStreams = [];
		window.__stage = 'initial';
		window.__feedRequests = 0;
		window.__seqCursor = 900000;
		window.__pushSyncEvent = (circleId = 'c1') => {
			window.__seqCursor += 10;
			const payload = 'data: ' + JSON.stringify({ seq: window.__seqCursor, circle_id: circleId, type: 'post.created' }) + '\\n\\n';
			const bytes = new TextEncoder().encode(payload);
			let delivered = 0;
			for (const c of window.__syncStreams) { try { c.enqueue(bytes); delivered++; } catch {} }
			return delivered;
		};
		(() => {
			const circles = [
				{ id: 'c1', name: 'Большой семейный круг', color: 'olive', status: 'active', unread: 0, last_read_seq: 10, last_summary: 'Аня: фотографии с зимней прогулки', last_at: '2026-12-28T09:20:00Z' },
				{ id: 'c2', name: 'Дача и соседи', color: 'teal', status: 'active', unread: 0, last_read_seq: 12, last_summary: 'Петя: ключ от калитки у Вити', last_at: '2026-12-27T18:10:00Z' }
			];
			const mk = (id, body, author, hour, min, seq, iid) => ({
				id, body, entry_date: '2026-12-28', author_name: author,
				identity_id: iid || 'i1', created_at: '2026-12-28T' + String(hour).padStart(2, '0') + ':' + String(min).padStart(2, '0') + ':00Z',
				event_seq: seq, comments: [], reactions: [], media: []
			});
			const basePosts = [
				mk('b1', 'Аня: утром съездили за продуктами, вечером будем печь пирог с яблоками и творогом, рецепт бабушкин.', 'Аня', 9, 20, 10, 'i1'),
				mk('b2', 'Михаил: забирал посылку с почты, коробка лежит на полке в прихожей сверху на самом видном месте.', 'Михаил', 8, 45, 9, 'i2'),
				mk('b3', 'Аня: напоминаю, что завтра в десять репетиция и лучше собраться заранее, чтобы не опаздывать.', 'Аня', 8, 10, 8, 'i1'),
				mk('b4', 'Михаил: книгу по ремонту положил на вторую полку, пометки оставил внутри карандашом.', 'Михаил', 7, 35, 7, 'i2'),
				mk('b5', 'Света: на выходных обещают солнце, можно выбраться на лыжную трассу за городом.', 'Света', 6, 50, 6, 'i3'),
				mk('b6', 'Петя: посмотрел маршрут, дорога до посёлка чистая, съезд после поворота тоже расчищен.', 'Петя', 6, 15, 5, 'i4')
			];
			const batchReturn = [
				mk('n1', 'Света: приехала с рынка, клубника и малина сейчас в кухне на переборке.', 'Света', 12, 4, 34, 'i3'),
				mk('n2', 'Петя: нашёл потерянный ключ от гаража в кармане старой куртки.', 'Петя', 11, 58, 33, 'i4'),
				mk('n3', 'Оля: плитку для коридора привезли и уже занесли в подъезд, водитель ждёт подпись.', 'Оля', 11, 51, 32, 'i5')
			];
			const batchStreet = [
				mk('m1', 'Костя: маршрут на воскресенье переложили чуть южнее, ветра вдоль реки почти нет.', 'Костя', 12, 25, 36, 'i2'),
				mk('m2', 'Вика: захватила лишний термос для чая, кто идёт без своего — берите этот.', 'Вика', 12, 22, 35, 'i1')
			];
			const batchRM = [
				mk('rm1', 'Первый мгновенный лист: показан сразу на месте при prefers-reduced-motion.', 'Аня', 12, 35, 41, 'i1'),
				mk('rm2', 'Второй мгновенный лист: запись появляется без полёта и сдвига.', 'Михаил', 12, 34, 40, 'i2')
			];
			window.__mkPost = mk;
			const json = (body, status = 200) => new Response(JSON.stringify(body), {
				status, headers: { 'Content-Type': 'application/json' }
			});
			const real = window.fetch.bind(window);
			window.fetch = async (input, init = {}) => {
				const url = typeof input === 'string' ? input : input.url;
				const u = new URL(url, location.href);
				if (!u.pathname.startsWith('/api/v1/')) return real(input, init);
				const p = u.pathname.slice('/api/v1'.length);
				if (p === '/sync' || u.pathname.includes('/sync')) {
					return new Response(new ReadableStream({
						start(controller) { window.__syncStreams.push(controller); }
					}), { status: 200, headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' } });
				}
				if (p === '/instance') return json({ name: 'Дом Ани', version: '0.77.4', registration_mode: 'open', loopback: false, bootstrapped: true, code_delivery: 'mail', source_url: 'https://github.com/mixeme/wynd' });
				if (p === '/pay/status') return json({ required: false, expires_at: '2027-01-15T12:00:00Z', expired: false, pending: false, banner: null, dismissed: false, reminder: false });
				if (p === '/circles') return json({ circles, groups: [] });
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
					if (cid !== 'c1') return json({ circle_id: cid, posts: [], events: [] });
					window.__feedRequests += 1;
					const st = window.__stage;
					let posts = basePosts;
					if (st === 'custom-head' && window.__customHead) posts = [...window.__customHead, ...batchRM, ...batchStreet, ...batchReturn, ...basePosts];
					else if (st === 'batch-return') posts = [...batchReturn, ...basePosts];
					else if (st === 'batch-street') posts = [...batchStreet, ...batchReturn, ...basePosts];
					else if (st === 'batch-rm') posts = [...batchRM, ...batchStreet, ...batchReturn, ...basePosts];
					return json({ circle_id: cid, posts, events: [] });
				}
				if (seg[1] === 'circles' && seg[3] === 'posts' && seg[4]) {
					const all = [...batchRM, ...batchStreet, ...batchReturn, ...basePosts];
					const found = all.find((x) => x.id === seg[4]) || all[0];
					return json(found);
				}
				if (seg[1] === 'circles' && seg.length === 3 && seg[2]) {
					const c = circles.find((x) => x.id === seg[2]) || circles[0];
					return json({ id: c.id, name: c.name, color: c.color, status: 'active', edit_window_sec: null, is_owner: true, can_settings: true, identity_id: 'i1', identity_name: 'Аня', has_others: true, responses_unread: 0 });
				}
				if ((init.method || 'GET').toUpperCase() !== 'GET') return json({ status: 'ok', read_seq: 41 });
				return json({ circles: [], posts: [], hits: [], items: [], status: 'ok' });
			};
		})();
		`
	});

	await setSize(420, 860);
	await navigate(`${base}/circles`);
	await until(() => evaluate(`indexedDB.databases().then((dbs) => dbs.some((d) => d.name === 'wynd' && (d.version || 0) >= 2))`), 'IndexedDB wynd');
	await evaluate(`(async () => {
		const db = await new Promise((res, rej) => {
			const req = indexedDB.open('wynd');
			req.onsuccess = () => res(req.result);
			req.onerror = () => rej(req.error);
		});
		await new Promise((res, rej) => {
			const tx = db.transaction('sessions', 'readwrite');
			tx.objectStore('sessions').put({ origin: '', name: 'Дом Ани', email: 'anya@example.org', token: 'token-seed', account_id: 'a1', signed_in_at: '2026-12-01T10:00:00Z' });
			tx.oncomplete = res; tx.onerror = () => rej(tx.error);
		});
		db.close();
	})()`);

	// ── Часть 1: PTR на окне 420×860 ──
	await navigate(`${base}/circles/c1`);
	await until(async () => evaluate(`document.querySelectorAll('.feed .post[data-post-id]').length >= 6 && !document.querySelector('.feed .loading')`), 'начальная лента загружена', 150, 50);
	await evaluate('document.fonts.ready');
	await sleep(800);

	// 1А: тянем вниз на 38 px (ниже порога 48), отпускаем — полоса плавно возвращается вверх.
	const ptrAStart = await evaluate(`(async () => {
		window.__heldPtrTimers = [];
		const origPtr = window.setTimeout.bind(window);
		window.__origSetTimeoutPtr = origPtr;
		window.setTimeout = (fn, ms, ...args) => {
			if (ms === 240) { window.__heldPtrTimers.push(() => origPtr(fn, 0, ...args)); return 777777; }
			return origPtr(fn, ms, ...args);
		};
		const el = document.querySelector('.feed');
		const raf = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		const mkTouch = (y) => new Touch({ identifier: 1, target: el, clientX: 200, clientY: y });
		const fire = (type, y) => {
			const t = mkTouch(y);
			el.dispatchEvent(new TouchEvent(type, { touches: type === 'touchend' ? [] : [t], targetTouches: type === 'touchend' ? [] : [t], changedTouches: [t], bubbles: true, cancelable: true }));
		};
		fire('touchstart', 260);
		fire('touchmove', 272);
		await raf();
		fire('touchmove', 286);
		await raf();
		fire('touchmove', 298);
		await raf();
		return { pulledHeight: document.querySelector('.ptr')?.getBoundingClientRect().height, feedTop: document.querySelector('.feed')?.getBoundingClientRect().top, feedReqBefore: window.__feedRequests };
	})()`);
	assert.ok(ptrAStart.pulledHeight > 20, `полоса вытянулась при жесте: ${JSON.stringify(ptrAStart)}`);
	await rawShot('ptr-0-pulled.png', 'Палец тянет ленту вниз (38 px — ниже порога обновления 48 px): лента и полоса со знаком следуют за пальцем', {
		measure: ptrAStart
	});
	await evaluate(`(() => {
		const el = document.querySelector('.feed');
		const t = new Touch({ identifier: 1, target: el, clientX: 200, clientY: 298 });
		el.dispatchEvent(new TouchEvent('touchend', { touches: [], targetTouches: [], changedTouches: [t], bubbles: true, cancelable: true }));
	})()`);
	await sleep(80); // даём Svelte применить фазу returning и CSS-переход начать
	const ptrAnimsJs = `document.getAnimations({ subtree: true }).filter((a) => (a.transitionProperty || '') === 'height')`;
	const ptrPhases = [];
	for (const [file, label, t] of [
		['ptr-1-release-0ms.png', 'Палец отпущен: возврат начинается с вытянутой высоты без скачка', 0],
		['ptr-2-release-60ms.png', 'Полоса и лента плавно поднимаются вверх (начало возврата)', 60],
		['ptr-3-release-140ms.png', 'Возврат близится к концу: высота полосы заметно меньше, резкого срыва нет', 140],
		['ptr-4-release-210ms.png', 'Финальная часть плавного перехода (210 из 240 мс): полоса почти закрылась, лента почти у верха', 210]
	]) {
		const g = await shotAtPausedAnims(file, label, ptrAnimsJs, t);
		ptrPhases.push({ t, bandHeight: g.bandH });
	}
	await evaluate(`(() => {
		for (const a of document.getAnimations({ subtree: true })) { try { a.play(); } catch {} }
		window.setTimeout = window.__origSetTimeoutPtr;
		for (const f of (window.__heldPtrTimers || [])) f();
		window.__heldPtrTimers = [];
	})()`);
	await sleep(600);
	const ptrEndA = await evaluate(`({ bandInDom: Boolean(document.querySelector('.ptr')), feedTop: document.querySelector('.feed')?.getBoundingClientRect().top, feedReq: window.__feedRequests })`);
	await rawShot('ptr-5-returned.png', 'Возврат завершён: полоса убрана, лента стоит у верха, сетевое обновление не запускалось', { measure: ptrEndA });
	scenarios['ptr-below-threshold'] = { start: ptrAStart, phases: ptrPhases, end: ptrEndA };
	assert.equal(ptrEndA.bandInDom, false, 'после возврата полоса PTR снята с DOM');
	assert.equal(ptrEndA.feedReq, ptrAStart.feedReqBefore, 'обновление при отпускании ниже порога не запускается');

	// 1Б: тянем за порог (72 px) → отпускаем → обновление → плавное схлопывание после ответа.
	const reqBeforeB = await evaluate('window.__feedRequests');
	await evaluate(`(async () => {
		const el = document.querySelector('.feed');
		const raf = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		const fire = (type, y) => {
			const t = new Touch({ identifier: 2, target: el, clientX: 200, clientY: y });
			el.dispatchEvent(new TouchEvent(type, { touches: type === 'touchend' ? [] : [t], targetTouches: type === 'touchend' ? [] : [t], changedTouches: [t], bubbles: true, cancelable: true }));
		};
		fire('touchstart', 240);
		fire('touchmove', 280);
		await raf();
		fire('touchmove', 312);
		await raf();
		fire('touchend', 312);
	})()`);
	await until(() => evaluate(`document.querySelector('.ptr') && document.querySelector('.ptr').style.height === '91px'`), 'полоса перешла в обновление (91px)', 80, 40);
	await rawShot('ptr-6-refreshing.png', 'Отпустили за порогом: полоса плавно встала на высоту обновления (91 px), знак на месте');
	// Ловим фазу returning после завершения refresh (240 мс переход, таймер держим).
	await evaluate(`(() => {
		window.__heldPtrTimers = [];
		const origPtr2 = window.setTimeout.bind(window);
		window.__origSetTimeoutPtr = origPtr2;
		window.setTimeout = (fn, ms, ...args) => {
			if (ms === 240) { window.__heldPtrTimers.push(() => origPtr2(fn, 0, ...args)); return 777778; }
			return origPtr2(fn, ms, ...args);
		};
	})()`);
	await until(() => evaluate(`document.querySelector('.ptr') && document.querySelector('.ptr').style.height === '0px'`), 'после ответа полоса перешла к цели высоты 0 (фаза returning)', 100, 5);
	const ptrMidB = await shotAtPausedAnims('ptr-7-collapse-120ms.png', 'Обновление закончилось: полоса плавно схлопывается вверх, а не исчезает рывком (середина возврата)', ptrAnimsJs, 120);
	await evaluate(`(() => {
		for (const a of document.getAnimations({ subtree: true })) { try { a.play(); } catch {} }
		window.setTimeout = window.__origSetTimeoutPtr;
		for (const f of (window.__heldPtrTimers || [])) f();
		window.__heldPtrTimers = [];
	})()`);
	await sleep(600);
	const ptrEndB = await evaluate(`({ bandInDom: Boolean(document.querySelector('.ptr')), feedReq: window.__feedRequests })`);
	assert.equal(ptrEndB.bandInDom, false, 'после обновления и возврата полоса PTR снята с DOM');
	assert.ok(ptrEndB.feedReq > reqBeforeB, 'обновление жестом действительно перечитало ленту');
	scenarios['ptr-after-refresh'] = { midHeight: ptrMidB.bandH, end: ptrEndB, reqBefore: reqBeforeB };

	// ── Часть 2: пачка при возврате в ленту, окно 1440×900 (как в C256) ──
	await setSize(1440, 900);
	await navigate(`${base}/circles/c1`);
	await until(async () => evaluate(`document.querySelectorAll('.feed .post[data-post-id]').length >= 6 && !document.querySelector('.feed .loading')`), 'лента для сценариев возврата загружена', 150, 50);
	await evaluate('document.fonts.ready');
	await sleep(800);
	await rawShot('ret-0-before-leaving.png', 'Лента до ухода в запись: 6 исходных записей, человек у верха (scrollTop = 0)');

	// Переходим в запись b2 с уже настроенным ответом сервера «batch-return»:
	// пока человек на странице записи, refreshSilently догружает новые посты в общий контроллер.
	await evaluate(`window.__stage = 'batch-return';`);
	const feedReqBeforeOpen = await evaluate('window.__feedRequests');
	await evaluate(`document.querySelector('.feed .post[data-post-id="b2"]').click()`);
	await until(() => evaluate(`location.pathname.includes('/posts/b2') && (document.body.innerText || '').includes('забирал посылку с почты')`), 'открыта страница записи b2', 100, 40);
	await until(() => evaluate(`window.__feedRequests > ${feedReqBeforeOpen}`), 'лента перечитана в фоне страницы записи', 100, 40);
	await sleep(700);

	// Перехватываем таймер снятия классов пачки (620 мс) до ухода «Назад» в ленту.
	await evaluate(`(() => {
		window.__heldDropTimers = [];
		const origDrop = window.setTimeout.bind(window);
		window.__origSetTimeoutDrop = origDrop;
		window.setTimeout = (fn, ms, ...args) => {
			if (ms === 620) { window.__heldDropTimers.push(() => origDrop(fn, 0, ...args)); return 777779; }
			return origDrop(fn, ms, ...args);
		};
		history.back();
	})()`);
	await until(() => evaluate(`location.pathname === '/circles/c1' && Boolean(document.querySelector('.feed .post[data-post-id="n1"]'))`), 'возврат в ленту с новыми записями в DOM', 120, 20);
	// Ставим на паузу все анимации пачки как можно раньше (и держим таймеры очистки через инъекцию ниже нельзя задним числом — поэтому перехватываем сразу).
	const retSetup = await evaluate(`(() => {
		const all = document.getAnimations({ subtree: true });
		const list = all.filter((a) => String(a.animationName || '') === 'feed-drop-in' || a.id === 'feed-flip');
		for (const a of list) a.pause();
		window.__waapiReturn = list;
		return {
			dropCount: list.filter((a) => String(a.animationName || '') === 'feed-drop-in').length,
			flipCount: list.filter((a) => a.id === 'feed-flip').length,
			dropElements: document.querySelectorAll('.feed .post.feed-drop').length,
			allPaused: list.every((a) => a.playState === 'paused'),
			scrollTop: document.querySelector('.feed')?.scrollTop
		};
	})()`);
	scenarios['return-from-post-waapi'] = retSetup;
	assert.ok(retSetup.dropCount >= 3 && retSetup.allPaused, `пачка при возврате из записи запущена: ${JSON.stringify(retSetup)}`);

	const dropAnimsJs = `document.getAnimations({ subtree: true }).filter((a) => String(a.animationName || '') === 'feed-drop-in' || a.id === 'feed-flip')`;
	for (const [file, label, t] of [
		['ret-1-drop-060ms.png', 'Возврат в ленту: новые записи входят из-под шапки компактной стопкой', 60],
		['ret-2-drop-140ms.png', 'Возврат в ленту, T = 140 мс: листы пачки разворачиваются по порядку', 140],
		['ret-3-drop-230ms.png', 'Возврат в ленту, T = 230 мс: пачка в полёте, старые записи плавно уступают место', 230],
		['ret-4-drop-330ms.png', 'Возврат в ленту, T = 330 мс: наклон выпрямляется, листы встают на слоты', 330]
	]) {
		await evaluate(`(async () => {
			for (const a of window.__waapiReturn) { if (a.playState === 'paused') a.currentTime = ${t}; }
			await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		})()`);
		const before = await evaluate(`({ tops: window.__waapiReturn.map((a) => Math.round(Number(a.currentTime))) })`);
		const s = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
		const after = await evaluate(`(() => {
			const n1 = document.querySelector('.feed .post[data-post-id="n1"]');
			const b1 = document.querySelector('.feed .post[data-post-id="b1"]');
			return { t: window.__waapiReturn.map((a) => Math.round(Number(a.currentTime))), paused: window.__waapiReturn.every((a) => a.playState === 'paused'), n1Top: n1?.getBoundingClientRect().top, b1Top: b1?.getBoundingClientRect().top };
		})()`);
		assert.ok(after.paused && before.tops.join() === after.t.join(), `${file}: анимации не на паузе во время снимка`);
		const buf = Buffer.from(s.data, 'base64');
		writeFileSync(path.join(outDir, file), buf);
		frames.push({ file, label, sha256: sha256(buf), viewport: { w: 1440, h: 900, dpr: 1 }, timelineTMs: t, n1Top: after.n1Top, b1Top: after.b1Top });
		console.log(file, 'n1Top=', after.n1Top, 'b1Top=', after.b1Top);
	}
	await evaluate(`(() => {
		for (const a of (window.__waapiReturn || [])) { try { a.play(); } catch {} }
		window.setTimeout = window.__origSetTimeoutDrop;
		for (const f of (window.__heldDropTimers || [])) f();
		window.__heldDropTimers = [];
	})()`);
	await sleep(1100);
	const settledRet = await evaluate(`(() => {
		const posts = [...document.querySelectorAll('.feed .post[data-post-id]')];
		return {
			ids: posts.slice(0, 6).map((p) => p.dataset.postId),
			dropLeft: document.querySelectorAll('.feed .post.feed-drop').length,
			nonIdentity: posts.filter((el) => { const t = getComputedStyle(el).transform; return t !== 'none' && !t.includes('matrix(1, 0, 0, 1, 0, 0)'); }).length,
			scrollTop: document.querySelector('.feed')?.scrollTop
		};
	})()`);
	await rawShot('ret-5-settled.png', 'Пачка завершилась после возврата: все записи ровно на месте без остаточного transform', { measure: settledRet });
	scenarios['return-from-post-settled'] = settledRet;

	// Сценарий: возврат с улочки в круг, где пришли ещё новые записи — пачка играет и там.
	// Уходим кнопкой «Назад» приложения (настоящий SPA-переход через navigateBack).
	const leaveCircle = async () => {
		await evaluate(`document.querySelector('button[aria-label="Назад"]').click()`);
		await until(() => evaluate(`!document.querySelector('.feed .post[data-post-id]')`), 'ушли с ленты круга по кнопке «Назад»', 100, 40);
		await sleep(700);
	};
	const clickCircleByName = async () => {
		const clicked = await evaluate(`(() => {
			const name = 'Большой семейный круг';
			const all = [...document.querySelectorAll('a, button, [role="button"], div, span')].filter((e) => e.textContent.includes(name) && e.getBoundingClientRect().width > 0);
			// Берём самый вложенный видимый текстовый узел карточки и кликаем — событие всплывёт до onclick карточки.
			const leaves = all.filter((e) => ![...e.children].some((c) => c.textContent.includes(name)));
			const target = leaves[0] || all[all.length - 1];
			if (!target) return false;
			target.click();
			return true;
		})()`);
		assert.ok(clicked, 'на странице кругов найдена карточка «Большой семейный круг»');
	};

	await leaveCircle();
	scenarios['after-leave-circle-1'] = await evaluate(`({ url: location.pathname, hasCircleText: document.body.innerText.includes('Большой семейный круг') })`);
	assert.ok(scenarios['after-leave-circle-1'].hasCircleText, 'после «Назад» открыт список кругов с названием круга');
	await evaluate(`window.__stage = 'batch-street';`);
	await clickCircleByName();
	await until(() => evaluate(`location.pathname === '/circles/c1' && Boolean(document.querySelector('.feed .post[data-post-id="m1"]'))`), 'возврат с улочки: новые записи в DOM', 120, 20);
	await sleep(900);
	const streetReturn = await evaluate(`(() => {
		const posts = [...document.querySelectorAll('.feed .post[data-post-id]')];
		return { firstIds: posts.slice(0, 5).map((p) => p.dataset.postId), dropLeft: document.querySelectorAll('.feed .post.feed-drop').length };
	})()`);
	await rawShot('ret-6-from-street-settled.png', 'Возврат с улочки в круг с новыми записями: пачка отыграла, записи на месте', { measure: streetReturn });
	scenarios['return-from-street'] = streetReturn;

	// Сценарий: prefers-reduced-motion при возврате — мгновенно, без пачки.
	await send('Emulation.setEmulatedMedia', {
		features: [
			{ name: 'prefers-color-scheme', value: 'light' },
			{ name: 'prefers-reduced-motion', value: 'reduce' }
		]
	});
	await leaveCircle();
	await evaluate(`window.__stage = 'batch-rm';`);
	await clickCircleByName();
	await until(() => evaluate(`location.pathname === '/circles/c1' && Boolean(document.querySelector('.feed .post[data-post-id="rm1"]'))`), 'пачка при reduced motion в DOM', 120, 20);
	await sleep(500);
	const rmReturn = await evaluate(`({ dropElements: document.querySelectorAll('.feed .post.feed-drop').length, activeAnims: document.getAnimations({ subtree: true }).filter((a) => String(a.animationName || '') === 'feed-drop-in' && a.playState !== 'finished').length, firstIds: [...document.querySelectorAll('.feed .post[data-post-id]')].slice(0, 2).map((e) => e.dataset.postId) })`);
	await rawShot('ret-7-reduced-motion.png', 'prefers-reduced-motion: при возврате в ленту новые записи на месте мгновенно, без падения', { measure: rmReturn });
	scenarios['return-reduced-motion'] = rmReturn;

	// Сценарий: человек читал середину ленты (прокручено вниз, якорь хорошо виден), ушёл в запись,
	// сверху пришли новые. Возврат сохраняет место чтения и не срывает наверх.
	await send('Emulation.setEmulatedMedia', {
		features: [
			{ name: 'prefers-color-scheme', value: 'light' },
			{ name: 'prefers-reduced-motion', value: 'no-preference' }
		]
	});
	await evaluate(`window.__stage = 'batch-rm';`);
	const beforeScrolled = await evaluate(`(() => {
		const el = document.querySelector('.feed');
		el.scrollTop = 950;
		const feedTop = el.getBoundingClientRect().top;
		const cards = [...el.querySelectorAll(':scope > .post:not(.q)')];
		const first = cards.find((c) => c.getBoundingClientRect().bottom > feedTop);
		return { scrollTop: el.scrollTop, anchorId: first?.dataset.postId, anchorOffset: first ? Math.round((first.getBoundingClientRect().top - feedTop) * 10) / 10 : null };
	})()`);
	assert.ok(beforeScrolled.scrollTop >= 600 && beforeScrolled.anchorId, 'есть глубоко прокрученное место чтения');
	// Кликаем именно тот узел, по которому readFeedSpot считает индекс: cards[i]
	await evaluate(`(() => { const el = document.querySelector('.feed'); const ft = el.getBoundingClientRect().top; const c = [...el.querySelectorAll(':scope > .post:not(.q)')].find((x) => x.getBoundingClientRect().bottom > ft); window.__clickedCardId = c.dataset.postId; c.click(); })()`);
	await until(() => evaluate(`location.pathname.includes('/posts/')`), 'ушли в запись из середины ленты', 100, 40);
	await sleep(600);
	await evaluate(`(() => {
		const mk = window.__mkPost;
		window.__customHead = [
			mk('s1', 'Галя: на первом этаже лампочка мигает, завтра куплю новую в хозмаге.', 'Галя', 13, 2, 51, 'i2'),
			mk('s2', 'Рома: зашёл в кладовую, лишние банки подписал и поставил вниз.', 'Рома', 12, 59, 50, 'i1')
		];
		window.__stage = 'custom-head';
	})()`);
	await sleep(100);
	await evaluate(`document.querySelector('button[aria-label="Назад"]').click()`);
	await until(() => evaluate(`location.pathname === '/circles/c1' && Boolean(document.querySelector('.feed .post[data-post-id="s1"]'))`), 'вернулись в ленту из середины с новыми сверху', 120, 40);
	await sleep(1300);
	const afterScrolled = await evaluate(`(() => {
		const el = document.querySelector('.feed');
		const feedTop = el.getBoundingClientRect().top;
		const anchor = document.querySelector('.feed .post[data-post-id="${beforeScrolled.anchorId}"]');
		return {
			scrollTop: Math.round(el.scrollTop * 10) / 10,
			anchorOffset: anchor ? Math.round((anchor.getBoundingClientRect().top - feedTop) * 10) / 10 : null,
			s1Present: Boolean(document.querySelector('.feed .post[data-post-id="s1"]')),
			dropLeft: document.querySelectorAll('.feed .post.feed-drop').length
		};
	})()`);
	await rawShot('ret-8-scrolled-spot-preserved.png', 'Возврат в прокрученную середину ленты при новых сообщениях сверху: пачка не форсируется и не срывает человека наверх', {
		before: beforeScrolled,
		after: afterScrolled
	});
	scenarios['return-scrolled-spot'] = { before: beforeScrolled, after: afterScrolled };

	const dirtyWebSrc = execFileSync('git', ['status', '--porcelain', '--', 'web/src'], { cwd: root }).toString().trim();
	writeFileSync(
		path.join(outDir, 'manifest.json'),
		JSON.stringify(
			{
				sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root }).toString().trim(),
				dirtyWebSrc: dirtyWebSrc ? dirtyWebSrc.split('\n') : [],
				theme: 'light',
				frames,
				scenarios,
				runtimeErrors
			},
			null,
			2
		) + '\n'
	);

	assert.equal(runtimeErrors.length, 0, `Runtime errors: ${JSON.stringify(runtimeErrors)}`);
	assert.equal(settledRet.dropLeft, 0, 'после возврата классы пачки сняты');

	assert.ok(afterScrolled.scrollTop >= 120, `прокрученное место не сорвано наверх: ${afterScrolled.scrollTop}`);

	assert.equal(settledRet.nonIdentity, 0, 'остаточных transform после возврата нет');
	assert.deepEqual(rmReturn.firstIds, ['rm1', 'rm2'], 'reduced motion: новые записи первыми');
	assert.equal(rmReturn.dropElements, 0, 'при reduced motion классов пачки нет');
	assert.deepEqual(await evaluate('window.__rejects || []'), [], 'unhandled rejections отсутствуют');
	assert.equal(runtimeErrors.length, 0, `Runtime errors: ${JSON.stringify(runtimeErrors)}`);
	console.log('OK');
} catch (err) {
	console.error('FAILED:', err);
	process.exitCode = 1;
} finally {
	try { socket?.close(); } catch {}
	edge.kill();
	await viteServer.close();
	await sleep(400);
	try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
