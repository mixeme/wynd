// Кадры прототипа плана 89 (компактный список кругов на новой базе) —
// настоящий маршрут /circles/c1 с настоящими CirclesSplitLayout, StreetLayout
// и лентой круга. Серверные ответы подменены на уровне fetch, сессия засеяна
// в IndexedDB. Размер окна 1200x800, DPR 1, светлая тема.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const outDir = path.join(root, 'docs/testing/compact-circles-2026-12-28');
const base = process.env.WYND_BASE ?? 'http://127.0.0.1:5201';
const profile = path.join(tmpdir(), `wynd-compact-side-edge-${process.pid}`);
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

const vite = spawn(
	process.execPath,
	['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5201', '--strictPort'],
	{ cwd: path.join(root, 'web'), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
);
let viteLog = '';
vite.stdout.on('data', (d) => { viteLog += d.toString(); });
vite.stderr.on('data', (d) => { viteLog += d.toString(); });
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
	await until(() => fetch(`${base}/`).then((r) => r.ok), 'vite dev 5201');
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

	await send('Page.enable');
	await send('Runtime.enable');
	await send('DOM.enable');
	await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
	await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });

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
				// p вида /circles/<id>[/<sub>] — сегменты: ['', 'circles', id, sub]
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

	// Первый заход: открываем /circles (гейт сам зовёт loadSessions и создаёт БД
	// приложения со всеми хранилищами), затем сеем сессию с origin '' (тот же хост).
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
		const sr = side?.getBoundingClientRect();
		const mr = main?.getBoundingClientRect();
		return {
			sideWidth: sr?.width, sideX: sr?.x,
			mainWidth: mr?.width, mainX: mr?.x,
			rows: document.querySelectorAll('.split-side .r').length,
			hovered: side?.matches(':hover'),
			foldedCount: [...document.querySelectorAll('.split-side .fold')].length,
			text: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 220)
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

	async function shot(name, label) {
		const m = await evaluate(measureJs);
		const overflow = await evaluate('document.documentElement.scrollWidth > innerWidth');
		assert.equal(overflow, false, `${name}: overflowX`);
		const s = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
		const buf = Buffer.from(s.data, 'base64');
		writeFileSync(path.join(outDir, name), buf);
		manifest.push({ file: name, label, sha256: sha256(buf), width: 1200, height: 800, ...m });
		console.log(`${name}: side=${m.sideWidth} main=${m.mainWidth} mainX=${m.mainX} rows=${m.rows} hover=${m.hovered} | ${m.text.slice(0, 90)}`);
		return m;
	}

	debugCapture = async () => {
		const info = await evaluate(`({ href: location.href, text: document.body.innerText.slice(0, 600), rows: document.querySelectorAll('.split-side .r').length, mainText: document.querySelector('.split-main')?.innerText.slice(0, 200) })`);
		console.error('DEBUG PAGE:', JSON.stringify(info), 'RUNTIME ERRORS:', JSON.stringify(runtimeErrors), 'REJECTS:', JSON.stringify(await evaluate('window.__rejects || []')));
		const dbg = await send('Page.captureScreenshot', { format: 'png' });
		writeFileSync(path.join(outDir, 'debug-failure.png'), Buffer.from(dbg.data, 'base64'));
	};

	// 1. Текущее состояние (основа): колонка 340 px.
	await navigate(`${base}/circles/c1`);
	await waitScreen('baseline');
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1150, y: 720 });
	const baseM = await shot('1-current-list-340.png', 'Текущий вид: список 340 px (основа main)');

	// 2. Вариант А: компактный список 200 px с именами и группами.
	await navigate(`${base}/circles/c1?compact=list`);
	await waitScreen('compact-list');
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1150, y: 720 });
	const listM = await shot('2-compact-list-200.png', 'Вариант А: компактный список 200 px с именами и группами');

	// 3–4. Вариант Б: рейл 76 px и раскрытие при наведении в 340 px поверх правой панели.
	await navigate(`${base}/circles/c1?compact=rail`);
	await waitScreen('compact-rail');
	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1100, y: 720 });
	await sleep(300);
	const railM = await shot('3-compact-rail-76.png', 'Вариант Б: узкий рейл 76 px (без наведения)');
	assert.equal(Math.round(railM.sideWidth), 76, 'рейл должен быть 76 px');

	await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 38, y: 320 });
	await sleep(300);
	const railHoverM = await shot('4-compact-rail-hover-340.png', 'Вариант Б: наведение — список 340 px поверх правой панели');
	assert.equal(Math.round(railHoverM.sideWidth), 340, 'при наведении список должен раскрываться до 340 px');
	assert.equal(railHoverM.mainX, railM.mainX, 'правая панель не должна сдвигаться при раскрытии рейла');

	assert.ok(Math.round(listM.sideWidth) === 200, `вариант А ширина 200, получено ${listM.sideWidth}`);
	assert.equal(Math.round(baseM.sideWidth), 340, 'основа 340 px');

	writeFileSync(
		path.join(outDir, 'manifest.json'),
		JSON.stringify({ sourceCommit: execFileSync('git', ['rev-parse', 'HEAD']).toString().trim(), manifest, runtimeErrors }, null, 2) + '\n'
	);
	assert.equal(runtimeErrors.length, 0, `Runtime.exceptionThrown: ${JSON.stringify(runtimeErrors)}`);
	console.log('OK');
} catch (err) {
	console.error('FAILED:', err);
	console.error('VITE LOG TAIL:', viteLog.slice(-4000));
	try { await debugCapture?.(); } catch (e) { console.error('debug failed:', e); }
} finally {
	try { socket?.close(); } catch {}
	edge.kill();
	vite.kill();
	await sleep(400);
	try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
