// Настоящий рендер двух подписей карточки «Загружаем» (C253, решение владельца
// 30.12 11:21 «Её надо писать по-разному там, где есть фоновая загрузка и где её нет»).
// Флаг фоновой загрузки ставится до скриптов страницы тем же путём, что ставит
// мост: `window.__wyndReviveBackground = true` (нативный загрузчик / окно в трее)
// против отсутствия флага (PWA / браузер / окно без трея).
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'docs/testing/c253-space-return-2026-12-29');
const profile = path.join(root, 'tmp', `c253-upload-copy-${process.pid}`);
const archivePath = path.join(profile, 'family-3gb.wynd');
const port = Number(process.env.WYND_RENDER_PORT ?? 5227);
const base = `http://127.0.0.1:${port}`;
const WIDTH = 390;
const HEIGHT = 844;
const GiB = 1024 ** 3;

const CRC_TABLE = (() => {
	const table = new Int32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c;
	}
	return table;
})();
function crc32(buf) {
	let c = -1;
	for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
	return (c ^ -1) >>> 0;
}
function zipStore(entries) {
	const parts = [];
	const central = [];
	let offset = 0;
	for (const [name, data] of entries) {
		const nameBuf = Buffer.from(name, 'utf8');
		const crc = crc32(data);
		const lh = Buffer.alloc(30);
		lh.writeUInt32LE(0x04034b50, 0);
		lh.writeUInt16LE(20, 4);
		lh.writeUInt32LE(crc, 14);
		lh.writeUInt32LE(data.length, 18);
		lh.writeUInt32LE(data.length, 22);
		lh.writeUInt16LE(nameBuf.length, 26);
		parts.push(lh, nameBuf, data);
		const cd = Buffer.alloc(46);
		cd.writeUInt32LE(0x02014b50, 0);
		cd.writeUInt16LE(20, 4);
		cd.writeUInt16LE(20, 6);
		cd.writeUInt32LE(crc, 16);
		cd.writeUInt32LE(data.length, 20);
		cd.writeUInt32LE(data.length, 24);
		cd.writeUInt16LE(nameBuf.length, 28);
		cd.writeUInt32LE(offset, 42);
		central.push(cd, nameBuf);
		offset += 30 + nameBuf.length + data.length;
	}
	const cdBuf = Buffer.concat(central);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(entries.length, 8);
	eocd.writeUInt16LE(entries.length, 10);
	eocd.writeUInt32LE(cdBuf.length, 12);
	eocd.writeUInt32LE(offset, 16);
	return Buffer.concat([...parts, cdBuf, eocd]);
}

const BLOB_COUNT = 6;
const DECLARED_BLOB = 512 * 1024 * 1024;
const TOTAL_BYTES = BLOB_COUNT * DECLARED_BLOB;
const SHAS = Array.from({ length: BLOB_COUNT }, (_, i) => String(i + 1).padStart(64, 'b'));
const tables = {
	circles: {
		columns: ['id', 'owner_account_id', 'name', 'color', 'text_bytes', 'archive_all'],
		rows: [['c1', 'a1', 'Семья', 'terracotta', 0, 1]]
	},
	accounts: {
		columns: ['id', 'email'],
		rows: [
			['a1', 'anya@example.org'],
			['a2', 'bob@example.org']
		]
	},
	identities: {
		columns: ['id', 'account_id'],
		rows: [
			['i1', 'a1'],
			['i2', 'a2']
		]
	},
	identity_names: {
		columns: ['identity_id', 'name', 'effective_at'],
		rows: [
			['i1', 'Аня', '2026-01-01T00:00:00Z'],
			['i2', 'Боб', '2026-01-01T00:00:00Z']
		]
	},
	memberships: {
		columns: ['account_id', 'identity_id', 'status'],
		rows: [
			['a1', 'i1', 'active'],
			['a2', 'i2', 'active']
		]
	},
	posts: {
		columns: ['id', 'entry_date', 'deleted'],
		rows: Array.from({ length: 248 }, (_, i) => [`p${i}`, '2026-11-01', 0])
	},
	blobs: {
		columns: ['id', 'sha256', 'size_bytes', 'mime_type', 'original_filename'],
		rows: SHAS.map((sha, i) => [`b${i}`, sha, DECLARED_BLOB, 'image/jpeg', `photo-${i}.jpg`])
	}
};
const manifest = {
	format: 'wynd-circle',
	format_version: 3,
	schema_version: 7,
	wynd_version: '0.77.4',
	server: 'https://home.example.org',
	circle_id: 'c1',
	circle_name: 'Семья',
	snapshot_at: '2026-12-24T12:00:00Z',
	posts: 248,
	tables: Object.keys(tables)
};
const entries = [['manifest.json', Buffer.from(JSON.stringify(manifest))]];
for (const [name, table] of Object.entries(tables)) {
	entries.push([`data/${name}.json`, Buffer.from(JSON.stringify(table))]);
}
for (let i = 0; i < BLOB_COUNT; i++) {
	entries.push([`media/b${i}.jpg`, Buffer.alloc(64 * 1024, i + 1)]);
}

mkdirSync(output, { recursive: true });
mkdirSync(profile, { recursive: true });
writeFileSync(archivePath, zipStore(entries));

const vite = spawn(
	process.execPath,
	[
		path.join(root, 'web/node_modules/vite/bin/vite.js'),
		'--host',
		'127.0.0.1',
		'--port',
		String(port),
		'--strictPort'
	],
	{ cwd: path.join(root, 'web'), stdio: 'ignore', windowsHide: true }
);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, label, attempts = 240) {
	for (let i = 0; i < attempts; i++) {
		if (await check()) return;
		await sleep(250);
	}
	throw new Error(`Timeout: ${label}`);
}

let edge;
let socket;
let cdpPort = 0;
const errors = [];
const metrics = {};
try {
	await until(async () => {
		try {
			return (await fetch(`${base}/settings/servers/accept`)).ok;
		} catch {
			return false;
		}
	}, 'vite dev');

	edge = spawn(
		process.env.WYND_EDGE ??
			'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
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
	const portFile = path.join(profile, 'DevToolsActivePort');
	await until(() => {
		try {
			return readFileSync(portFile, 'utf8').includes('/devtools/');
		} catch {
			return false;
		}
	}, 'headless Edge');
	[cdpPort] = readFileSync(portFile, 'utf8').trim().split(/\r?\n/).map(Number);
	const targets = await fetch(`http://127.0.0.1:${cdpPort}/json/list`).then((r) => r.json());
	socket = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
	await new Promise((resolve, reject) => {
		socket.addEventListener('open', resolve, { once: true });
		socket.addEventListener('error', reject, { once: true });
	});
	let sequence = 0;
	const requests = new Map();
	socket.addEventListener('message', ({ data }) => {
		const reply = JSON.parse(data);
		if (reply.method === 'Runtime.exceptionThrown') errors.push(reply.params.exceptionDetails);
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
			}, 60000);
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
		assert(
			!result.exceptionDetails,
			result.exceptionDetails?.exception?.description || result.exceptionDetails?.text
		);
		return result.result.value;
	}
	async function navigate(url) {
		const target = new URL(url).href;
		const navigation = await send('Page.navigate', { url: target });
		assert(!navigation.errorText, navigation.errorText);
		await until(async () => {
			try {
				const tree = await send('Page.getFrameTree');
				if (tree.frameTree.frame.url !== target) return false;
				return await evaluate(
					`location.href === ${JSON.stringify(target)} && document.readyState === 'complete'`
				);
			} catch {
				return false;
			}
		}, target);
	}
	async function capture(name, extra = {}) {
		await evaluate('document.fonts.ready');
		await evaluate(
			`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`
		);
		await sleep(300);
		const geometry = await evaluate(`(() => {
			const rect = (el) => el ? (r => ({ top: +r.top.toFixed(1), left: +r.left.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1) }))(el.getBoundingClientRect()) : null;
			return {
				width: innerWidth, height: innerHeight,
				overflow: document.documentElement.scrollWidth > innerWidth,
				serverCard: rect(document.querySelector('button.server-card')),
				statusCardsCount: document.querySelectorAll('.status-card').length,
				cards: [...document.querySelectorAll('.task-card')].map(el => {
					const rr = rect(el);
					return {
						rect: rr,
						fitsInViewport: rr.top + rr.height <= innerHeight,
						pill: el.querySelector('.task-pill')?.textContent.trim() ?? '',
						kind: el.querySelector('.task-kind')?.textContent.trim() ?? '',
						title: el.querySelector('.task-name')?.textContent.trim() ?? '',
						text: el.querySelector('.task-text')?.textContent.trim() ?? '',
						extraText: el.querySelector('.task-extra')?.textContent.replace(/\\s+/g, ' ').trim() ?? '',
						extraRowButtons: [...el.querySelectorAll('.task-extra .row2')].map(b => ({ tag: b.tagName, text: b.textContent.replace(/\\s+/g, ' ').trim() })),
						hintInExtra: el.querySelector('.task-extra .hint')?.textContent.trim() ?? '',
						buttons: [...el.querySelectorAll('.task-foot button')].map(b => b.textContent.trim()),
						hasMeter: !!el.querySelector('.meter u'),
						emptyExtra: !!el.querySelector('.task-extra') && !el.querySelector('.task-extra')?.textContent.trim(),
						emptyFoot: !!el.querySelector('.task-foot') && el.querySelectorAll('.task-foot button').length === 0
					};
				}),
				fileChangeCount: window.__filePicks ?? 0,
				spaAlive: window.__spaMarker ?? null,
				doneBlobs: Object.values(JSON.parse(sessionStorage.getItem('bytes-by-sha') || '{}')).filter(n => n >= ${DECLARED_BLOB}).length,
				scrollHeight: document.documentElement.scrollHeight,
				url: location.href
			};
		})()`);
		assert.equal(geometry.width, WIDTH);
		assert.equal(geometry.height, HEIGHT);
		assert.equal(geometry.overflow, false, `${name}: горизонтальный переполнение`);
		for (const c of geometry.cards) {
			assert.equal(c.emptyExtra, false, `${name}: пустой task-extra`);
			assert.equal(c.emptyFoot, false, `${name}: пустой task-foot`);
		}
		Object.assign(geometry, extra);
		const shot = await send('Page.captureScreenshot', {
			format: 'png',
			captureBeyondViewport: false
		});
		const png = Buffer.from(shot.data, 'base64');
		writeFileSync(path.join(output, `${name}.png`), png);
		geometry.sha256 = createHash('sha256').update(png).digest('hex');
		metrics[name] = geometry;
		console.log(`${name}: ${geometry.cards.map((c) => `${c.title} [${c.pill}]`).join(' | ')}`);
	}

	async function clickRow(text) {
		await evaluate(`(() => {
			const el = [...document.querySelectorAll('.row2')].find(e => e.textContent.includes(${JSON.stringify(text)}));
			if (!el) throw new Error('row not found: ${text}');
			el.click();
		})()`);
	}
	async function clickButton(text) {
		await evaluate(`(() => {
			const b = [...document.querySelectorAll('button')].find(el => el.textContent.trim() === ${JSON.stringify(text)});
			if (!b) throw new Error('button not found: ${text}');
			b.click();
		})()`);
	}
	async function pickArchive() {
		const { root: docRoot } = await send('DOM.getDocument', { depth: -1 });
		const { nodeId } = await send('DOM.querySelector', {
			nodeId: docRoot.nodeId,
			selector: 'input[type=file]'
		});
		assert.ok(nodeId, 'file input');
		await send('DOM.setFileInputFiles', { nodeId, files: [archivePath] });
	}
	async function spaEnterAccept() {
		await clickRow('Принять круг');
		await until(
			() =>
				evaluate(
					`location.pathname === '/settings/servers/accept' && !!document.querySelector('button.server-card')`
				),
			'SPA enter accept'
		);
	}

	await send('Page.enable');
	await send('Runtime.enable');
	await send('DOM.enable');
	await send('Emulation.setEmulatedMedia', {
		features: [{ name: 'prefers-color-scheme', value: 'light' }]
	});
	await send('Emulation.setDeviceMetricsOverride', {
		width: WIDTH,
		height: HEIGHT,
		deviceScaleFactor: 2,
		mobile: true
	});
	await send('Page.addScriptToEvaluateOnNewDocument', {
		source: `
			(() => {
				if (window.__mockInstalled) return;
				window.__mockInstalled = true;
				// Флаг фоновой загрузки нативного загрузчика (C253): ставится до скриптов страницы.
				if (sessionStorage.getItem('mock-bg-upload') === '1') {
					window.__wyndReviveBackground = true;
				}
				const SHAS = ${JSON.stringify(SHAS)};
				const DECLARED = ${DECLARED_BLOB};
				const GiB = 1024 ** 3;
				const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
				const real = window.fetch.bind(window);
				const readJson = (k, fallback) => JSON.parse(sessionStorage.getItem(k) || JSON.stringify(fallback));
				const writeJson = (k, v) => sessionStorage.setItem(k, JSON.stringify(v));
				document.addEventListener('change', (e) => {
					if (e.target && e.target.matches && e.target.matches('input[type=file]')) {
						window.__filePicks = (window.__filePicks || 0) + 1;
					}
				}, true);
				const completedCount = () => Object.values(readJson('bytes-by-sha', {})).filter(n => n >= DECLARED).length;
				const uploadedBlobs = () => {
					const bytes = readJson('bytes-by-sha', {});
					const blobs = {};
					SHAS.forEach((sha, i) => { if ((bytes[sha] || 0) >= DECLARED) blobs[sha] = 'srv-blob-' + i; });
					return blobs;
				};
				window.fetch = async (input, init = {}) => {
					const url = typeof input === 'string' ? input : input.url;
					const u = new URL(url, location.href);
					if (!u.pathname.startsWith('/api/v1/')) return real(input, init);
					const p = u.pathname.slice('/api/v1'.length);
					const method = (init.method || 'GET').toUpperCase();
					if (p === '/instance') return json({ name: 'Семейный сервер', registration_mode: 'invite', source_url: 'https://github.com/mixeme/wynd', allow_name_erasure: true });
					if (p === '/circles' && method === 'GET') return json({ circles: [] });
					if (p === '/moves/incoming' && method === 'GET') return json({ move: null });
					if (p === '/revive/room' && method === 'GET') {
						const room = 8 * GiB;
						return json({ room_bytes: room, disk_bytes: 40 * GiB, fits: true, limit: 'quota' });
					}
					if (p === '/revive/invitable' && method === 'POST') return json({ invitable: 1 });
					if (p === '/revive/tasks' && method === 'GET') return json({ tasks: readJson('revive-tasks', []) });
					if (p === '/revive/tasks' && method === 'POST') {
						const body = JSON.parse(String(init.body || '{}'));
						const task = {
							id: 'rt-copy-1',
							status: 'uploading',
							circle_name: body.circle_name,
							circle_color: body.circle_color || 'terracotta',
							total_bytes: body.total_bytes || ${TOTAL_BYTES},
							uploaded_bytes: 0,
							created_at: '2026-12-30T06:05:00Z'
						};
						writeJson('revive-tasks', [task]);
						return json(task, 201);
					}
					if (p === '/revive/blobs' && method === 'POST') return json({ blobs: uploadedBlobs() });
					if (p === '/uploads' && method === 'POST') {
						const n = Number(sessionStorage.getItem('up-counter') || '0');
						sessionStorage.setItem('up-counter', String(n + 1));
						const body = JSON.parse(String(init.body || '{}'));
						const idx = Number(String(body.filename || '').replace('photo-', '').replace('.jpg', ''));
						const sessions = readJson('up-sessions', {});
						sessions['up-' + n] = idx;
						writeJson('up-sessions', sessions);
						return json({ id: 'up-' + n }, 201);
					}
					if (p.startsWith('/uploads/') && method === 'PUT') {
						while (sessionStorage.getItem('hold-upload') === '1' && completedCount() >= Number(sessionStorage.getItem('target-blobs') || '2')) {
							await new Promise(r => setTimeout(r, 80));
						}
						await new Promise(r => setTimeout(r, 380));
						const id = p.split('/')[2];
						const idx = readJson('up-sessions', {})[id];
						const bytes = readJson('bytes-by-sha', {});
						if (idx !== undefined) {
							bytes[SHAS[idx]] = DECLARED;
							writeJson('bytes-by-sha', bytes);
						}
						return json({ received_bytes: DECLARED });
					}
					if (p.startsWith('/uploads/') && method === 'POST' && p.endsWith('/complete')) {
						const id = p.split('/')[2];
						const idx = readJson('up-sessions', {})[id];
						return json({ id: 'srv-blob-' + (idx ?? 0) });
					}
					return json({ error: 'unknown', path: p }, 404);
				};
			})();
		`
	});

	// Сессия в IndexedDB.
	await navigate(`${base}/settings/servers/accept`);
	await until(() => evaluate(`/принять круг/i.test(document.body.innerText)`), 'initial accept');
	await evaluate(`(async () => {
		const db = await new Promise((res, rej) => { const r = indexedDB.open('wynd'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
		await new Promise((res, rej) => {
			const tx = db.transaction('sessions', 'readwrite');
			tx.objectStore('sessions').put({ origin: '', name: 'Семейный сервер', email: 'anya@example.org', token: 'token', account_id: 'a1', signed_in_at: '2026-12-20T10:00:00Z' });
			tx.oncomplete = res; tx.onerror = () => rej(tx.error);
		});
		db.close();
	})()`);

	async function runUploadScenario(hasBg, fileName) {
		await evaluate(`(() => {
			sessionStorage.setItem('mock-bg-upload', ${hasBg ? "'1'" : "'0'"});
			sessionStorage.setItem('hold-upload', '1');
			sessionStorage.setItem('target-blobs', '2');
			sessionStorage.setItem('bytes-by-sha', '{}');
			sessionStorage.setItem('up-counter', '0');
			sessionStorage.setItem('up-sessions', '{}');
			sessionStorage.setItem('revive-tasks', '[]');
		})()`);
		await navigate(`${base}/settings/servers`);
		await until(
			() => evaluate(`[...document.querySelectorAll('.row2')].some(e => e.textContent.includes('Принять круг'))`),
			'servers list'
		);
		await spaEnterAccept();
		await clickRow('Оживить из архива');
		await pickArchive();
		await until(
			() => evaluate(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Оживить круг')`),
			'review revive button'
		);
		await clickButton('Оживить круг');
		await until(
			() => evaluate(`(() => { const c = [...document.querySelectorAll('.task-card')].find(el => el.querySelector('.task-pill')?.textContent.trim() === 'Загружаем'); return !!c && c.textContent.includes('1,0 ГБ из 3,0 ГБ'); })()`),
			'uploading card at 1.0 of 3.0 GB',
			80
		);
		await capture(fileName, { backgroundMode: hasBg });
		const card = metrics[fileName].cards[0];
		assert.equal(metrics[fileName].fileChangeCount, 1);
		assert.equal(metrics[fileName].cards.length, 1);
		assert.equal(metrics[fileName].statusCardsCount, 0);
		assert.equal(card.buttons.length, 0);
		if (hasBg) {
			assert.ok(card.text.includes('Приложение можно закрыть — загрузка продолжится.'), card.text);
			assert.ok(!card.text.includes('не закрывайте'), card.text);
		} else {
			assert.ok(card.text.includes('Можно перейти на другой экран, но не закрывайте приложение — загрузка прервётся.'), card.text);
			assert.ok(!card.text.includes('Приложение можно закрыть'), card.text);
		}
		assert.ok(card.fitsInViewport, 'карточка целиком в экране 844');
	}

	await runUploadScenario(true, 'up-bg-yes');
	await runUploadScenario(false, 'up-bg-no');

	writeFileSync(
		path.join(output, 'metrics-upload-copy.json'),
		JSON.stringify(metrics, null, 2)
	);
	assert.equal(errors.length, 0, JSON.stringify(errors));
	console.log('MODE=upload-copy OK');
} catch (err) {
	try {
		if (socket) console.error('PAGE TEXT:', await evaluate('document.body.innerText.slice(0, 1500)'));
	} catch {}
	throw err;
} finally {
	try {
		socket?.close();
	} catch {}
	try {
		if (cdpPort) {
			const ver = await fetch(`http://127.0.0.1:${cdpPort}/json/version`).then((r) => r.json());
			const bws = new WebSocket(ver.webSocketDebuggerUrl);
			await new Promise((resolve) => {
				const t = setTimeout(resolve, 2000);
				bws.addEventListener('open', () =>
					bws.send(JSON.stringify({ id: 1, method: 'Browser.close' }))
				);
				bws.addEventListener('close', () => {
					clearTimeout(t);
					resolve();
				});
			});
		}
	} catch {}
	await sleep(1000);
	if (edge?.pid)
		spawnSync('taskkill', ['/PID', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
	if (vite.pid)
		spawnSync('taskkill', ['/PID', String(vite.pid), '/T', '/F'], { stdio: 'ignore' });
	await sleep(1000);
	try {
		if (existsSync(profile))
			rmSync(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 });
	} catch (cleanupErr) {
		console.warn('profile cleanup warning:', cleanupErr.message);
	}
}
