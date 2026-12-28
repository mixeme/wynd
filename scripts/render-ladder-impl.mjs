// Настоящий рендер реализации плана 89 (без DEV-обходов в коде приложения).
// Маршрут /circles/c1, настоящие CirclesSplitLayout / StreetLayout / CircleRow / баннеры.
// Сеть подменяется только перехватом window.fetch в тестовой странице (как в прототипе).
// Vite поднимается программно (createServer) в этом же процессе.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const outDir = path.join(root, 'docs/testing/compact-ladder-impl5-2026-12-28');
const approvedDir = path.join(root, 'docs/testing/compact-ladder-banners3-2026-12-28');
const portNum = Number(process.env.WYND_PORT || 5207);
const base = process.env.WYND_BASE ?? `http://127.0.0.1:${portNum}`;
const profile = path.join(tmpdir(), `wynd-ladder-impl-edge-${process.pid}`);
mkdirSync(outDir, { recursive: true });
mkdirSync(profile, { recursive: true });

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, label, attempts = 200) {
	for (let i = 0; i < attempts; i++) {
		try {
			if (await check()) return;
		} catch {
			/* ещё не готово */
		}
		await sleep(200);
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
const manifest = [];
let comparison = [];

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
	async function setSize(width, height = 800) {
		await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
		await sleep(250);
	}

	await send('Page.enable');
	await send('Runtime.enable');
	await send('DOM.enable');
	await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
	await setSize(1280, 800);

	await send('Page.addScriptToEvaluateOnNewDocument', {
		source: `
		window.__rejects = []; window.addEventListener('unhandledrejection', (e) => window.__rejects.push(String(e.reason?.stack || e.reason)));
		(() => {
			const circles = [
				{ id: 'c0', name: 'Родители', color: 'terracotta', status: 'active', unread: 0, last_read_seq: 20, pinned_at: '2026-12-01T10:00:00Z', last_summary: 'Мама: привезли яблоки с дачи', last_at: '2026-12-28T08:40:00Z' },
				{ id: 'c1', name: 'Большой семейный круг', color: 'olive', status: 'active', unread: 3, last_read_seq: 41, last_summary: 'Аня: фотографии с прогулки уже в альбоме', last_at: '2026-12-28T09:20:00Z' },
				{ id: 'c2', name: 'Дача и соседи', color: 'teal', status: 'active', unread: 0, last_read_seq: 12, last_summary: 'Петя: ключ от калитки у Вити', last_at: '2026-12-27T18:10:00Z' },
				{ id: 'c3', name: 'Походы выходного дня', color: 'indigo', status: 'active', unread: 1, last_read_seq: 8, last_summary: 'Вика: маршрут на субботу готов', last_at: '2026-12-28T07:05:00Z' },
				{ id: 'c4', name: 'Коллеги по мастерской', color: 'slate', status: 'active', unread: 0, last_read_seq: 30, last_summary: 'Саша: инструменты уже в шкафу', last_at: '2026-12-26T15:30:00Z' },
				{ id: 'c5', name: 'Старые друзья', color: 'terracotta', status: 'active', unread: 0, last_read_seq: 50, last_summary: 'Игорь: встретимся в феврале', last_at: '2026-12-24T20:15:00Z' },
				{ id: 'c6', name: 'Дом и ремонт', color: 'olive', status: 'active', unread: 2, last_read_seq: 15, last_summary: 'Оля: плитка в коридор приехала', last_at: '2026-12-28T06:50:00Z' }
			];
			const groups = [
				{ name: 'Семья', circle_ids: ['c1', 'c2'] },
				{ name: 'Друзья и дела', circle_ids: ['c3', 'c4'] }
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
				if (u.pathname.includes('/sync') || p === '/sync') {
					return new Response(new ReadableStream({ start() {} }), { headers: { 'Content-Type': 'text/event-stream' } });
				}
				if (p === '/instance') return json({ name: 'Дом Ани', version: '0.77.3', registration_mode: 'open', loopback: false, bootstrapped: true, code_delivery: 'mail', source_url: 'https://github.com/mixeme/wynd' });
				if (p === '/pay/status') {
					const donateToo = sessionStorage.getItem('__donateToo') === '1';
					return json({
						required: true,
						expires_at: '2027-01-15T12:00:00Z',
						expired: false,
						pending: false,
						requisites: 'Реквизиты сервера',
						has_requisites: true,
						banner: donateToo ? { text: 'Поддержать развитие проекта Wynd', dismissible: true } : null,
						dismissed: false,
						reminder: true,
						reminder_days_left: 18
					});
				}
				if (p === '/circles') return json({ circles, groups });
				if (p === '/pending-circle-joins') return json({ circle_ids: [] });
				const seg = p.split('/');
				if (seg[1] === 'circles' && seg.length === 4 && seg[3] === 'members') return json({ members: [{ identity_id: 'i1', account_id: 'a1', name: 'Аня', status: 'active' }, { identity_id: 'i2', account_id: 'a2', name: 'Михаил', status: 'active' }] });
				if (seg[1] === 'circles' && seg.length === 3 && seg[2]) {
					const c = circles.find((x) => x.id === seg[2]) || circles[1];
					return json({ id: c.id, name: c.name, color: c.color, status: 'active', edit_window_sec: null, is_owner: true, can_settings: true, identity_id: 'i1', identity_name: 'Аня', has_others: true, responses_unread: 0 });
				}
				if (seg[1] === 'circles' && seg.length === 4 && seg[3] === 'group') {
					const cid = seg[2];
					const method = (init.method || 'GET').toUpperCase();
					for (const g of groups) g.circle_ids = g.circle_ids.filter((id) => id !== cid);
					if (method === 'PUT') {
						const body = init.body ? JSON.parse(init.body) : {};
						let g = groups.find((x) => x.name === body.name);
						if (!g) { g = { name: body.name, circle_ids: [] }; groups.push(g); }
						if (!g.circle_ids.includes(cid)) g.circle_ids.push(cid);
						const c = circles.find((x) => x.id === cid);
						if (c) delete c.pinned_at;
					}
					return json({ status: 'ok' });
				}
				if (seg[1] === 'circles' && seg.length === 4 && seg[3] === 'pin') {
					const cid = seg[2];
					const c = circles.find((x) => x.id === cid);
					const method = (init.method || 'GET').toUpperCase();
					if (c) {
						if (method === 'PUT') c.pinned_at = (init.body && JSON.parse(init.body).pinned_at) || '2026-12-28T12:00:00Z';
						if (method === 'DELETE') delete c.pinned_at;
					}
					return json({ status: 'ok' });
				}
				if (seg[1] === 'circles' && seg.length === 4 && seg[3] === 'feed') {
					const cid = seg[2];
					return json({
						circle_id: cid,
						posts: [
							{ id: 'p1', body: 'Вышли утром на реку — снег хрустит, солнце встало над соснами. Загрузили несколько снимков с прогулки.', entry_date: '2026-12-28', author_name: 'Аня', identity_id: 'i1', created_at: '2026-12-28T08:10:00Z', event_seq: 41, comments: [], reactions: [], media: [] },
							{ id: 'p2', body: 'Завтра собираемся у старого моста в десять. Термос с чаем беру на себя.', entry_date: '2026-12-27', author_name: 'Михаил', identity_id: 'i2', created_at: '2026-12-27T19:40:00Z', event_seq: 40, comments: [], reactions: [], media: [] },
							{ id: 'p3', body: 'Нашла рецепт блинов, который давала тётя Оля. Сохраняю здесь, чтобы не потерялся в переписке.', entry_date: '2026-12-27', author_name: 'Аня', identity_id: 'i1', created_at: '2026-12-27T13:05:00Z', event_seq: 39, comments: [], reactions: [], media: [] }
						],
						events: []
					});
				}
				if ((init.method || 'GET').toUpperCase() !== 'GET') return json({ status: 'ok', read_seq: 41 });
				return json({ circles: [], posts: [], hits: [], items: [], status: 'ok' });
			};
		})();
		`
	});

	await navigate(`${base}/circles`);
	await until(async () => {
		return evaluate(`indexedDB.databases().then((dbs) => dbs.some((d) => d.name === 'wynd' && (d.version || 0) >= 2))`);
	}, 'app IndexedDB schema');
	const seeded = await evaluate(`(async () => {
		const db = await new Promise((res, rej) => {
			const req = indexedDB.open('wynd');
			req.onsuccess = () => res(req.result);
			req.onerror = () => rej(req.error);
		});
		const names = Array.from(db.objectStoreNames);
		if (!names.includes('sessions')) { db.close(); return 'no sessions store: ' + names.join(','); }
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
	assert.equal(seeded, 'ok', String(seeded));

	const measureJs = `(() => {
		const side = document.querySelector('.split-side');
		const main = document.querySelector('.split-main');
		const fab = document.querySelector('.split-side .fab');
		const circlePop = document.querySelector('.rail-circle-pop');
		const menuPop = document.querySelector('.rail-menu-pop');
		const bPop = document.querySelector('.rail-banners-pop');
		const flow = document.querySelector('.split-side .street-banners-flow');
		const dock = document.querySelector('.split-side .rail-banner-dock');
		const bpr = bPop?.getBoundingClientRect();
		const sr = side?.getBoundingClientRect();
		const mr = main?.getBoundingClientRect();
		const fr = fab?.getBoundingClientRect();
		const flowBanners = flow ? [...flow.querySelectorAll('.pay-reminder, .pay-banner')].filter((el) => el.getBoundingClientRect().height > 0) : [];
		let fabRowOverlap = 0;
		if (fr) {
			for (const row of document.querySelectorAll('.split-side .r')) {
				const b = row.getBoundingClientRect();
				const ox = Math.min(fr.right, b.right) - Math.max(fr.left, b.left);
				const oy = Math.min(fr.bottom, b.bottom) - Math.max(fr.top, b.top);
				if (ox > 0.5 && oy > 0.5) fabRowOverlap++;
			}
		}
		const bannersInfo = (rootEl) => rootEl ? [...rootEl.querySelectorAll('.pay-reminder, .pay-banner')].filter((el) => el.getBoundingClientRect().height > 0).map((el) => {
			const cr = el.getBoundingClientRect();
			const mr = el.querySelector('.pay-banner-muted');
			const mrHidden = !mr || getComputedStyle(mr).display === 'none' || mr.getBoundingClientRect().height === 0;
			const xb = el.querySelector('.ib') || el.querySelector('.pay-banner-chev');
			const xr = xb?.getBoundingClientRect();
			return {
				cls: el.classList.contains('pay-reminder') ? 'reminder' : (el.classList.contains('pay-pending') ? 'pending' : 'banner'),
				h: Math.round(cr.height * 10) / 10,
				mutedHidden: mrHidden,
				closeInside: xr ? (xr.right <= cr.right - 0.5 && xr.left >= cr.left + 0.5 && xr.top >= cr.top && xr.bottom <= cr.bottom) : null
			};
		}) : [];
		return {
			splitHasLadder: document.querySelector('.ph.app.split')?.classList.contains('side-ladder') ?? null,
			sideWidth: sr ? Math.round(sr.width) : null,
			mainWidth: mr ? Math.round(mr.width) : null, mainX: mr?.x,
			isDarkPh: Boolean(document.querySelector('.ph.app.split.dark')),
			fabBox: fr ? { x: Math.round(fr.x), y: Math.round(fr.y) } : null,
			fabRowOverlap,
			visibleFlowBanners: flowBanners.length,
			reminderInFlow: flow ? [...flow.querySelectorAll('.pay-reminder')].some((el) => el.getBoundingClientRect().height > 0) : false,
			lightFlagText: dock?.querySelector('.rail-banner-flag.light')?.textContent.trim() ?? null,
			moneyFlagVisible: Boolean(dock?.querySelector('.rail-banner-flag.money') && dock.querySelector('.rail-banner-flag.money').getBoundingClientRect().height > 0),
			lightFlagVisible: Boolean(dock?.querySelector('.rail-banner-flag.light') && dock.querySelector('.rail-banner-flag.light').getBoundingClientRect().height > 0),
			circlePopPresent: Boolean(circlePop),
			circlePopBg: circlePop ? getComputedStyle(circlePop).backgroundColor : null,
			circlePopBox: circlePop ? (() => { const r = circlePop.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; })() : null,
			menuPopPresent: Boolean(menuPop),
			menuPopBox: menuPop ? (() => { const r = menuPop.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; })() : null,
			menuActions: menuPop ? [...menuPop.querySelectorAll('.fab-menu-item')].map((b) => b.textContent.trim()) : [],
			menuTitle: menuPop?.querySelector('.rail-menu-title')?.textContent.trim() ?? null,
			menuAllSingleLine: menuPop ? [...menuPop.querySelectorAll('.rail-menu-title, .fab-menu-item')].every((el) => {
				const cs = getComputedStyle(el);
				return cs.whiteSpace === 'nowrap' && el.getBoundingClientRect().height < 56;
			}) : null,
			circlePopLabel: document.querySelector('.rail-circle-pop-g')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
			circlePopCardCount: circlePop ? circlePop.querySelectorAll('.circle-row-card').length : 0,
			inlineCardCount: document.querySelectorAll('.split-side .circle-row-card').length,
			bPopPresent: Boolean(bPop),
			bPopExpandedFlag: document.querySelector('.rail-banner-flag[aria-expanded="true"]')?.className ?? null,
			bPopBox: bpr ? { x: Math.round(bpr.x), y: Math.round(bpr.y), w: Math.round(bpr.width), h: Math.round(bpr.height) } : null,
			bPopText: bPop ? bPop.textContent.replace(/\\s+/g, ' ').trim() : null,
			bPopBannersCount: bPop ? bPop.querySelectorAll('.pay-reminder, .pay-banner').length : 0,
			bPopBg: bPop ? getComputedStyle(bPop).backgroundColor : null,
			moneyFlagY: dock?.querySelector('.rail-banner-flag.money') ? Math.round(dock.querySelector('.rail-banner-flag.money').getBoundingClientRect().y) : null,
			lightFlagY: dock?.querySelector('.rail-banner-flag.light') ? Math.round(dock.querySelector('.rail-banner-flag.light').getBoundingClientRect().y) : null,
			compactBannersInfo: bannersInfo(flow),
			popBannersInfo: bannersInfo(bPop),
			rejects: window.__rejects || []
		};
	})()`;

	async function waitScreen(label) {
		await until(async () => {
			return evaluate(`(() => {
				const rows = document.querySelectorAll('.split-side .r').length;
				const m = document.querySelector('.split-main');
				return location.pathname === '/circles/c1' && rows >= 4 && Boolean(m) && m.innerText.trim().length > 60;
			})()`);
		}, `ready ${label}`, 100);
		await until(() => evaluate(`Boolean(document.querySelector('.pay-reminder'))`), `reminder banner ${label}`, 50);
		await evaluate('document.fonts.ready');
		await evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
		await sleep(400);
	}

	async function shot(name, label, extraChecks) {
		const m = await evaluate(measureJs);
		const overflow = await evaluate('document.documentElement.scrollWidth > innerWidth');
		assert.equal(overflow, false, `${name}: overflowX`);
		assert.equal(m.fabRowOverlap, 0, `${name}: «+» перекрывает строки`);
		assert.deepEqual(m.rejects, [], `${name}: unhandled rejections`);
		const s = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
		const buf = Buffer.from(s.data, 'base64');
		writeFileSync(path.join(outDir, name), buf);
		let diff = null;
		const approvedPath = path.join(approvedDir, name);
		if (existsSync(approvedPath)) {
			const approved = readFileSync(approvedPath);
			const same = approved.equals(buf);
			diff = { matchesApprovedByteForByte: same };
		}
		manifest.push({ file: name, label, sha256: sha256(buf), viewport: await evaluate('({ w: innerWidth, h: innerHeight })'), comparison: diff, ...m, ...extraChecks });
		if (diff) comparison.push({ file: name, ...diff });
		console.log(`${name}: side=${m.sideWidth} dark=${m.isDarkPh} flowBanners=${m.visibleFlowBanners} bPop=${m.bPopPresent} circlePop=${m.circlePopPresent} menuPop=${m.menuPopPresent} sameAsApproved=${diff?.matchesApprovedByteForByte ?? '-'}`);
		return m;
	}

	async function moveTo(elSelector) {
		const pos = await evaluate(`(() => {
			const el = document.querySelector(${JSON.stringify(elSelector)});
			if (!el) return null;
			const b = el.getBoundingClientRect();
			return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
		})()`);
		assert.ok(pos, `Элемент не найден: ${elSelector}`);
		await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pos.x, y: pos.y });
		return pos;
	}

	async function clickAt(x, y, button = 'left') {
		await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: button === 'right' ? 2 : 1, clickCount: 1 });
		await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1 });
	}

	async function rowCenter(matchText) {
		const pos = await evaluate(`(() => {
			const r = [...document.querySelectorAll('.split-side .r')].find((el) => el.textContent.includes(${JSON.stringify(matchText)}));
			if (!r) return null;
			const b = r.getBoundingClientRect();
			return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) };
		})()`);
		assert.ok(pos, `Строка не найдена: ${matchText}`);
		return pos;
	}

	debugCapture = async () => {
		const info = await evaluate(`({ href: location.href, text: document.body.innerText.slice(0, 600), m: document.querySelector('.split-side')?.innerText.slice(0, 300) })`);
		console.error('DEBUG PAGE:', JSON.stringify(info), 'RUNTIME ERRORS:', JSON.stringify(runtimeErrors));
		const dbg = await send('Page.captureScreenshot', { format: 'png' });
		writeFileSync(path.join(outDir, 'debug-failure.png'), Buffer.from(dbg.data, 'base64'));
	};

	// ── Светлая тема: 6 кадров, повторяющих утверждённую серию banners3 в тех же размерах ──
	await evaluate(`sessionStorage.removeItem('__donateToo')`);
	await setSize(1280, 860);
	await navigate(`${base}/circles/c1`);
	await waitScreen('list 200');
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1100, y: 740 });
	await sleep(250);
	const listM = await shot('1-list-200-banners.png', 'Ступень 200 px (реализация): сверка с утверждённым кадром');
	assert.equal(listM.sideWidth, 200);
	assert.equal(listM.reminderInFlow, true);
	assert.ok(listM.visibleFlowBanners >= 3);
	for (const cb of listM.compactBannersInfo) {
		assert.equal(cb.mutedHidden, true, 'вторая строка скрыта: ' + JSON.stringify(cb));
		assert.ok(cb.h <= 40, 'однострочный баннер: ' + JSON.stringify(cb));
		assert.equal(cb.closeInside, true, 'крестик/шеврон внутри рамки: ' + JSON.stringify(cb));
	}

	// Граница ступеней: живой ресайз 1200 → 1199 с открытой карточкой (на 1199 карточка только при наведении).
	await setSize(1200, 800);
	await moveTo('.split-side .r');
	await sleep(200);
	assert.equal((await evaluate(measureJs)).circlePopPresent, false, 'на ступени 200 карточка при наведении не показывается');
	await setSize(1120, 800);
	await sleep(300);
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1000, y: 740 });
	await sleep(250);
	const railM = await shot('2-rail-76-banners.png', 'Ступень 76 px (реализация): сверка с утверждённым кадром');
	assert.equal(railM.sideWidth, 76);
	assert.equal(railM.moneyFlagVisible && railM.lightFlagVisible, true);
	assert.equal(railM.visibleFlowBanners, 0);
	assert.equal(railM.bPopPresent, false);

	await moveTo('.rail-banner-flag.money');
	await sleep(320);
	const mPop = await shot('3-rail-banner-money-pop.png', 'Рейл 76 px: панель подписки без внешней подложки (реализация)');
	assert.equal(mPop.bPopPresent && mPop.bPopBg === 'rgba(0, 0, 0, 0)', true);
	assert.ok(Math.abs(mPop.bPopBox.y - mPop.moneyFlagY) <= 20);
	assert.equal(mPop.mainX, railM.mainX, 'правая панель не сдвинулась');

	const bpr = mPop.bPopBox;
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: bpr.x + 70, y: bpr.y + Math.floor(bpr.h / 2) });
	await sleep(360);
	assert.equal((await evaluate(measureJs)).bPopPresent, true, 'переход мыши на панель сохраняет её');
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 800, y: 700 });
	await sleep(360);
	assert.equal((await evaluate(measureJs)).bPopPresent, false);

	await moveTo('.rail-banner-flag.light');
	await sleep(320);
	const lPop = await shot('4-rail-banner-light-pop.png', 'Рейл 76 px: панель лёгких баннеров без подложки (реализация)');
	assert.equal(lPop.bPopPresent && lPop.bPopBg === 'rgba(0, 0, 0, 0)', true);
	assert.ok(lPop.bPopBannersCount >= 2);
	assert.equal(lPop.circlePopPresent, false);

	const cpos = await rowCenter('Коллеги по мастерской');
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cpos.x, y: cpos.y });
	await sleep(320);
	const bothM = await shot('5-rail-card-hover-with-banners.png', 'Рейл 76 px: карточка круга при наведении (реализация)');
	assert.equal(bothM.circlePopPresent, true);
	assert.equal(bothM.bPopPresent, false);
	assert.equal(bothM.mainX, railM.mainX, 'правая панель не сдвинулась при карточке');

	await setSize(1600, 1220);
	await sleep(300);
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1400, y: 900 });
	await sleep(250);
	const fullM = await shot('6-full-list-340-banners.png', 'Ступень 340 px (реализация): сверка с утверждённым кадром');
	assert.equal(fullM.sideWidth, 340);
	assert.equal(fullM.moneyFlagVisible, false);
	assert.equal(fullM.splitHasLadder, true);

	// Пользовательский разделитель на 340 продолжает работать (240–560) и не влияет на 76/200.
	await evaluate(`localStorage.setItem('wynd:split-side-width', '420')`);
	await setSize(1600, 900);
	await navigate(`${base}/circles/c1`);
	await waitScreen('340 custom width');
	assert.equal((await evaluate(measureJs)).sideWidth, 420, 'на 340 штатная пользовательская ширина 420 сохранена');
	await setSize(1199, 900);
	await sleep(250);
	assert.equal((await evaluate(measureJs)).sideWidth, 76, 'при 1199 рейл 76 независимо от сохранённых 420');
	await setSize(1440, 900);
	await sleep(250);
	assert.equal((await evaluate(measureJs)).sideWidth, 420, 'возврат на 1440 восстанавливает пользовательские 420');
	await evaluate(`localStorage.removeItem('wynd:split-side-width')`);

	// ── Дополнительные проверки реализации на светлой теме ──
	await setSize(1120, 800);
	await sleep(300);
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1000, y: 700 });
	await sleep(250);

	// 7. Контекстное меню круга на рейле 76 — плавающая штатная карточка меню (правый клик).
	const mRow = await rowCenter('Большой семейный круг');
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mRow.x, y: mRow.y });
	await clickAt(mRow.x, mRow.y, 'right');
	await sleep(300);
	let menuM = await evaluate(measureJs);
	let menuMethod = 'right-click';
	if (!menuM.menuPopPresent) {
		menuMethod = 'long-press';
		// Если движок считает указатель не-fine — проверяем длинным нажатием.
		await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: mRow.x, y: mRow.y, button: 'left', buttons: 1, clickCount: 1 });
		await sleep(600);
		await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: mRow.x, y: mRow.y, button: 'left', buttons: 0, clickCount: 1 });
		await sleep(300);
		menuM = await evaluate(measureJs);
	}
	assert.equal(menuM.menuPopPresent, true, 'меню круга открылось на рейле');
	assert.deepEqual(menuM.menuActions, ['Закрепить', 'В группу…', 'Убрать из группы'], `пункты меню круга: ${JSON.stringify(menuM.menuActions)}`);
	assert.equal(menuM.menuAllSingleLine, true, 'заголовок и пункты меню в одну строку без переносов');
	assert.equal(menuM.inlineCardCount, 0, 'строка внутри рейла не раздута в карточку меню');
	assert.equal(menuM.circlePopPresent, false, 'при меню карточка наведения закрыта');
	await shot('7-rail-menu-pop.png', `Рейл 76 px: меню круга с пунктом «В группу…» (${menuMethod})`, { menuMethod });

	// Переход «В группу…» внутри того же поповера — кадр 16 со списком групп.
	const toGroupPos = await evaluate(`(() => {
		const b = [...document.querySelectorAll('.rail-menu-pop .fab-menu-item')].find((el) => el.textContent.trim() === 'В группу…');
		const r = b.getBoundingClientRect();
		return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
	})()`);
	await clickAt(toGroupPos.x, toGroupPos.y);
	await sleep(300);
	const pickM = await evaluate(measureJs);
	assert.equal(pickM.menuPopPresent, true, 'список групп открыт в поповере');
	assert.deepEqual(pickM.menuActions, ['Друзья и дела', 'Семья'], `список групп: ${JSON.stringify(pickM.menuActions)}`);
	assert.equal(pickM.menuAllSingleLine, true, 'пункты групп однострочные');
	assert.equal(pickM.menuTitle, 'Большой семейный круг — В группу', 'заголовок выбора группы — «Круг: имя», не путается с группой');
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1000, y: 700 });
	await sleep(120);
	await shot('16-rail-group-picker.png', 'Рейл 76 px: выбор группы после пункта «В группу…»');

	// Выбираем «Друзья и дела» — круг должен перейти из «Семьи» в «Друзья и дела», меню закрывается.
	const targetGroupPos = await evaluate(`(() => {
		const b = [...document.querySelectorAll('.rail-menu-pop .rail-menu-groups .fab-menu-item')].find((el) => el.textContent.trim() === 'Друзья и дела');
		const r = b.getBoundingClientRect();
		return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
	})()`);
	await clickAt(targetGroupPos.x, targetGroupPos.y);
	await sleep(800);
	assert.equal((await evaluate(measureJs)).menuPopPresent, false, 'после выбора группы меню закрылось');
	const groupOrderOk = await evaluate(`(() => {
		const seq = [...document.querySelectorAll('.split-side .fold, .split-side button.r')].map((el) => el.classList.contains('fold') ? 'G:' + el.textContent.trim() : 'R:' + el.textContent.trim());
		const gi = seq.findIndex((t) => t.startsWith('G:Друзья и дела'));
		const si = seq.findIndex((t) => t.startsWith('G:Семья'));
		const ci = seq.findIndex((t) => t.includes('Большой семейный круг'));
		return gi >= 0 && si > gi && ci > gi && ci < si;
	})()`);
	assert.equal(groupOrderOk, true, 'после выбора группы круг стоит внутри раздела «Друзья и дела» (мок принял PUT group)');

	// Чистая перезагрузка маршрута возвращает мок улочки к исходным группам для остальных кадров.
	await setSize(1120, 800);
	await navigate(`${base}/circles/c1`);
	await waitScreen('after pin action reload');

	// 8. Клавиатурный фокус (Tab) по аватарам рейла открывает карточку круга.
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1000, y: 700 });
	await evaluate('if (document.activeElement) document.activeElement.blur()');
	let focusFound = false;
	for (let i = 0; i < 45; i++) {
		await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
		await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 });
		await sleep(60);
		const st = await evaluate(`({ inRailRow: Boolean(document.activeElement?.matches('.split-side button.r')), fv: document.activeElement?.matches(':focus-visible') })`);
		if (st.inRailRow && st.fv) { focusFound = true; break; }
	}
	await sleep(250);
	assert.equal(focusFound, true, 'Tab довёл фокус с :focus-visible до строки круга в рейле');
	const focusM = await shot('8-rail-keyboard-focus-card.png', 'Рейл 76 px: карточка круга открыта клавиатурным фокусом (Tab)');
	assert.equal(focusM.circlePopPresent, true, 'по клавиатурному фокусу карточка видна');

	// 9. Тап/клик по плашке закрепляет панель: мышь ушла — панель остаётся; касание вне — закрывает.
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1000, y: 700 });
	await sleep(300);
	const flagPos = await evaluate(`(() => { const b = document.querySelector('.rail-banner-flag.light').getBoundingClientRect(); return { x: Math.round(b.left + b.width/2), y: Math.round(b.top + b.height/2) }; })()`);
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: flagPos.x, y: flagPos.y });
	await clickAt(flagPos.x, flagPos.y);
	await sleep(250);
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1000, y: 700 });
	await sleep(350);
	const tapM = await shot('9-rail-banner-tap-pinned.png', 'Рейл 76 px: панель баннеров, открытая кликом/тапом и закреплённая после ухода указателя');
	assert.equal(tapM.bPopPresent, true, 'закреплённая панель не закрылась при уходе мыши');
	assert.ok(tapM.bPopExpandedFlag?.includes('light'), 'aria-expanded на плашке лёгких баннеров');
	await clickAt(1000, 700);
	await sleep(250);
	assert.equal((await evaluate(measureJs)).bPopPresent, false, 'клик вне панели закрыл её');

	// Клик по аватару в рейле открывает круг (меняется id маршрута, правая панель обновляется).
	await setSize(1120, 800);
	await sleep(200);
	const rpos = await rowCenter('Дача и соседи');
	await clickAt(rpos.x, rpos.y);
	await until(async () => (await evaluate('location.pathname')) === '/circles/c2', 'клик по аватару открывает круг c2');
	assert.equal((await evaluate(measureJs)).sideWidth, 76, 'после открытия круга ступень остаётся 76');
	await navigate(`${base}/circles/c1`);
	await waitScreen('back to c1');

	// 10. Одновременные reminder + donate на ступени 200 — денежные баннеры компактные и не занимают полколонки.
	await evaluate(`sessionStorage.setItem('__donateToo', '1')`);
	await setSize(1280, 860);
	await navigate(`${base}/circles/c1`);
	await waitScreen('200 reminder+donate');
	await until(async () => (await evaluate(measureJs)).compactBannersInfo.some((b) => b.cls === 'banner'), 'donate banner visible');
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1100, y: 740 });
	await sleep(250);
	const bothMoney = await shot('10-list-200-donate-and-reminder.png', 'Ступень 200 px: одновременно подписка и сбор — оба однострочные 26 px');
	const moneyOnes = bothMoney.compactBannersInfo.filter((b) => b.cls === 'reminder' || b.text || true);
	for (const cb of bothMoney.compactBannersInfo) {
		assert.ok(cb.h <= 28, `все компактные баннеры 26 px: ${JSON.stringify(cb)}`);
		assert.equal(cb.mutedHidden, true);
		if (cb.closeInside !== null) assert.equal(cb.closeInside, true);
	}
	assert.ok(bothMoney.compactBannersInfo.length >= 4, 'reminder + donate + лёгкие баннеры все видны на 200');

	// 15. Карточка закреплённого круга на рейле показывает метку «Закреплён» (светлая тема).
	await evaluate(`sessionStorage.removeItem('__donateToo')`);
	await setSize(1120, 800);
	await navigate(`${base}/circles/c1`);
	await waitScreen('pinned card 76');
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1000, y: 700 });
	await sleep(250);
	const ppos = await rowCenter('Родители');
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: ppos.x, y: ppos.y });
	await sleep(320);
	const pinCardM = await shot('15-rail-pinned-card-hover.png', 'Рейл 76 px: карточка закреплённого круга с меткой «Закреплён» над строкой');
	assert.equal(pinCardM.circlePopPresent, true, 'карточка закреплённого круга открыта');
	assert.ok(pinCardM.circlePopLabel?.includes('Закреплён'), `метка закрепления видна: ${pinCardM.circlePopLabel}`);

	// 17–18. Ступень 200: то же упрощённое меню с «В группу…» плавающим слоем рядом с колонкой 200.
	await evaluate(`sessionStorage.removeItem('__donateToo')`);
	await setSize(1280, 860);
	await navigate(`${base}/circles/c1`);
	await waitScreen('200 menu');
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1100, y: 740 });
	await sleep(250);
	const mainX200Before = (await evaluate(measureJs)).mainX;
	const r200pos = await rowCenter('Дом и ремонт');
	await clickAt(r200pos.x, r200pos.y, 'right');
	await sleep(300);
	const menu200M = await shot('17-list-200-menu-pop.png', 'Ступень 200 px: плавающее меню круга с «В группу…» (правый клик)');
	assert.equal(menu200M.menuPopPresent, true, 'на ступени 200 меню открылось плавающим слоем');
	assert.deepEqual(menu200M.menuActions, ['Закрепить', 'В группу…'], `меню круга вне группы на 200: ${JSON.stringify(menu200M.menuActions)}`);
	assert.equal(menu200M.menuAllSingleLine, true, 'пункты меню на 200 без переносов');
	assert.equal(menu200M.inlineCardCount, 0, 'на 200 строка не превращается в сжатую карточку меню');
	assert.equal(menu200M.sideWidth, 200);
	assert.equal(menu200M.mainX, mainX200Before, 'правая панель не сдвинулась при меню');

	const toG200Pos = await evaluate(`(() => {
		const b = [...document.querySelectorAll('.rail-menu-pop .fab-menu-item')].find((el) => el.textContent.trim() === 'В группу…');
		const r = b.getBoundingClientRect();
		return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
	})()`);
	await clickAt(toG200Pos.x, toG200Pos.y);
	await sleep(300);
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1100, y: 740 });
	await sleep(120);
	const pick200M = await shot('18-list-200-group-picker.png', 'Ступень 200 px: выбор группы для круга в поповере');
	assert.deepEqual(pick200M.menuActions, ['Друзья и дела', 'Семья'], 'список групп на 200 открыт');
	assert.equal(pick200M.menuAllSingleLine, true, 'пункты групп на 200 однострочные');
	assert.equal(pick200M.menuTitle, 'Дом и ремонт — В группу', 'заголовок выбора группы на 200 — «Круг: Дом и ремонт»');
	// Закрываем без изменения, чтобы раскладка оставалась эталонной.
	await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
	await sleep(200);
	assert.equal((await evaluate(measureJs)).menuPopPresent, false, 'Esc закрывает выбор группы на 200');

	// ── Тёмная тема (prefers-color-scheme: dark) — те же ступени и состояния в тех же размерах ──
	await evaluate(`sessionStorage.removeItem('__donateToo')`);
	await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });

	await setSize(1280, 860);
	await navigate(`${base}/circles/c1`);
	await waitScreen('dark 200');
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1100, y: 740 });
	await sleep(250);
	const d200 = await shot('11-dark-list-200.png', 'Тёмная тема, ступень 200 px (1280×860)');
	assert.equal(d200.isDarkPh, true, 'тёмная тема применена (.ph.dark)');
	assert.equal(d200.sideWidth, 200);
	for (const cb of d200.compactBannersInfo) assert.ok(cb.h <= 28, 'компактный баннер в dark 26 px: ' + JSON.stringify(cb));
	const darkReminderColors = await evaluate(`(() => {
		const b = document.querySelector('.split-side .pay-reminder');
		const s = b.querySelector('.pay-banner-strong');
		return { bg: getComputedStyle(b).backgroundColor, fg: getComputedStyle(s).color };
	})()`);
	assert.equal(darkReminderColors.fg, 'rgb(239, 233, 224)', `в dark заголовок подписки светлый --ink, факт: ${JSON.stringify(darkReminderColors)}`);
	assert.notEqual(darkReminderColors.bg, 'rgb(241, 225, 218)', 'в dark подложка подписки не светлый --ct');

	await setSize(1120, 800);
	await sleep(300);
	const dpos = await rowCenter('Коллеги по мастерской');
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dpos.x, y: dpos.y });
	await sleep(320);
	const dCard = await shot('12-dark-rail-card-pop.png', 'Тёмная тема, рейл 76 px: карточка круга при наведении (1120×800)');
	assert.equal(dCard.circlePopPresent, true);
	assert.equal(dCard.circlePopBg, 'rgb(42, 38, 36)', `тёмный фон карточки круга (--card #2a2624), факт: ${dCard.circlePopBg}`);
	assert.equal(dCard.mainX, 76);

	await moveTo('.rail-banner-flag.money');
	await sleep(320);
	const dBPop = await shot('13-dark-rail-banner-pop.png', 'Тёмная тема, рейл 76 px: панель баннера подписки без внешней подложки (1120×800)');
	assert.equal(dBPop.bPopPresent && dBPop.bPopBg === 'rgba(0, 0, 0, 0)', true);
	const darkFlagColors = await evaluate(`(() => {
		const f = document.querySelector('.rail-banner-flag.money');
		return { bg: getComputedStyle(f).backgroundColor, fg: getComputedStyle(f).color };
	})()`);
	assert.equal(darkFlagColors.fg, 'rgb(239, 233, 224)', `в dark плашка Оплата светлый текст, факт: ${JSON.stringify(darkFlagColors)}`);
	assert.notEqual(darkFlagColors.bg, 'rgb(241, 225, 218)', 'в dark плашка Оплата не светлый --ct');
	const popCardBg = await evaluate(`getComputedStyle(document.querySelector('.rail-banners-pop .pay-reminder')).backgroundColor`);
	assert.equal(popCardBg, 'rgb(42, 38, 36)', `внутренний баннер в тёмной теме тёмный (--card), факт: ${popCardBg}`);

	await setSize(1600, 1220);
	await sleep(300);
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1400, y: 900 });
	await sleep(250);
	const d340 = await shot('14-dark-full-list-340.png', 'Тёмная тема, штатный список 340 px (1600×1220)');
	assert.equal(d340.sideWidth, 340);

	writeFileSync(
		path.join(outDir, 'manifest.json'),
		JSON.stringify({
			sourceCommit: execFileSync('git', ['rev-parse', 'HEAD']).toString().trim(),
			comparisonToApprovedBanners3: comparison,
			manifest,
			runtimeErrors
		}, null, 2) + '\n'
	);
	assert.equal(runtimeErrors.length, 0, `Runtime errors: ${JSON.stringify(runtimeErrors)}`);
	rmSync(path.join(outDir, 'debug-failure.png'), { force: true });
	console.log('OK');
} catch (err) {
	console.error('FAILED:', err);
	try { await debugCapture?.(); } catch (e) { console.error('debug failed:', e); }
	process.exitCode = 1;
} finally {
	try { socket?.close(); } catch {}
	edge.kill();
	await viteServer.close();
	await sleep(400);
	try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
