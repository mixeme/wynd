// Чистые кадры плана 89 (лестница списка кругов и карточка круга на рейле).
// Настоящий маршрут /circles/c1 с CirclesSplitLayout, StreetLayout и CircleRow.
// Vite поднимается программно в этом же процессе (createServer) — без внешнего node.exe.
// Серверные ответы подменены на уровне fetch, сессия засеяна в IndexedDB.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const outDir = path.join(root, 'docs/testing/compact-ladder-clean-2026-12-28');
const portNum = Number(process.env.WYND_PORT || 5203);
const base = process.env.WYND_BASE ?? `http://127.0.0.1:${portNum}`;
const profile = path.join(tmpdir(), `wynd-ladder-clean-edge-${process.pid}`);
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
const boundaryChecks = [];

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
	await setSize(1120, 800);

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
				if (p === '/pay/status') return json({ required: false, expires_at: null, expired: false, pending: false, requisites: '', has_requisites: false, banner: null, dismissed: false, reminder: false });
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
		const pop = document.querySelector('.rail-circle-pop');
		const fab = document.querySelector('.split-side .fab');
		const pr = pop?.getBoundingClientRect();
		const fr = fab?.getBoundingClientRect();
		const sr = side?.getBoundingClientRect();
		const mr = main?.getBoundingClientRect();
		const sqs = [...document.querySelectorAll('.split-side .r .sq')].map((el) => {
			const b = el.getBoundingClientRect();
			return { x: Math.round(b.x * 10) / 10, w: Math.round(b.width), cx: Math.round((b.x + b.width / 2) * 10) / 10 };
		});
		let fabRowOverlap = 0;
		if (fr) {
			for (const row of document.querySelectorAll('.split-side .r')) {
				const b = row.getBoundingClientRect();
				const ox = Math.min(fr.right, b.right) - Math.max(fr.left, b.left);
				const oy = Math.min(fr.bottom, b.bottom) - Math.max(fr.top, b.top);
				if (ox > 0.5 && oy > 0.5) fabRowOverlap++;
			}
		}
		const divs = [...document.querySelectorAll('.split-side .lab, .split-side .fold')]
			.filter((el) => getComputedStyle(el).display !== 'none')
			.map((el) => {
				const b = el.getBoundingClientRect();
				return { cls: el.classList.contains('fold') ? 'fold' : 'lab', x: Math.round(b.x * 10) / 10, y: Math.round(b.y * 10) / 10, w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10 };
			});
		return {
			splitPresent: Boolean(document.querySelector('.split')),
			sideWidth: sr ? Math.round(sr.width) : null, sideX: sr?.x,
			mainWidth: mr ? Math.round(mr.width) : null, mainX: mr?.x,
			rows: document.querySelectorAll('.split-side .r').length,
			fabBox: fr ? { x: Math.round(fr.x), y: Math.round(fr.y), w: Math.round(fr.width), h: Math.round(fr.height) } : null,
			fabRowOverlap,
			avatarCenters: [...new Set(sqs.map((s) => s.cx))],
			dividers: divs,
			popPresent: Boolean(pop),
			popBox: pr ? { x: Math.round(pr.x), y: Math.round(pr.y), w: Math.round(pr.width), h: Math.round(pr.height) } : null,
			popText: pop ? pop.textContent.replace(/\\s+/g, ' ').trim() : null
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
		await evaluate('document.fonts.ready');
		await evaluate('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
		await sleep(400);
	}

	async function shot(name, label, checkRail = false) {
		const m = await evaluate(measureJs);
		const overflow = await evaluate('document.documentElement.scrollWidth > innerWidth');
		assert.equal(overflow, false, `${name}: overflowX`);
		assert.equal(m.fabRowOverlap, 0, `${name}: кнопка «+» перекрывает строки кругов (${m.fabRowOverlap})`);
		if (checkRail) {
			assert.ok(m.dividers.length >= 3, `${name}: разделители рейла есть`);
			for (const d of m.dividers) {
				assert.ok(d.w === 24 && d.h === 2, `${name}: разделитель не 24x2: ${JSON.stringify(d)}`);
				assert.equal(d.x, m.dividers[0].x, `${name}: разделители по разному x (не по центру): ${JSON.stringify(d)}`);
			}
			for (const cx of m.avatarCenters) {
				assert.ok(Math.abs(cx - 38) <= 0.5, `${name}: аватар не по центру рейла 76 (центр должен быть 38): ${cx}`);
			}
		}
		const s = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
		const buf = Buffer.from(s.data, 'base64');
		writeFileSync(path.join(outDir, name), buf);
		manifest.push({ file: name, label, sha256: sha256(buf), viewport: await evaluate('({ w: innerWidth, h: innerHeight })'), ...m });
		console.log(`${name}: side=${m.sideWidth} main=${m.mainWidth} mainX=${m.mainX} fab=${JSON.stringify(m.fabBox)} overlap=${m.fabRowOverlap} avCx=${JSON.stringify(m.avatarCenters)} divX=${m.dividers[0]?.x} pop=${m.popPresent ? JSON.stringify(m.popBox) : 'no'}`);
		return m;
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
		const info = await evaluate(`({ href: location.href, text: document.body.innerText.slice(0, 600), rows: document.querySelectorAll('.split-side .r').length })`);
		console.error('DEBUG PAGE:', JSON.stringify(info), 'RUNTIME ERRORS:', JSON.stringify(runtimeErrors), 'REJECTS:', JSON.stringify(await evaluate('window.__rejects || []')));
		const dbg = await send('Page.captureScreenshot', { format: 'png' });
		writeFileSync(path.join(outDir, 'debug-failure.png'), Buffer.from(dbg.data, 'base64'));
	};

	await navigate(`${base}/circles/c1`);
	await waitScreen('start');

	// 1. Нижняя ступень: окно 1120 px — рейл 76 без наведения.
	await setSize(1120, 800);
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1000, y: 740 });
	await sleep(250);
	const railM = await shot('1-rail-76-at-1120.png', 'Лестница, нижняя ступень: окно 1120 px — рейл 76 px', true);
	assert.equal(railM.sideWidth, 76, 'при 1120 колонка 76 px');
	assert.equal(railM.mainX, 76, 'правая панель начинается с x=76');
	assert.equal(railM.popPresent, false, 'без наведения карточки нет');

	// 2. Наведение на «Коллеги по мастерской» — карточка круга, рейл остаётся 76.
	const c4pos = await rowCenter('Коллеги по мастерской');
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c4pos.x, y: c4pos.y });
	await sleep(350);
	const cardM = await shot('2-rail-card-hover.png', 'Лестница, рейл 76 px: наведение показывает карточку круга, колонка не раскрывается', true);
	assert.equal(cardM.sideWidth, 76, 'при наведении рейл остаётся 76 px');
	assert.equal(cardM.mainX, railM.mainX, 'правая панель не сдвигается при появлении карточки');
	assert.equal(cardM.popPresent, true, 'карточка круга показана');
	assert.ok(cardM.popText.includes('Коллеги по мастерской'), 'в карточке полное имя круга');
	assert.ok(cardM.popText.includes('Друзья и дела'), 'в карточке название группы');
	assert.ok(cardM.popText.includes('Саша: инструменты уже в шкафу'), 'в карточке превью последней записи');
	assert.ok(cardM.popBox.x >= 80 && cardM.popBox.x + cardM.popBox.w <= 1120, 'карточка не наезжает на рейл и вписана по ширине');
	assert.ok(cardM.popBox.y >= 0 && cardM.popBox.y + cardM.popBox.h <= 800, 'карточка вписана по высоте');

	// 3. Переход на другой круг — «Дача и соседи» группы «Семья».
	const c2pos = await rowCenter('Дача и соседи');
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c2pos.x, y: c2pos.y });
	await sleep(300);
	const card2M = await shot('3-rail-card-family.png', 'Лестница, рейл 76 px: карточка круга из группы «Семья» под указателем', true);
	assert.equal(card2M.sideWidth, 76);
	assert.ok(card2M.popText.includes('Дача и соседи') && card2M.popText.includes('Семья'), 'карточка переключилась на «Дача и соседи» группы «Семья»');

	// Уход мыши с рейла — карточка исчезает.
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 700 });
	await sleep(250);
	assert.equal((await evaluate(measureJs)).popPresent, false, 'после ухода мыши с рейла карточка скрыта');

	// 4. Средняя ступень: окно 1280 px — список 200 px автоматически.
	await setSize(1280, 800);
	await sleep(250);
	const listM = await shot('4-list-200-at-1280.png', 'Лестница, средняя ступень: окно 1280 px — компактный список 200 px');
	assert.equal(listM.sideWidth, 200, 'при 1280 колонка 200 px');
	assert.equal(listM.mainX, 200, 'правая панель начинается с x=200');
	assert.equal(listM.popPresent, false, 'на ступени 200 карточки наведения нет');

	// 5. Верхняя ступень: окно 1600 x 1120 — штатный список 340 px без наложения плавающего «+» на строки.
	await setSize(1600, 1120);
	await sleep(250);
	const fullM = await shot('5-full-list-340-at-1600.png', 'Лестница, верхняя ступень: окно 1600×1120 — штатный список 340 px');
	assert.equal(fullM.sideWidth, 340, 'при 1600 колонка 340 px');
	assert.equal(fullM.mainX, 340, 'правая панель начинается с x=340');

	// Границы лестницы.
	for (const w of [1059, 1060, 1199, 1200, 1439, 1440]) {
		await setSize(w, 800);
		await sleep(200);
		const m = await evaluate(measureJs);
		boundaryChecks.push({ windowWidth: w, splitPresent: m.splitPresent, sideWidth: m.sideWidth, mainX: m.mainX, mainWidth: m.mainWidth });
	}
	const b = (w) => boundaryChecks.find((x) => x.windowWidth === w);
	assert.equal(b(1059).splitPresent, false, '1059 px — одноколоночный режим');
	assert.equal(b(1060).sideWidth, 76, '1060 px — начало рейла 76');
	assert.equal(b(1199).sideWidth, 76, '1199 px — рейл 76');
	assert.equal(b(1200).sideWidth, 200, '1200 px — список 200');
	assert.equal(b(1439).sideWidth, 200, '1439 px — список 200');
	assert.equal(b(1440).sideWidth, 340, '1440 px — полный список 340');

	// На ступени 200 наведение на строку НЕ открывает карточку.
	await setSize(1280, 800);
	await sleep(200);
	const p200 = await rowCenter('Походы выходного дня');
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p200.x, y: p200.y });
	await sleep(250);
	assert.equal((await evaluate(measureJs)).popPresent, false, 'на ступени 200 px hover-карточка не показывается');

	writeFileSync(
		path.join(outDir, 'manifest.json'),
		JSON.stringify({ sourceCommit: execFileSync('git', ['rev-parse', 'HEAD']).toString().trim(), manifest, boundaryChecks, runtimeErrors }, null, 2) + '\n'
	);
	assert.equal(runtimeErrors.length, 0, `Runtime.exceptionThrown: ${JSON.stringify(runtimeErrors)}`);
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
