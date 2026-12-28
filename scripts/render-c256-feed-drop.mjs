// C256: настоящий рендер анимации пачки новых записей сверху в ленте после обновления.
// Обновление приходит штатным путём: SSE-кадр потока /sync → registerRefetch → loadFeedData.
// Фазы падения фиксируются паузой CSS-анимаций feed-drop-in и FLIP-анимаций (id feed-flip)
// на общем таймлайне T мс. Маршрут /circles/c1, Vite — программно в этом процессе.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const outDir = path.join(root, 'docs/testing/c256-feed-drop-2026-12-28');
const portNum = Number(process.env.WYND_PORT || 5209);
const base = process.env.WYND_BASE ?? `http://127.0.0.1:${portNum}`;
const profile = path.join(tmpdir(), `wynd-c256-edge-${process.pid}`);
mkdirSync(outDir, { recursive: true });
for (const f of readdirSync(outDir)) {
	if ((f.endsWith('.png') && f !== 'push-icon.png') || f === 'manifest.json') {
		rmSync(path.join(outDir, f), { force: true });
	}
}
mkdirSync(profile, { recursive: true });

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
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
let debugCapture;
const runtimeErrors = [];
const cdpAnims = [];
let castRecording = false;
const castFrames = [];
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
		if (msg.method === 'Page.screencastFrame') {
			if (castRecording) castFrames.push({ sessionId: msg.params.sessionId, ts: msg.params.metadata?.timestamp ?? 0, data: msg.params.data });
			if (socket && socket.readyState === WebSocket.OPEN) {
				sequence += 1;
				socket.send(JSON.stringify({ id: sequence, method: 'Page.screencastFrameAck', params: { sessionId: msg.params.sessionId } }));
			}
		}
		if (msg.method === 'Animation.animationStarted') {
			cdpAnims.push(msg.params.animation);
		}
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
		await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
		await sleep(300);
	}
	async function rawShot(name, label, extra = {}) {
		const s = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
		const buf = Buffer.from(s.data, 'base64');
		writeFileSync(path.join(outDir, name), buf);
		const entry = {
			file: name,
			label,
			sha256: sha256(buf),
			viewport: await evaluate('({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio })'),
			...extra
		};
		frames.push(entry);
		console.log(`${name}: saved (${(buf.length / 1024).toFixed(1)} KB)`);
		return entry;
	}

	await send('Page.enable');
	await send('Runtime.enable');
	await send('DOM.enable');
	await send('Animation.enable');
	await send('Emulation.setEmulatedMedia', {
		features: [
			{ name: 'prefers-color-scheme', value: 'light' },
			{ name: 'prefers-reduced-motion', value: 'no-preference' }
		]
	});
	await setSize(1440, 900);

	await send('Page.addScriptToEvaluateOnNewDocument', {
		source: `
		window.__rejects = [];
		window.addEventListener('unhandledrejection', (e) => window.__rejects.push(String(e.reason?.stack || e.reason)));
		window.__syncStreams = [];
		window.__stage = 'initial';
		window.__feedRequests = 0;
		window.__seqCursor = 900000;
		window.__pushSyncEvent = (circleId = 'c1') => {
			window.__lastSsePerf = performance.now();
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
				mk('b1', 'Аня: утром съездили за продуктами, вечером будем печь пирог с яблоками и творогом.', 'Аня', 9, 20, 10, 'i1'),
				mk('b2', 'Михаил: забирал посылку с почты, коробка лежит на полке в прихожей сверху.', 'Михаил', 8, 45, 9, 'i2'),
				mk('b3', 'Аня: напоминаю, что завтра в десять репетиция и лучше собраться заранее.', 'Аня', 8, 10, 8, 'i1'),
				mk('b4', 'Михаил: книгу по ремонту положил на вторую полку, пометки оставил внутри.', 'Михаил', 7, 35, 7, 'i2')
			];
			const batch1 = [
				mk('n1', 'Света: приехала с рынка, клубника и малина сейчас в кухне на переборке.', 'Света', 12, 4, 34, 'i2'),
				mk('n2', 'Петя: нашёл потерянный ключ от гаража в кармане старой куртки.', 'Петя', 11, 58, 33, 'i2'),
				mk('n3', 'Оля: плитку для коридора привезли и уже занесли в подъезд, водитель ждёт только подпись.', 'Оля', 11, 51, 32, 'i2'),
				mk('n4', 'Игорь: на субботу предлагаю выйти пораньше и дойти до верхнего пруда через лес.', 'Игорь', 11, 40, 31, 'i2')
			];
			const batch2 = [
				mk('m1', 'Костя: маршрут на воскресенье переложили чуть южнее, ветра вдоль реки почти нет.', 'Костя', 12, 15, 35, 'i2'),
				mk('m2', 'Вика: захватила лишний термос для чая, кто идёт без своего — берите этот.', 'Вика', 12, 12, 36, 'i1')
			];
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
				if (p === '/instance') return json({ name: 'Дом Ани', version: '0.77.3', registration_mode: 'open', loopback: false, bootstrapped: true, code_delivery: 'mail', source_url: 'https://github.com/mixeme/wynd' });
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
					const batchRM = [
						mk('rm1', 'Первый мгновенный лист: показан без полёта и без анимации сдвига.', 'Аня', 12, 25, 41, 'i1'),
						mk('rm2', 'Второй мгновенный лист: запись сразу стоит на своём месте.', 'Михаил', 12, 24, 40, 'i2'),
						mk('rm3', 'Третий мгновенный лист: движение отключено настройкой системы.', 'Аня', 12, 23, 39, 'i1')
					];
					const batchNarrow = [
						mk('nw1', 'Узкое окно: первая новая запись падает в общую ленту.', 'Аня', 13, 9, 50, 'i1'),
						mk('nw2', 'Вторая запись идёт следом в общей стопке пачки.', 'Михаил', 13, 8, 49, 'i2'),
						mk('nw3', 'Третья запись выпрямляется при приземлении на слот.', 'Аня', 13, 7, 48, 'i1'),
						mk('nw4', 'Четвёртая запись встаёт над чертой «выше — новое».', 'Михаил', 13, 6, 47, 'i2')
					];
					let posts = basePosts;
					if (st === 'batch1') posts = [...batch1, ...basePosts];
					else if (st === 'batch2') posts = [...batch2, ...batch1, ...basePosts];
					else if (st === 'fresh-rm') posts = [...batchRM, ...batch2, ...batch1, ...basePosts];
					else if (st === 'batch-narrow') posts = [...batchNarrow, ...batch2, ...batch1, ...basePosts];
					return json({ circle_id: cid, posts, events: [] });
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

	await navigate(`${base}/circles`);
	await until(() => evaluate(`indexedDB.databases().then((dbs) => dbs.some((d) => d.name === 'wynd' && (d.version || 0) >= 2))`), 'app IndexedDB');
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

	await navigate(`${base}/circles/c1`);
	await until(async () => {
		return evaluate(`(() => {
			const txt = document.querySelector('.feed')?.innerText || '';
			return txt.includes('Аня: утром съездили') && txt.includes('Михаил: книгу по ремонту') && !document.querySelector('.feed .loading') && window.__feedRequests >= 1;
		})()`);
	}, 'первичная лента c1', 150, 100);
	await evaluate('document.fonts.ready');
	await until(() => evaluate(`window.__syncStreams.length > 0`), 'открытый поток /sync', 80, 100);
	await sleep(600); // дождаться фоновой сети от макета, чтобы refetch по событию не склеился в LiveRead
	const reqBefore1 = await evaluate('window.__feedRequests');

	async function measureFeed() {
		return evaluate(`(() => {
			const feedEl = document.querySelector('.feed');
			const cards = [...document.querySelectorAll('.feed .post[data-post-id]')].map((el) => {
				const r = el.getBoundingClientRect();
				const cs = getComputedStyle(el);
				return { id: el.dataset.postId, top: Math.round(r.top * 10) / 10, h: Math.round(r.height), opacity: cs.opacity, transform: cs.transform, cls: el.className };
			});
			const anims = document.getAnimations({ subtree: true }).map((a) => ({
				name: String(a.animationName || ''), id: a.id || '', playState: a.playState, currentTime: Math.round(Number(a.currentTime || 0))
			})).filter((x) => x.name === 'feed-drop-in' || x.id === 'feed-flip');
			return {
				scrollTop: feedEl ? Math.round(feedEl.scrollTop) : null,
				cardsCount: cards.length,
				dropCards: cards.filter((c) => c.cls.includes('feed-drop')).map((c) => ({ id: c.id, cls: c.cls, top: c.top, opacity: c.opacity })),
				allCards: cards,
				animations: anims
			};
		})()`);
	}

	// ── Сценарий 1: 4 новые записи приходят по событию синхронизации, человек у верха ленты ──
	await rawShot('1-before.png', 'Лента до обновления: 4 исходные записи, окно 1440×900');
	// Пауза собственных анимаций через WAAPI (a.pause() + a.currentTime = t, без правки startTime).
	await evaluate(`(() => {
		window.__heldTimers = [];
		const origSet = window.setTimeout.bind(window);
		window.__origSetTimeout = origSet;
		window.setTimeout = (fn, ms, ...args) => {
			if (ms >= 180 && ms <= 800) { window.__heldTimers.push(() => origSet(fn, 0, ...args)); return 999999; }
			return origSet(fn, ms, ...args);
		};
	})()`);
	await evaluate(`window.__stage = 'batch1';`);
	const delivered1 = await evaluate(`window.__pushSyncEvent('c1')`);
	assert.ok(delivered1 >= 1, 'SSE-событие доставлено в поток синхронизации');
	await until(
		() => evaluate(`(() => {
			const cards = [...document.querySelectorAll('.feed .post.feed-drop')];
			if (!(cards.length >= 4 && document.querySelectorAll('.feed .post[data-post-id]').length >= 8 && cards.every((el) => el.getBoundingClientRect().height < 200))) return false;
			const a = document.getAnimations({ subtree: true }).filter((x) => String(x.animationName || '') === 'feed-drop-in');
			return a.length >= 4;
		})()`),
		'карточки пачки с настоящей высотой и CSS-анимациями',
		120,
		4
	);
	const setup = await evaluate(`(() => {
		const all = document.getAnimations({ subtree: true });
		const list = all.filter((a) => String(a.animationName || '') === 'feed-drop-in' || a.id === 'feed-flip');
		for (const a of list) a.pause();
		window.__waapiList = list;
		return {
			total: list.length,
			dropCount: list.filter((a) => String(a.animationName || '') === 'feed-drop-in').length,
			flipCount: list.filter((a) => a.id === 'feed-flip').length,
			allPaused: list.every((a) => a.playState === 'paused')
		};
	})()`);
	scenarios['waapi-pause-setup'] = setup;
	assert.ok(setup.allPaused && setup.dropCount === 4, `анимации на паузе: ${JSON.stringify(setup)}`);

	const phases = [
		['2-drop-060ms.png', 'Пачка входит из-под шапки компактной стопкой с лёгким разным наклоном листов', 60],
		['3-drop-140ms.png', 'Пачка в полёте: листы разворачиваются по порядку и не пересекаются по тексту', 140],
		['4-drop-230ms.png', 'Середина полёта: старые карточки синхронно уступают место без пустой полосы', 230],
		['5-drop-330ms.png', 'Финальная фаза: наклон выпрямляется, пачка встаёт на свои слоты', 330],
		['6-drop-460ms.png', 'После завершения полёта (420 мс): все листы ровно на месте', 460]
	];
	for (const [file, label, t] of phases) {
		await evaluate(`(async () => {
			for (const a of window.__waapiList) a.currentTime = ${t};
			await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		})()`);
		const checkBefore = await evaluate(`(() => ({ ok: window.__waapiList.every((a) => a.playState === 'paused' && Math.abs(Number(a.currentTime) - ${t}) < 0.5), n1: document.querySelector('.feed .post[data-post-id="n1"]')?.getBoundingClientRect().top }))()`);
		assert.ok(checkBefore.ok, `${file}: анимации не на паузе на текущем t перед снимком`);
		const s = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
		const checkAfter = await evaluate(`(() => ({ ok: window.__waapiList.every((a) => a.playState === 'paused' && Math.abs(Number(a.currentTime) - ${t}) < 0.5), n1: document.querySelector('.feed .post[data-post-id="n1"]')?.getBoundingClientRect().top }))()`);
		assert.ok(checkAfter.ok && checkBefore.n1 === checkAfter.n1, `${file}: анимация ушла с t во время снимка`);
		const buf = Buffer.from(s.data, 'base64');
		writeFileSync(path.join(outDir, file), buf);
		frames.push({
			file, label: `${label} (таймлайн пачки T = ${t} мс)`, sha256: sha256(buf), viewport: { w: 1440, h: 900 },
			timelineTMs: t, n1TopPx: checkAfter.n1,
			captureMethod: 'WAAPI pause + currentTime (проверка paused и неизменности до/после снимка)'
		});
		console.log(file, 'T=', t, 'n1Top=', checkAfter.n1);
	}
	await evaluate(`(() => {
		for (const a of (window.__waapiList || [])) { try { a.play(); } catch {} }
		window.__waapiList = [];
		const fns = window.__heldTimers || []; window.__heldTimers = [];
		window.setTimeout = window.__origSetTimeout;
		for (const f of fns) f();
	})()`);
	await sleep(1300);
	const settled = await measureFeed();
	await rawShot('7-settled.png', 'После завершения и снятия классов: все карточки на месте без остаточного поворота и transform', {
		measure: settled
	});
	scenarios['batch1-at-top'] = {
		deliveredSyncStreams: delivered1,
		settledScrollTop: settled.scrollTop,
		settledCardsCount: settled.cardsCount,
		settledDropClassesLeft: settled.dropCards.length,
		settledNonIdentityTransforms: settled.allCards.filter((c) => c.transform !== 'none' && !c.transform.includes('matrix(1, 0, 0, 1, 0, 0)')).map((c) => ({ id: c.id, t: c.transform }))
	};

	// ── Сценарий 2: человек прокрутил ленту вниз (читает середину) — обновление тихое, без падения ──
	// Убедимся, что старые 8 карточек высокие/прокручиваемы: поставим scrollTop в 650.
	const beforeScroll = await evaluate(`(() => {
		const el = document.querySelector('.feed');
		el.scrollTop = 250;
		const firstVisible = [...el.querySelectorAll('.post[data-post-id]')].find((c) => c.getBoundingClientRect().bottom > el.getBoundingClientRect().top + 10);
		return { scrollTop: el.scrollTop, anchorId: firstVisible?.dataset.postId, anchorTop: firstVisible ? Math.round(firstVisible.getBoundingClientRect().top) : null };
	})()`);
	await evaluate(`window.__stage = 'batch2';`);
	await evaluate(`window.__pushSyncEvent('c1')`);
	await until(() => evaluate(`document.querySelector('.feed')?.innerText.includes('Костя: маршрут на воскресенье')`), 'вторая пачка в DOM', 80, 50);
	await sleep(500);
	const afterScroll = await evaluate(`(() => {
		const el = document.querySelector('.feed');
		const anchor = document.querySelector('.feed .post[data-post-id="${beforeScroll.anchorId}"]');
		return {
			scrollTop: Math.round(el.scrollTop * 10) / 10,
			dropElements: el.querySelectorAll('.post.feed-drop').length,
			flipRunning: document.getAnimations({ subtree: true }).filter((a) => a.id === 'feed-flip').length,
			anchorTopAfter: anchor ? Math.round(anchor.getBoundingClientRect().top) : null,
			cardsCount: el.querySelectorAll('.post[data-post-id]').length
		};
	})()`);
	await rawShot('8-scrolled-reader-quiet.png', 'Человек читает середину ленты: новые записи приходят без анимации выпадения, чтение не дёргается', {
		before: beforeScroll,
		after: afterScroll
	});
	scenarios['scrolled-reader'] = { before: beforeScroll, after: afterScroll };

	// ── Сценарий 3: prefers-reduced-motion — мгновенный показ без классов пачки ──
	await send('Emulation.setEmulatedMedia', {
		features: [
			{ name: 'prefers-color-scheme', value: 'light' },
			{ name: 'prefers-reduced-motion', value: 'reduce' }
		]
	});
	await evaluate(`document.querySelector('.feed').scrollTop = 0;`);
	await sleep(300);
	const beforeRM = await evaluate(`({ ids: [...document.querySelectorAll('.feed .post[data-post-id]')].map((e) => e.dataset.postId) })`);
	await evaluate(`window.__stage = 'fresh-rm';`);
	await evaluate(`window.__pushSyncEvent('c1')`);
	await until(
		() =>
			evaluate(
				`[...document.querySelectorAll('.feed .post[data-post-id]')].slice(0, 3).map((e) => e.dataset.postId).join(',') === 'rm1,rm2,rm3'`
			),
		'третья пачка в DOM при reduced motion',
		80,
		50
	);
	await sleep(500);
	const afterRM = await measureFeed();
	const rmMatch = await evaluate(`window.matchMedia('(prefers-reduced-motion: reduce)').matches`);
	scenarios['prefers-reduced-motion'] = {
		mediaMatches: rmMatch,
		beforeCount: beforeRM.ids.length,
		afterCount: afterRM.cardsCount,
		dropElements: afterRM.dropCards.length,
		activeAnimations: afterRM.animations.filter((a) => a.playState !== 'finished').length,
		allMatchingAnimations: afterRM.animations
	};
	await rawShot('9-reduced-motion-instant.png', 'prefers-reduced-motion: reduce — новые записи на месте мгновенно, без падения и сдвига-анимации');

	// ── Сценарий 4: узкое окно 420×860 — та же лента, пачка выпадает и на узком интерфейсе ──
	await send('Emulation.setEmulatedMedia', {
		features: [
			{ name: 'prefers-color-scheme', value: 'light' },
			{ name: 'prefers-reduced-motion', value: 'no-preference' }
		]
	});
	await setSize(420, 860);
	await navigate(`${base}/circles/c1`);
	await until(
		() => evaluate(`document.querySelectorAll('.feed .post[data-post-id]').length >= 10 && [...document.querySelectorAll('.feed .post[data-post-id]')].slice(0, 2).every((el) => el.getBoundingClientRect().height < 400)`),
		'узкое окно: базовая лента загружена',
		150,
		50
	);
	await sleep(600);
	await evaluate(`(() => {
		window.__heldTimers = [];
		const origSet = window.setTimeout.bind(window);
		window.__origSetTimeout = origSet;
		window.setTimeout = (fn, ms, ...args) => {
			if (ms >= 180 && ms <= 800) { window.__heldTimers.push(() => origSet(fn, 0, ...args)); return 999999; }
			return origSet(fn, ms, ...args);
		};
		window.__stage = 'batch-narrow';
	})()`);
	const deliveredN = await evaluate(`window.__pushSyncEvent('c1')`);
	await until(
		() => evaluate(`document.querySelectorAll('.feed .post.feed-drop').length >= 4`),
		'пачка в узком окне в DOM',
		120,
		4
	);
	const nSetup = await evaluate(`(() => {
		const list = document.getAnimations({ subtree: true }).filter((a) => String(a.animationName || '') === 'feed-drop-in' || a.id === 'feed-flip');
		for (const a of list) a.pause();
		for (const a of list) a.currentTime = 140;
		window.__waapiN = list;
		return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r({
			dropCount: list.filter((a) => String(a.animationName || '') === 'feed-drop-in').length,
			allPausedAt140: list.every((a) => a.playState === 'paused' && Math.abs(Number(a.currentTime) - 140) < 0.5)
		}))));
	})()`);
	assert.ok(nSetup.allPausedAt140 && nSetup.dropCount >= 4, `узкое окно: анимации пачки на паузе 140 мс: ${JSON.stringify(nSetup)}`);
	await rawShot('10-narrow-drop-140ms.png', 'Узкое окно 420×860, T = 140 мс: пачка из четырёх записей выпадает сверху стопкой', {
		viewport: { w: 420, h: 860 },
		waapi: nSetup
	});
	await evaluate(`(() => {
		for (const a of (window.__waapiN || [])) { try { a.play(); } catch {} }
		window.__waapiN = [];
		const fns = window.__heldTimers || []; window.__heldTimers = [];
		window.setTimeout = window.__origSetTimeout;
		for (const f of fns) f();
	})()`);
	await sleep(1300);
	const nSettled = await measureFeed();
	scenarios['narrow-420x860'] = {
		deliveredSyncStreams: deliveredN,
		pause140: nSetup,
		settledDropClassesLeft: nSettled.dropCards.length,
		firstIds: nSettled.allCards.slice(0, 4).map((c) => c.id),
		settledNonIdentityTransforms: nSettled.allCards.filter((c) => c.transform !== 'none' && !c.transform.includes('matrix(1, 0, 0, 1, 0, 0)')).length
	};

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

	assert.equal(settled.dropCards.length, 0, 'после завершения классы пачки сняты');
	assert.equal(scenarios['batch1-at-top'].settledNonIdentityTransforms.length, 0, 'остаточных transform нет');
	assert.equal(settled.cardsCount, 8, 'в ленте 4 новые + 4 старые записи');
	assert.equal(afterScroll.dropElements, 0, 'в середине ленты пачка не падает');
	assert.ok(Math.abs(afterScroll.anchorTopAfter - beforeScroll.anchorTop) < 3, `место чтения сохранено: ${beforeScroll.anchorTop} -> ${afterScroll.anchorTopAfter}`);
	assert.equal(afterScroll.cardsCount, 10, 'новые записи доехали в DOM');
	assert.equal(afterRM.dropCards.length, 0, 'при reduced motion классов пачки нет');
	assert.equal(afterRM.animations.filter((a) => a.playState !== 'finished').length, 0, 'при reduced motion активных анимаций нет');
	assert.deepEqual(await evaluate('window.__rejects || []'), [], 'unhandled rejections отсутствуют');
	assert.equal(runtimeErrors.length, 0, `Runtime errors: ${JSON.stringify(runtimeErrors)}`);
assert.deepEqual(scenarios['narrow-420x860'].firstIds, ['nw1', 'nw2', 'nw3', 'nw4'], 'узкое окно: пачка встала сверху');
assert.equal(scenarios['narrow-420x860'].settledDropClassesLeft, 0, 'узкое окно: классы пачки сняты');

	console.log('OK');
} catch (err) {
	console.error('FAILED:', err);
	try {
		const targets = await fetch(`http://127.0.0.1:${(readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').trim().split(/\r?\n/))[0]}/json/list`).then((r) => r.json());
		console.error('targets count', targets.length);
	} catch (e) {
		console.error('debug failed:', e);
	}
	process.exitCode = 1;
} finally {
	try { socket?.close(); } catch {}
	edge.kill();
	await viteServer.close();
	await sleep(400);
	try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
