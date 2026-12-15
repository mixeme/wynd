// Кадры версии оболочки в подвале «О приложении» (15.12): настоящий рендер
// Svelte-исходников этого worktree (vite 5173). Подменяет мосты до загрузки
// страницы: __wyndAndroid (Android), window.parent.go.main.App (Настольный).
// Темы через prefers-color-scheme; кадры в docs/testing/footer-version-2026-12-15.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'docs/testing/footer-version-2026-12-15');
const profile = path.join(root, 'tmp', `footer-version-${process.pid}`);
mkdirSync(output, { recursive: true });
mkdirSync(profile, { recursive: true });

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, label) {
	for (let attempt = 0; attempt < 120; attempt++) {
		if (await check()) return;
		await sleep(250);
	}
	throw new Error(`Timeout: ${label}`);
}
let socket;
const errors = [];
try {
	const portFile = path.join(profile, 'DevToolsActivePort');
	await until(() => {
		try {
			return readFileSync(portFile, 'utf8').includes('/devtools/');
		} catch {
			return false;
		}
	}, 'headless Edge');
	const [port] = readFileSync(portFile, 'utf8').trim().split(/\r?\n/);
	const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
	socket = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
	await new Promise((resolve, reject) => {
		socket.addEventListener('open', resolve, { once: true });
		socket.addEventListener('error', reject, { once: true });
	});
	let sequence = 0;
	const requests = new Map();
	socket.addEventListener('message', ({ data }) => {
		const reply = JSON.parse(data);
		if (reply.method === 'Runtime.exceptionThrown')
			errors.push(reply.params.exceptionDetails);
		const pending = requests.get(reply.id);
		if (!pending) return;
		requests.delete(reply.id);
		clearTimeout(pending.timer);
		if (reply.error) pending.reject(new Error(reply.error.message));
		else pending.resolve(reply.result);
	});
	function send(method, params = {}) {
		return new Promise((resolve, reject) => {
			const id = ++sequence;
			const timer = setTimeout(() => {
				requests.delete(id);
				reject(new Error(method));
			}, 30000);
			requests.set(id, { resolve, reject, timer });
			socket.send(JSON.stringify({ id, method, params }));
		});
	}
	async function evaluate(expression) {
		const result = await send('Runtime.evaluate', {
			expression,
			returnByValue: true,
			awaitPromise: true
		});
		assert(!result.exceptionDetails, result.exceptionDetails?.exception?.description);
		return result.result.value;
	}
	async function navigate(url) {
		const target = new URL(url).href;
		const navigation = await send('Page.navigate', { url: target });
		assert(!navigation.errorText, navigation.errorText);
		await until(async () => {
			try {
				const tree = await send('Page.getFrameTree');
				if (
					tree.frameTree.frame.url !== target ||
					(navigation.loaderId &&
						tree.frameTree.frame.loaderId !== navigation.loaderId)
				)
					return false;
				return await evaluate(
					`location.href === ${JSON.stringify(target)} && document.readyState === 'complete' && !!document.body?.textContent?.trim()`
				);
			} catch {
				return false;
			}
		}, target);
	}
	async function capture(name, width, height) {
		await evaluate('document.fonts.ready');
		await evaluate(
			`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`
		);
		await sleep(200);
		const geometry = await evaluate(`({
			width: innerWidth, height: innerHeight,
			overflow: document.documentElement.scrollWidth > innerWidth,
			footer: document.querySelector('.hint')?.textContent.trim() ?? ''
		})`);
		assert.equal(geometry.width, width);
		assert.equal(geometry.height, height);
		assert.equal(geometry.overflow, false, name);
		const shot = await send('Page.captureScreenshot', {
			format: 'png',
			captureBeyondViewport: false
		});
		const bytes = Buffer.from(shot.data, 'base64');
		writeFileSync(path.join(output, `${name}.png`), bytes);
		console.log(`${name}: ${width}x${height} · ${geometry.footer}`);
	}

	// Подмены мостов до скриптов страницы — по сценарию, как в реальности:
	// у Android есть только __wyndAndroid, у Настольного только go.main.App.
	// Сценарий выбирается параметром ?client=android|desktop.
	await send('Page.enable');
	await send('Runtime.enable');
	await send('Page.addScriptToEvaluateOnNewDocument', {
		source: `
		const client = new URLSearchParams(location.search).get('client') || 'android';
		if (client === 'android') {
			const androidStatus = {
				protocol: 1,
				capabilities: { updates: true, developmentUpdateBypass: false },
				version: '0.1.27', debug: false, development: false, immediately: false,
				state: 'idle', available: false, nextVersion: '', ready: false,
				error: '', blocked: false, installing: false, permission: false,
				done: 0, total: 0
			};
			window.__wyndAndroid = {
				onmessage: null,
				postMessage(raw) {
					const request = JSON.parse(raw);
					setTimeout(() => this.onmessage?.({ data: JSON.stringify({ id: request.id, result: androidStatus }) }), 0);
				}
			};
			window.__wyndSecrets = { postMessage() {}, onmessage: null };
		} else {
			window.parent = window;
			window.__wyndDesktop = { origin: 'https://home.example.org', embedded: true };
			window.go = {
				main: {
					App: {
						Version: async () => '0.5.28',
						CheckSelfUpdate: async () => ({ available: false })
					}
				}
			};
		}
	`
	});

	// Android: телефон 390×780, светлая и тёмная тема; подвал в «Настройках».
	for (const [theme, scheme] of [['light', 'light'], ['dark', 'dark']]) {
		await send('Emulation.setEmulatedMedia', {
			features: [{ name: 'prefers-color-scheme', value: scheme }]
		});
		await send('Emulation.setDeviceMetricsOverride', {
			width: 390,
			height: 780,
			deviceScaleFactor: 1,
			mobile: true
		});
		await navigate('http://127.0.0.1:5175/settings?client=android');
		await until(
			() =>
				evaluate(
					`document.body?.innerText.includes('приложение 0.1.27')`
				),
			`android footer ${theme}`
		);
		const both = await evaluate(
			`document.body?.innerText.includes('приложение 0.5.28')`
		);
		assert.equal(both, false, `android frame shows desktop segment: ${theme}`);
		await capture(`android-settings-${theme}`, 390, 780);
	}

	// Настольный: окно 1060×780 (две колонки, план 76), светлая и тёмная.
	for (const [theme, scheme] of [['light', 'light'], ['dark', 'dark']]) {
		await send('Emulation.setEmulatedMedia', {
			features: [{ name: 'prefers-color-scheme', value: scheme }]
		});
		await send('Emulation.setDeviceMetricsOverride', {
			width: 1060,
			height: 780,
			deviceScaleFactor: 1,
			mobile: false
		});
		await navigate('http://127.0.0.1:5175/settings?client=desktop');
		await until(
			() =>
				evaluate(
					`document.body?.innerText.includes('приложение 0.5.28')`
				),
			`desktop footer ${theme}`
		);
		const stray = await evaluate(
			`document.body?.innerText.includes('приложение 0.1.27')`
		);
		assert.equal(stray, false, `desktop frame shows android segment: ${theme}`);
		await capture(`desktop-settings-${theme}`, 1060, 780);
	}

	assert.equal(errors.length, 0, JSON.stringify(errors));
	console.log('OK');
} finally {
	try {
		socket?.close();
	} catch {}
	edge.kill();
}
