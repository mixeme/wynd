// C258: настоящий рендер экрана «Новый круг» (/circles/new) в headless Edge.
// Воспроизводит задержку /api/v1/circles: первый кадр снят ДО ответа списка кругов,
// второй — ПОСЛЕ ответа («Ещё 5 ваших кругов»). Меряет top кнопки «Создать и позвать»
// и карточку сервера. Сценарий 2 — вход по ?origin= на второй сервер с задержкой сети.
//
// Запуск (дважды — на эталонной копии и на ветке с правкой):
//   node scripts/render-c258-new-circle.mjs --tag before --root D:/Local/Git/wynd/dev/wynd-c258-base
//   node scripts/render-c258-new-circle.mjs --tag after --root D:/Local/Git/wynd/dev/wynd-c258-new-circle
// Обе копии используют одно окно 390×844, DPR 1, светлую тему. PNG пишутся в папку
// docs/testing/c258-new-circle-shift-2026-12-29 текущего worktree (или --out).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
	const i = args.indexOf(name);
	return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const tag = opt('--tag', 'after');
const codeRoot = path.resolve(opt('--root', fileURLToPath(new URL('../', import.meta.url))));
const scriptRoot = fileURLToPath(new URL('../', import.meta.url));
const outDir = path.resolve(opt('--out', path.join(scriptRoot, 'docs/testing/c258-new-circle-shift-2026-12-29')));
const portNum = Number(opt('--port', tag === 'before' ? '5217' : '5218'));
const base = `http://127.0.0.1:${portNum}`;
const profile = path.join(tmpdir(), `wynd-c258-${tag}-edge-${process.pid}`);
mkdirSync(outDir, { recursive: true });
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

const viteEntry = pathToFileURL(path.join(codeRoot, 'web/node_modules/vite/dist/node/index.js')).href;
const { createServer } = await import(viteEntry);
const viteServer = await createServer({
	root: path.join(codeRoot, 'web'),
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
const results = { tag, codeRoot, scenarios: {} };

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
	async function shot(name, label, extra = {}) {
		const s = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
		const buf = Buffer.from(s.data, 'base64');
		writeFileSync(path.join(outDir, name), buf);
		console.log(`${name}: saved (${(buf.length / 1024).toFixed(1)} KB)`);
		return { file: name, label, sha256: sha256(buf), viewport: { w: 390, h: 844, dpr: 1 }, ...extra };
	}
	const measureJs = `(() => {
		const card = document.querySelector('.server-card');
		const btn = [...document.querySelectorAll('button, a')].find((el) => el.textContent.trim() === 'Создать и позвать');
		const subLines = card ? [...card.querySelectorAll('.sub')].map((el) => ({ text: el.textContent, h: el.getBoundingClientRect().height })) : [];
		const cardR = card?.getBoundingClientRect();
		const btnR = btn?.getBoundingClientRect();
		return {
			buttonTop: btnR ? Math.round(btnR.top * 10) / 10 : null,
			buttonBottom: btnR ? Math.round(btnR.bottom * 10) / 10 : null,
			cardTop: cardR ? Math.round(cardR.top * 10) / 10 : null,
			cardHeight: cardR ? Math.round(cardR.height * 10) / 10 : null,
			cardText: card?.innerText || '',
			subLines,
			viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio }
		};
	})()`;

	await send('Page.enable');
	await send('Runtime.enable');
	await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
	await send('Emulation.setEmulatedMedia', {
		features: [
			{ name: 'prefers-color-scheme', value: 'light' },
			{ name: 'prefers-reduced-motion', value: 'no-preference' }
		]
	});

	await send('Page.addScriptToEvaluateOnNewDocument', {
		source: `
		window.__holdCircles = true;
		window.__heldCircles = [];
		window.__circlesResponses = {
			'wynd.mixfed.ru': { circles: [
				{ id: 'c1', name: 'Большой семейный круг', color: 'olive', status: 'active' },
				{ id: 'c2', name: 'Дача и соседи', color: 'teal', status: 'active' },
				{ id: 'c3', name: 'Ремонт', color: 'ochre', status: 'active' },
				{ id: 'c4', name: 'Школа', color: 'plum', status: 'active' },
				{ id: 'c5', name: 'Походы', color: 'sky', status: 'active' }
			], groups: [] },
			'zarya.example.org': { circles: [
				{ id: 'z1', name: 'Работа', color: 'sky', status: 'active' },
				{ id: 'z2', name: 'Соседи', color: 'teal', status: 'active' }
			], groups: [] }
		};
		window.__releaseCircles = () => {
			const list = window.__heldCircles.splice(0);
			for (const r of list) r();
			return list.length;
		};
		(() => {
			const json = (body, status = 200) => new Response(JSON.stringify(body), {
				status, headers: { 'Content-Type': 'application/json' }
			});
			const real = window.fetch.bind(window);
			window.fetch = async (input, init = {}) => {
				const url = typeof input === 'string' ? input : input.url;
				const u = new URL(url, location.href);
				if (!u.pathname.startsWith('/api/v1/')) return real(input, init);
				const p = u.pathname.slice('/api/v1'.length);
				if (p.includes('/sync')) {
					return new Response(new ReadableStream({ start() {} }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
				}
				const host = u.hostname;
				if (p === '/instance') {
					const name = host === 'zarya.example.org' ? 'У Славы' : 'Wynd';
					return json({ name, version: '0.77.4', registration_mode: 'invite', loopback: false, bootstrapped: true, code_delivery: 'mail', allow_name_erasure: false, source_url: 'https://github.com/mixeme/wynd' });
				}
				if (p === '/circles') {
					const payload = host === 'zarya.example.org' ? window.__circlesResponses['zarya.example.org'] : window.__circlesResponses['wynd.mixfed.ru'];
					if (window.__holdCircles) {
						await new Promise((resolve) => window.__heldCircles.push(resolve));
					}
					return json(payload);
				}
				if (p === '/pay/status') return json({ required: false, expired: false, pending: false, banner: null, dismissed: false, reminder: false });
				if (p === '/pending-circle-joins') return json({ circle_ids: [] });
				if ((init.method || 'GET').toUpperCase() !== 'GET') return json({ status: 'ok' });
				return json({ circles: [], posts: [], items: [], hits: [] });
			};
		})();
		`
	});

	// Сессии в IndexedDB: первый сервер Wynd (wynd.mixfed.ru), второй — zarya.example.org.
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
			const store = tx.objectStore('sessions');
			store.put({ origin: '', name: 'Wynd', email: 'anya@example.org', token: 'token-1', account_id: 'a1', signed_in_at: '2026-12-01T10:00:00Z' });
			store.put({ origin: 'https://zarya.example.org', name: 'У Славы', email: 'anya@zarya.example.org', token: 'token-2', account_id: 'a2', signed_in_at: '2026-12-01T10:00:00Z' });
			tx.oncomplete = res;
			tx.onerror = () => rej(tx.error);
		});
		db.close();
	})()`);

	// ── Сценарий 1: открытие «Нового круга» до и после ответа списка кругов ──
	await evaluate('window.__holdCircles = true; window.__heldCircles.length = 0;');
	await navigate(`${base}/circles/new`);
	try {
		await until(async () => {
			return evaluate(`(() => {
				const c = document.querySelector('.server-card');
				const btn = [...document.querySelectorAll('button, a')].find((el) => el.textContent.trim() === 'Создать и позвать');
				return Boolean(c && btn && window.__heldCircles.length >= 1);
			})()`);
		}, 'карточка сервера и запрос кругов на удержании', 150, 50);
	} catch (e) {
		console.log('DEBUG scenario1:', await evaluate(`({ url: location.href, text: document.body.innerText.slice(0, 600), held: window.__heldCircles?.length })`));
		await shot(`${tag}-debug.png`, 'debug');
		throw e;
	}
	await evaluate('document.fonts.ready');
	await sleep(700);
	const pending1 = await evaluate(measureJs);
	results.scenarios.coldPending = await shot(`${tag}-1-before-network.png`, 'Кадр 1: сеть кругов ещё не ответила — первый показ экрана', { measure: pending1 });

	await evaluate('window.__holdCircles = false; window.__releaseCircles();');
	await until(() => evaluate(`document.querySelector('.server-card')?.innerText.includes('Ещё 5 ваших кругов')`), 'появилась строка про 5 кругов', 100, 50);
	await sleep(600);
	const loaded1 = await evaluate(measureJs);
	results.scenarios.coldLoaded = await shot(`${tag}-2-after-network.png`, 'Кадр 2: пришёл ответ сервера — «Ещё 5 ваших кругов»', { measure: loaded1 });
	results.scenarios.coldButtonShiftPx = Math.round((loaded1.buttonTop - pending1.buttonTop) * 10) / 10;
	results.scenarios.coldCardHeightDeltaPx = Math.round((loaded1.cardHeight - pending1.cardHeight) * 10) / 10;

	// ── Сценарий 2: ?origin= на второй сервер при задержке сети ──
	const secondOrigin = 'https://zarya.example.org';
	await navigate(`${base}/circles`);
	await evaluate('window.__holdCircles = true; window.__heldCircles.length = 0;');
	await navigate(`${base}/circles/new?origin=${encodeURIComponent(secondOrigin)}`);
	await until(async () => {
		return evaluate(`Boolean(document.querySelector('.server-card')) && window.__heldCircles.length >= 1`);
	}, 'сценарий ?origin=: запросы на удержании', 150, 50);
	await evaluate('document.fonts.ready');
	await sleep(700);
	const pending2 = await evaluate(measureJs);
	results.scenarios.originPending = await shot(`${tag}-3-origin-before-network.png`, 'Кадр 3: переход по ?origin= на второй сервер до ответа сети', { measure: pending2 });
	await evaluate('window.__holdCircles = false; window.__releaseCircles();');
	await until(() => evaluate(`document.querySelector('.server-card')?.innerText.includes('2 круга') || document.querySelector('.server-card')?.innerText.includes('zarya.example.org') && document.querySelectorAll('.server-card .sub').length >= 2 && ![...document.querySelectorAll('.server-card .sub')].every((e) => !e.textContent.trim())`), 'сценарий ?origin=: детали загружены', 100, 50);
	await sleep(600);
	const loaded2 = await evaluate(measureJs);
	results.scenarios.originLoaded = await shot(`${tag}-4-origin-after-network.png`, 'Кадр 4: переход по ?origin= после ответа сети', { measure: loaded2 });
	results.scenarios.originButtonShiftPx = Math.round((loaded2.buttonTop - pending2.buttonTop) * 10) / 10;
	results.scenarios.originCardSubtitlePending = pending2.subLines[0]?.text ?? '';
	results.scenarios.originCardSubtitleLoaded = loaded2.subLines[0]?.text ?? '';

	results.sourceCommit = (await import('node:child_process')).execFileSync('git', ['rev-parse', 'HEAD'], { cwd: codeRoot }).toString().trim();
	results.dirtyWebSrc = (await import('node:child_process')).execFileSync('git', ['status', '--porcelain', '--', 'web/src'], { cwd: codeRoot }).toString().trim();
	results.runtimeErrors = runtimeErrors;
	writeFileSync(path.join(outDir, `geometry-${tag}.json`), JSON.stringify(results, null, 2) + '\n');
	console.log('SUMMARY', JSON.stringify({
		tag,
		coldShift: results.scenarios.coldButtonShiftPx,
		coldCardDelta: results.scenarios.coldCardHeightDeltaPx,
		originShift: results.scenarios.originButtonShiftPx,
		originSubPending: results.scenarios.originCardSubtitlePending,
		originSubLoaded: results.scenarios.originCardSubtitleLoaded,
		runtimeErrors: runtimeErrors.length
	}));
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
