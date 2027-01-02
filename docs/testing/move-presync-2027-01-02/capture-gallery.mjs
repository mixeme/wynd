import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// Usage: node capture_gallery.mjs <workshop-frontend-dir> <out-dir> <size> <scene1,scene2,...> [extraQuery]
const [feDir, outDir, size, scenesCsv, extraQuery = ''] = process.argv.slice(2);
const scenes = scenesCsv.split(',');
fs.mkdirSync(outDir, { recursive: true });

const VITE_PORT = 5281;
const CDP_PORT = 9281;
const edgeExe = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const tmpProfile = fs.mkdtempSync(path.join(process.env.TEMP || 'C:/Temp', 'edge-presync-'));

const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(VITE_PORT), '--strictPort'], {
	cwd: feDir,
	stdio: ['ignore', 'pipe', 'pipe'],
});
let viteLog = '';
vite.stdout.on('data', (d) => { viteLog += d.toString(); });
vite.stderr.on('data', (d) => { viteLog += d.toString(); });

let edge = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitHttp(url, tries = 60) {
	for (let i = 0; i < tries; i++) {
		try {
			const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
			if (r.ok || r.status < 500) return;
		} catch {}
		await sleep(300);
	}
	throw new Error('timeout waiting ' + url + '\nvite log:\n' + viteLog);
}

function killTree(child) {
	if (!child || !child.pid) return;
	try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch {}
}

try {
	await waitHttp(`http://127.0.0.1:${VITE_PORT}/gallery.html`);
	edge = spawn(edgeExe, [
		'--headless=new', '--no-proxy-server', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
		'--hide-scrollbars', '--force-device-scale-factor=1', `--remote-debugging-port=${CDP_PORT}`,
		`--user-data-dir=${tmpProfile}`, '--window-size=1200,1000', 'about:blank',
	], { stdio: 'ignore' });
	await waitHttp(`http://127.0.0.1:${CDP_PORT}/json/version`);

	const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
	const page = targets.find((t) => t.type === 'page');
	const ws = new WebSocket(page.webSocketDebuggerUrl);
	await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

	let seq = 0;
	const pending = new Map();
	ws.onmessage = (ev) => {
		const m = JSON.parse(ev.data);
		if (m.method === 'Runtime.exceptionThrown') console.log('PAGE EXCEPTION:', JSON.stringify(m.params.exceptionDetails).slice(0, 500));
		if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning')) console.log('CONSOLE', m.params.type, JSON.stringify(m.params.args).slice(0, 400));
		if (m.method === 'Network.responseReceived' && m.params.response.status >= 400) console.log('HTTP ERR', m.params.response.status, m.params.response.url);
		if (m.method === 'Network.loadingFailed') console.log('LOAD FAIL', JSON.stringify(m.params).slice(0, 400));
		if (m.id && pending.has(m.id)) {
			const { res, rej } = pending.get(m.id);
			pending.delete(m.id);
			if (m.error) rej(new Error(JSON.stringify(m.error)));
			else res(m.result);
		}
	};
	const send = (method, params = {}) => new Promise((res, rej) => {
		const id = ++seq;
		pending.set(id, { res, rej });
		ws.send(JSON.stringify({ id, method, params }));
	});

	await send('Page.enable');
	await send('Network.enable');
	await send('Runtime.enable');
	await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 1000, deviceScaleFactor: 1, mobile: false });

	for (const scene of scenes) {
		const url = `http://127.0.0.1:${VITE_PORT}/gallery.html?size=${size}&scene=${scene}${extraQuery}`;
		await send('Page.navigate', { url });
		let prevH2 = '';
		let stableCount = 0;
		for (let i = 0; i < 50; i++) {
			await sleep(200);
			const r = await send('Runtime.evaluate', {
				returnByValue: true,
				expression: `(() => { const f = document.getElementById('frame'); const h = f && f.querySelector('h2'); const links = f && f.querySelectorAll('h2').length; return h && links ? h.textContent.trim() + '|' + f.innerHTML.length : ''; })()`,
			});
			const sig = r.result.value || '';
			if (sig && sig === prevH2) {
				stableCount++;
				if (stableCount >= 3) break;
			} else {
				stableCount = 0;
				prevH2 = sig;
			}
		}
		const boxRes = await send('Runtime.evaluate', {
			returnByValue: true,
			expression: `(() => { const b = document.getElementById('frame').getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height }; })()`,
		});
		const box = boxRes.result.value;
		const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 1 } });
		const outFile = path.join(outDir, `${scene}.png`);
		fs.writeFileSync(outFile, Buffer.from(shot.data, 'base64'));
		const footRes = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => { const f = document.getElementById('frame').getBoundingClientRect(); const m = document.getElementById('frame').querySelector('main.ins-body'); const bs = [...document.getElementById('frame').querySelectorAll('button')].filter(b => b.textContent.trim() === 'Переехать'); return { mainClientH: m && m.clientHeight, mainScrollH: m && m.scrollHeight, mainBottom: m && m.getBoundingClientRect().bottom, mainPadBottom: m && getComputedStyle(m).paddingBottom, btnBottom: bs.length ? bs[0].getBoundingClientRect().bottom : null, frameBottom: f.bottom }; })()` });
		console.log('saved', outFile, Math.round(box.width) + 'x' + Math.round(box.height), 'h2:', prevH2, 'foot:', JSON.stringify(footRes.result.value));
	}
	ws.close();
} finally {
	killTree(edge);
	killTree(vite);
	try { fs.rmSync(tmpProfile, { recursive: true, force: true }); } catch {}
}
