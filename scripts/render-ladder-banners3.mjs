// Кадры плана 89 с баннерами разной важности на компактных ступенях лестницы.
// Настоящий маршрут /circles/c1, настоящие PayStreetBanner / NewsBanner / CircleRow.
// Vite поднимается программно (createServer) в этом же процессе.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const outDir = path.join(root, 'docs/testing/compact-ladder-banners3-2026-12-28');
const portNum = Number(process.env.WYND_PORT || 5206);
const base = process.env.WYND_BASE ?? `http://127.0.0.1:${portNum}`;
const profile = path.join(tmpdir(), `wynd-ladder-banners-edge-${process.pid}`);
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
				if (p === '/pay/status') return json({
					required: true,
					expires_at: '2027-01-15T12:00:00Z',
					expired: false,
					pending: false,
					requisites: 'Реквизиты сервера',
					has_requisites: true,
					banner: null,
					dismissed: false,
					reminder: true,
					reminder_days_left: 18
				});
				if (p === '/circles') return json({ circles, groups });
				if (p === '/pending-circle-joins') return json({ circle_ids: [] });
				const seg = p.split('/');
				if (seg[1] === 'circles' && seg.length === 4 && seg[3] === 'members') return json({ members: [{ identity_id: 'i1', account_id: 'a1', name: 'Аня', status: 'active' }, { identity_id: 'i2', account_id: 'a2', name: 'Михаил', status: 'active' }] });
				if (seg[1] === 'circles' && seg.length === 3 && seg[2]) {
					const c = circles.find((x) => x.id === seg[2]) || circles[1];
					return json({ id: c.id, name: c.name, color: c.color, status: 'active', edit_window_sec: null, is_owner: true, can_settings: true, identity_id: 'i1', identity_name: 'Аня', has_others: true, responses_unread: 0 });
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
		return {
			sideWidth: sr ? Math.round(sr.width) : null,
			mainWidth: mr ? Math.round(mr.width) : null, mainX: mr?.x,
			fabBox: fr ? { x: Math.round(fr.x), y: Math.round(fr.y) } : null,
			fabRowOverlap,
			visibleFlowBanners: flowBanners.length,
			reminderInFlow: flow ? [...flow.querySelectorAll('.pay-reminder')].some((el) => el.getBoundingClientRect().height > 0) : false,
			lightFlagText: dock?.querySelector('.rail-banner-flag.light')?.textContent.trim() ?? null,
			moneyFlagVisible: Boolean(dock?.querySelector('.rail-banner-flag.money') && dock.querySelector('.rail-banner-flag.money').getBoundingClientRect().height > 0),
			lightFlagVisible: Boolean(dock?.querySelector('.rail-banner-flag.light') && dock.querySelector('.rail-banner-flag.light').getBoundingClientRect().height > 0),
			circlePopPresent: Boolean(circlePop),
			bPopPresent: Boolean(bPop),
			bPopBox: bpr ? { x: Math.round(bpr.x), y: Math.round(bpr.y), w: Math.round(bpr.width), h: Math.round(bpr.height) } : null,
			bPopText: bPop ? bPop.textContent.replace(/\\s+/g, ' ').trim() : null,
			bPopBannersCount: bPop ? bPop.querySelectorAll('.pay-reminder, .pay-banner').length : 0,
			bPopBg: bPop ? getComputedStyle(bPop).backgroundColor : null,
			moneyFlagY: dock?.querySelector('.rail-banner-flag.money') ? Math.round(dock.querySelector('.rail-banner-flag.money').getBoundingClientRect().y) : null,
			lightFlagY: dock?.querySelector('.rail-banner-flag.light') ? Math.round(dock.querySelector('.rail-banner-flag.light').getBoundingClientRect().y) : null,
			compactBannersInfo: flow ? [...flow.querySelectorAll('.pay-reminder, .pay-banner')].filter((el) => el.getBoundingClientRect().height > 0).map((el) => {
				const cr = el.getBoundingClientRect();
				const mr = el.querySelector('.pay-banner-muted');
				const mrHidden = !mr || getComputedStyle(mr).display === 'none' || mr.getBoundingClientRect().height === 0;
				const xb = el.querySelector('.ib') || el.querySelector('.pay-banner-chev');
				const xr = xb?.getBoundingClientRect();
				return {
					h: Math.round(cr.height * 10) / 10,
					mutedHidden: mrHidden,
					closeInside: xr ? (xr.right <= cr.right - 0.5 && xr.left >= cr.left + 0.5 && xr.top >= cr.top && xr.bottom <= cr.bottom) : null
				};
			}) : []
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

	async function shot(name, label) {
		const m = await evaluate(measureJs);
		const overflow = await evaluate('document.documentElement.scrollWidth > innerWidth');
		assert.equal(overflow, false, `${name}: overflowX`);
		assert.equal(m.fabRowOverlap, 0, `${name}: «+» перекрывает строки`);
		const s = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
		const buf = Buffer.from(s.data, 'base64');
		writeFileSync(path.join(outDir, name), buf);
		manifest.push({ file: name, label, sha256: sha256(buf), viewport: await evaluate('({ w: innerWidth, h: innerHeight })'), ...m });
		console.log(`${name}: side=${m.sideWidth} flowBanners=${m.visibleFlowBanners} moneyFlag=${m.moneyFlagVisible} lightFlag=${m.lightFlagText} bPop=${m.bPopPresent} circlePop=${m.circlePopPresent}`);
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

	// Ступень списка 200: снимаем первой (окно 1280x860 — «+» ниже списка).
	await setSize(1280, 860);
	await navigate(`${base}/circles/c1`);
	await waitScreen('list 200');
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1100, y: 740 });
	await sleep(250);
	const listM = await shot('1-list-200-banners.png', 'Ступень 200 px: баннер подписки выделен, лёгкие баннеры компактны');
	assert.equal(listM.sideWidth, 200);
	assert.equal(listM.reminderInFlow, true, 'на ступени 200 баннер подписки виден');
	assert.ok(listM.visibleFlowBanners >= 3, `на ступени 200 видны важный и лёгкие баннеры (${listM.visibleFlowBanners})`);
	assert.equal(listM.moneyFlagVisible, false, 'плашки рейла на ступени 200 скрыты');
	for (const cb of listM.compactBannersInfo) {
		assert.equal(cb.mutedHidden, true, 'вторая строка у компактного баннера скрыта: ' + JSON.stringify(cb));
		assert.ok(cb.h <= 40, 'компактный баннер однострочный (высота ≤40): ' + JSON.stringify(cb));
		assert.equal(cb.closeInside, true, 'второй элемент (крестик/шеврон) внутри рамки баннера: ' + JSON.stringify(cb));
	}

	// Нижняя ступень — рейл 76: меняем ширину окна живьём без перезагрузки.
	await setSize(1120, 800);
	await sleep(300);
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1000, y: 740 });
	await sleep(250);
	const railM = await shot('2-rail-76-banners.png', 'Ступень 76 px: плашки «Оплата» и «Ещё N» показывают присутствие баннеров');
	assert.equal(railM.sideWidth, 76);
	assert.equal(railM.moneyFlagVisible, true, 'на рейле видна акцентная плашка «Оплата»');
	assert.equal(railM.lightFlagVisible, true, 'на рейле видна плашка лёгких баннеров «Ещё N»');
	assert.equal(railM.visibleFlowBanners, 0, 'развёрнутые баннеры в потоке на рейле скрыты');
	assert.equal(railM.bPopPresent, false);

	// Наведение на «Оплата» — панель с полным баннером подписки.
	await moveTo('.rail-banner-flag.money');
	await sleep(320);
	const mPop = await shot('3-rail-banner-money-pop.png', 'Рейл 76 px: наведение на «Оплата» открывает полный баннер подписки');
	assert.equal(mPop.bPopPresent, true, 'панель баннера подписки открыта');
	assert.equal(mPop.bPopBg, 'rgba(0, 0, 0, 0)', 'у всплывающего баннера нет внешней подложки');
	assert.ok(mPop.bPopText.includes('Подписка до 15 января 2027'), `текст подписки: ${mPop.bPopText}`);
	assert.ok(mPop.bPopText.includes('Через 18 дней круги закроются'), `текст срока: ${mPop.bPopText}`);
	assert.equal(mPop.mainX, railM.mainX, 'правая панель не сдвинулась');
	assert.equal(mPop.sideWidth, 76, 'рейл не расширился');
	assert.ok(mPop.moneyFlagY !== null && Math.abs(mPop.bPopBox.y - mPop.moneyFlagY) <= 20, 'панель стоит ровно на уровне плашки Оплата: popY=' + mPop.bPopBox.y + ' flagY=' + mPop.moneyFlagY);

	// Проверка интерактивности: мышь переходит с плашки внутрь панели и панель не исчезает.
	const bpr = mPop.bPopBox;
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: bpr.x + 70, y: bpr.y + Math.floor(bpr.h / 2) });
	await sleep(360);
	assert.equal((await evaluate(measureJs)).bPopPresent, true, 'панель остаётся открытой, когда мышь над самой панелью');
	// Уход с панели закрывает её.
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 800, y: 700 });
	await sleep(360);
	assert.equal((await evaluate(measureJs)).bPopPresent, false, 'после ухода с панели она закрылась');

	// Наведение на «Ещё N» — панель с лёгкими баннерами в полном виде.
	await moveTo('.rail-banner-flag.light');
	await sleep(320);
	const lPop = await shot('4-rail-banner-light-pop.png', 'Рейл 76 px: наведение на «Ещё» открывает информационные баннеры');
	assert.equal(lPop.bPopPresent, true);
	assert.equal(lPop.bPopBg, 'rgba(0, 0, 0, 0)', 'у панели лёгких баннеров нет внешней подложки');
	assert.ok(lPop.bPopText.includes('Что нового?'), `в лёгкой панели «Что нового?»: ${lPop.bPopText}`);
	assert.ok(lPop.bPopBannersCount >= 2, `лёгких баннеров в панели ≥2: ${lPop.bPopBannersCount}`);
	assert.equal(lPop.circlePopPresent, false, 'карточка круга при этом закрыта');
	assert.ok(lPop.lightFlagY !== null && Math.abs(lPop.bPopBox.y - lPop.lightFlagY) <= 24, 'панель стоит ровно на уровне плашки Ещё: popY=' + lPop.bPopBox.y + ' flagY=' + lPop.lightFlagY);

	// Совместимость: наведение на аватар круга закрывает панель баннеров и открывает карточку круга.
	const cpos = await rowCenter('Коллеги по мастерской');
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cpos.x, y: cpos.y });
	await sleep(320);
	const bothM = await shot('5-rail-card-hover-with-banners.png', 'Рейл 76 px: карточка круга работает рядом с индикаторами баннеров, без наложения всплывающих окон');
	assert.equal(bothM.circlePopPresent, true);
	assert.equal(bothM.bPopPresent, false, 'панель баннеров закрылась при наведении на круг');
	assert.equal(bothM.moneyFlagVisible && bothM.lightFlagVisible, true, 'плашки баннеров остаются на месте');

	// Верхняя ступень — штатный список 340 со всеми баннерами.
	await setSize(1600, 1220);
	await sleep(300);
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1400, y: 900 });
	await sleep(250);
	const fullM = await shot('6-full-list-340-banners.png', 'Ступень 340 px (основа, окно 1600×1220): баннеры в штатном виде');
	assert.equal(fullM.sideWidth, 340);
	assert.equal(fullM.reminderInFlow, true);
	assert.equal(fullM.moneyFlagVisible, false, 'индикаторы рейла на ступени 340 скрыты');

	writeFileSync(
		path.join(outDir, 'manifest.json'),
		JSON.stringify({ sourceCommit: execFileSync('git', ['rev-parse', 'HEAD']).toString().trim(), manifest, runtimeErrors }, null, 2) + '\n'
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
