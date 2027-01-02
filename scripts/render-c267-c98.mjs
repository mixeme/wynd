// Настоящий рендер кадров решений C267 (пустая улица на ступени 76 px) и
// остатка C98 (шапка редактора при системном шрифте 1,35).
// Маршруты настоящие (/circles и /circles/c1/compose), компоненты настоящие;
// подменяется только HTTP-слой (window.fetch) и сессия в IndexedDB.
// Моделирование условий C98 — по JSON-замерам протокола phone-pending-2026-11-21-oppo:
//   Firefox 1,35: шрифты в CSS px не меняются (13,5/17), ширина вьюпорта 264, DPR 30/11 (PNG 720 px).
//   WebView 1,35: ширина 360, DPR 2, кегль полосы 13,5*1,35=18,225 px и названия 17*1,35=22,95 px.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const outDir = process.env.WYND_OUT
	? path.resolve(process.env.WYND_OUT)
	: path.join(root, 'docs/testing/c267-c98-frames-2027-01-02');
const part = process.env.WYND_PART ?? 'all'; // all | c267 | c98
const tag = process.env.WYND_TAG ?? 'base';
const portNum = Number(process.env.WYND_PORT || 5231);
const base = `http://127.0.0.1:${portNum}`;
const profile = path.join(tmpdir(), `wynd-c267-c98-edge-${process.pid}`);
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
		'about:blank'
	],
	{ windowsHide: true, stdio: 'ignore' }
);

let socket;
const runtimeErrors = [];
const manifest = [];
let measurements = {};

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
	async function setSize(width, height, dpr = 1) {
		await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });
		await sleep(250);
	}
	async function shot(file) {
		const res = await send('Page.captureScreenshot', { format: 'png' });
		const buf = Buffer.from(res.data, 'base64');
		writeFileSync(path.join(outDir, file), buf);
		manifest.push({ file, sha256: sha256(buf) });
		return sha256(buf);
	}

	await send('Page.enable');
	await send('Runtime.enable');
	await send('DOM.enable');
	await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
	await setSize(1060, 780, 1);

	await send('Page.addScriptToEvaluateOnNewDocument', {
		source: `
		window.__rejects = []; window.addEventListener('unhandledrejection', (e) => window.__rejects.push(String(e.reason?.stack || e.reason)));
		(() => {
			const allCircles = [
				{ id: 'c1', name: 'Сводка 02', color: 'olive', status: 'active', unread: 1, last_read_seq: 41, last_summary: 'Аня: итоги недели уже в журнале', last_at: '2027-01-02T09:20:00Z' },
				{ id: 'c2', name: 'Дача и соседи', color: 'teal', status: 'active', unread: 0, last_read_seq: 12, last_summary: 'Петя: ключ от калитки у Вити', last_at: '2027-01-01T18:10:00Z' }
			];
			const groups = [{ name: 'Семья', circle_ids: ['c1'] }];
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
				const isEmpty = sessionStorage.getItem('__emptyStreet') === '1';
				const circles = isEmpty ? [] : allCircles;
				if (p === '/instance') return json({ name: '127.0.0.1', version: '0.78.0', registration_mode: 'open', loopback: true, bootstrapped: true, code_delivery: 'mail' });
				if (p === '/pay/status') return json({ required: false, expired: false, pending: false, banner: null, reminder: false });
				if (p === '/circles') return json({ circles, groups: isEmpty ? [] : groups });
				if (p === '/pending-circle-joins') return json({ circle_ids: [] });
				const seg = p.split('/');
				if (seg[1] === 'circles' && seg.length === 4 && seg[3] === 'members') return json({ members: [{ identity_id: 'i1', account_id: 'a1', name: 'Аня', status: 'active' }] });
				if (seg[1] === 'circles' && seg.length === 3 && seg[2]) {
					const c = allCircles.find((x) => x.id === seg[2]) || allCircles[0];
					return json({ id: c.id, name: c.name, color: c.color, status: 'active', edit_window_sec: null, is_owner: true, can_settings: true, identity_id: 'i1', identity_name: 'Аня', has_others: true, responses_unread: 0 });
				}
				if (seg[1] === 'circles' && seg.length === 4 && seg[3] === 'feed') {
					const cid = seg[2];
					return json({ circle_id: cid, posts: [], events: [] });
				}
				if ((init.method || 'GET').toUpperCase() !== 'GET') return json({ status: 'ok', read_seq: 41 });
				return json({ circles: [], posts: [], hits: [], items: [], status: 'ok', comments: [], reactions: [], media: [] });
			};
		})();
		`
	});

	// Первый заход — создаём схему IndexedDB и кладём сессию.
	await navigate(`${base}/circles`);
	await until(async () =>
		evaluate(`indexedDB.databases().then((dbs) => dbs.some((d) => d.name === 'wynd' && (d.version || 0) >= 2))`)
	, 'app IndexedDB schema');
	const seeded = await evaluate(`(async () => {
		const db = await new Promise((res, rej) => {
			const req = indexedDB.open('wynd');
			req.onsuccess = () => res(req.result);
			req.onerror = () => rej(req.error);
		});
		if (!db.objectStoreNames.contains('sessions')) { db.close(); return 'no sessions store'; }
		await new Promise((res, rej) => {
			const tx = db.transaction('sessions', 'readwrite');
			tx.objectStore('sessions').put({
				origin: '', name: '127.0.0.1', email: 'c267@example.test',
				token: 'token-seed', account_id: 'a1', signed_in_at: '2027-01-01T10:00:00Z'
			});
			tx.oncomplete = res; tx.onerror = () => rej(tx.error);
		});
		db.close();
		return 'ok';
	})()`);
	assert.equal(seeded, 'ok');

	if (part === 'all' || part === 'c267') {
		measurements.c267 = {};
		for (const mode of ['empty', 'nonempty']) {
			await evaluate(`sessionStorage.setItem('__emptyStreet', ${mode === 'empty' ? "'1'" : "'0'"})`);
			await setSize(1060, 780, 1);
			await navigate(`${base}/circles`);
			if (mode === 'empty') {
				await until(() => evaluate(`Boolean(document.querySelector('.split-side .empty-state') || document.querySelector('.split-main .empty-state'))`), 'C267 empty state');
			} else {
				await until(() => evaluate(`document.querySelectorAll('.split-side .r').length >= 1`), 'C267 non-empty rows');
			}
			await sleep(500);
			const file = `${tag}-c267-${mode}-1060x780.png`;
			const hash = await shot(file);
			const m = await evaluate(`(() => {
				const side = document.querySelector('.split-side');
				const body = side?.querySelector('.shell-body');
				const main = document.querySelector('.split-main');
				const gear = [...side.querySelectorAll('button[aria-label="Настройки"]')].find((b) => b.getBoundingClientRect().width > 0);
				const rect = (el) => el ? { x: Math.round(el.getBoundingClientRect().x*10)/10, y: Math.round(el.getBoundingClientRect().y*10)/10, w: Math.round(el.getBoundingClientRect().width*10)/10, h: Math.round(el.getBoundingClientRect().height*10)/10 } : null;
				const gearR = gear?.getBoundingClientRect();
				const sr = side.getBoundingClientRect();
				const btn = (t) => [...document.querySelectorAll('button')].find((b) => b.getBoundingClientRect().width > 0 && b.textContent.replace(/\s+/g,' ').trim() === t);
				const b1 = btn('Новый круг'), b2 = btn('У меня есть приглашение');
				const inSide = (b) => { if (!b) return false; const r = b.getBoundingClientRect(); return r.width > 0 && r.left >= sr.left - 0.5 && r.right <= sr.right + 0.5 && r.top >= sr.top - 0.5 && r.bottom <= sr.bottom + 0.5; };
				return {
					sideWidth: sr.width,
					sideX: sr.x,
					mainX: main.getBoundingClientRect().x,
					sideScrollW: side.scrollWidth, sideClientW: side.clientWidth,
					bodyScrollH: body ? body.scrollHeight : null, bodyClientH: body ? body.clientHeight : null,
					bodyScrollW: body ? body.scrollWidth : null, bodyClientW: body ? body.clientWidth : null,
					horizOverflow: body ? body.scrollWidth > body.clientWidth + 1 : null,
					vertOverflow: body ? body.scrollHeight > body.clientHeight + 1 : null,
					gearVisible: Boolean(gearR && gearR.width > 0 && gearR.right <= sr.right),
					gearRect: gearR ? { x: Math.round(gearR.x), y: Math.round(gearR.y), w: Math.round(gearR.width), h: Math.round(gearR.height) } : null,
					newCircleBtnRect: rect(b1), inviteBtnRect: rect(b2),
					newCircleInsideSide: inSide(b1), inviteInsideSide: inSide(b2),
					mainScrollH: main.scrollHeight, mainClientH: main.clientHeight,
					emptyPaneScrollH: document.querySelector('.split-empty')?.scrollHeight ?? null,
					emptyPaneClientH: document.querySelector('.split-empty')?.clientHeight ?? null,
					mainVertOverflow: main.scrollHeight > main.clientHeight + 1,
					factsInMain: document.querySelectorAll('.split-main .street-welcome-facts .r').length,
					welcomeFactsBottom: document.querySelector('.street-welcome-facts') ? Math.round(document.querySelector('.street-welcome-facts').getBoundingClientRect().bottom*10)/10 : null,
					hasRailClass: document.querySelector('.ph.app.split')?.classList.contains('side-ladder') ?? null,
					fabVisible: Boolean(side.querySelector('.fab') && side.querySelector('.fab').getBoundingClientRect().width > 0)
				};
			})()`);
			measurements.c267[`${mode}`] = m;
			console.log(`C267 ${mode}:`, JSON.stringify(m));
		}
	}

	if (part === 'all' || part === 'c98') {
		await evaluate(`sessionStorage.setItem('__emptyStreet', '0')`);
		measurements.c98 = {};
		const conditions = [
			{ id: 'wv-normal', w: 360, h: 728, dpr: 2, zoom: false },
			{ id: 'wv-large', w: 360, h: 728, dpr: 2, zoom: true },
			{ id: 'fx-normal', w: 360, h: 672, dpr: 2, zoom: false },
			{ id: 'fx-large', w: 264, h: 492, dpr: 30 / 11, zoom: false }
		];
		for (const c of conditions) {
			await setSize(c.w, c.h, c.dpr);
			await navigate(`${base}/circles/c1/compose`);
			await until(async () => evaluate(`(() => {
				const t = document.querySelector('.cbar .top.compose-top .t');
				return Boolean(t && t.textContent.trim() === 'Сводка 02') && document.fonts.status === 'loaded';
			})()`), `compose ready ${c.id}`);
			await sleep(500);
			if (c.zoom) {
				await evaluate(`(() => {
					const top = document.querySelector('.cbar .top.compose-top');
					top.style.fontSize = '18.225px';
					top.style.lineHeight = '26.4263px';
					top.querySelector('.t').style.fontSize = '22.95px';
				})()`);
				await sleep(250);
			}
			const m = await evaluate(`(() => {
				const rect = (el) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((v) => Math.round(v*100)/100); };
				const textRect = (el) => { const r = document.createRange(); r.selectNodeContents(el); const b = r.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map((v) => Math.round(v*100)/100); };
				const bar = document.querySelector('.cbar');
				const top = document.querySelector('.cbar .top.compose-top');
				const cancel = top.querySelector('.act');
				const title = top.querySelector('.t');
				const pub = top.querySelector('.rt');
				const cr = title.getBoundingClientRect(), pr = pub.getBoundingClientRect();
				const ct = textRect(title), pt = textRect(pub);
				return {
					viewportW: innerWidth, viewportH: innerHeight, dpr: devicePixelRatio,
					bar: rect(bar), barFont: getComputedStyle(top).fontSize,
					cancelBox: rect(cancel), titleBox: rect(title), pubBox: rect(pub),
					cancelText: textRect(cancel), titleText: ct, pubText: pt,
					gapWrapperRight: Math.round((pr.left - cr.right)*100)/100,
					gapTextRight: Math.round((pt[0] - (ct[0]+ct[2]))*100)/100,
					gapTextLeft: Math.round((ct[0] - (textRect(cancel)[0]+textRect(cancel)[2]))*100)/100,
					barH: bar.getBoundingClientRect().height,
					centerOffsetY: Math.round(((cr.top + cr.height/2) - (bar.getBoundingClientRect().top + bar.getBoundingClientRect().height/2))*100)/100,
					pubOverflowRight: Math.round((pr.right - bar.getBoundingClientRect().right)*100)/100,
					titleFont: getComputedStyle(title).fontSize,
					titleBoxW: Math.round(cr.width*100)/100,
					titleScrollW: title.scrollWidth,
					titleClipped: title.scrollWidth > title.clientWidth + 1,
					pubClipped: pub.scrollWidth > pub.clientWidth + 1
				};
			})()`);
			measurements.c98[c.id] = m;
			const file = `${tag}-c98-${c.id}.png`;
			await shot(file);
			console.log(`C98 ${c.id}: gapWrap=${m.gapWrapperRight} gapText=${m.gapTextRight} barH=${m.barH} titleFont=${m.titleFont} pubRightOver=${m.pubOverflowRight}`);
		}
	}

	const manifestFile = path.join(outDir, `manifest-${tag}.json`);
	if (existsSync(manifestFile)) {
		const prev = JSON.parse(readFileSync(manifestFile, 'utf8'));
		measurements = { ...prev.measurements, ...measurements };
		const byName = new Map((prev.files || []).map((f) => [f.file, f]));
		for (const f of manifest) byName.set(f.file, f);
		manifest.length = 0;
		manifest.push(...byName.values());
	}
	writeFileSync(manifestFile, `${JSON.stringify({ tag, part, measurements, files: manifest, runtimeErrors }, null, '\t')}\n`);
	assert.equal(runtimeErrors.length, 0, `runtime errors: ${runtimeErrors.join(' | ')}`);
	console.log('DONE', tag);
} finally {
	try { socket?.close(); } catch {}
	edge.kill();
	await viteServer.close();
	try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
