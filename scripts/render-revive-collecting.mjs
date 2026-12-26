// Кадры экрана «Оживить круг»: состояние «Сервер собирает круг» между
// загрузкой файлов и итогом (25.12). Настоящий рендер Svelte-исходников
// этого worktree (vite 5196), headless Edge + CDP.
//
// Сценарий: настоящий файл .wynd (собран здесь же, формат 3, схема 7),
// настоящий выбор файла через DOM.setFileInputFiles, дальше сервер
// подменён: fetch отвечает как /api/v1. Загрузка файлов идёт медленно,
// POST /revive — нарочно долго, чтобы кадр «Сервер собирает круг» было
// что снять.
//
// Кадры: docs/testing/revive-collecting-2026-12-25/
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'docs/testing/revive-collecting-2026-12-25');
const profile = path.join(root, 'tmp', `revive-collecting-${process.pid}`);
const archivePath = path.join(profile, 'family.wynd');
const base = process.env.WYND_BASE ?? 'http://127.0.0.1:5196';
const WIDTH = 390;
const HEIGHT = 844;

// ── Файл архива: настоящий ZIP (stored), разметка 3, схема 7 ──────────────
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
const BLOB_SIZE = 512 * 1024;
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
		rows: Array.from({ length: 12 }, (_, i) => [`p${i}`, '2026-11-01', 0])
	},
	blobs: {
		columns: ['id', 'sha256', 'size_bytes', 'mime_type', 'original_filename'],
		rows: Array.from({ length: BLOB_COUNT }, (_, i) => [
			`b${i}`,
			String(i).padStart(64, 'a'),
			BLOB_SIZE,
			'image/jpeg',
			`photo-${i}.jpg`
		])
	}
};
const manifest = {
	format: 'wynd-circle',
	format_version: 3,
	schema_version: 7,
	wynd_version: '0.77.2',
	server: 'https://home.example.org',
	circle_id: 'c1',
	circle_name: 'Семья',
	snapshot_at: '2026-11-02T12:00:00Z',
	posts: 12,
	tables: Object.keys(tables)
};
const entries = [['manifest.json', Buffer.from(JSON.stringify(manifest))]];
for (const [name, table] of Object.entries(tables)) {
	entries.push([`data/${name}.json`, Buffer.from(JSON.stringify(table))]);
}
for (let i = 0; i < BLOB_COUNT; i++) {
	entries.push([`media/b${i}.jpg`, Buffer.alloc(BLOB_SIZE, i + 1)]);
}

mkdirSync(output, { recursive: true });
mkdirSync(profile, { recursive: true });
writeFileSync(archivePath, zipStore(entries));

// ── Headless Edge ─────────────────────────────────────────────────────────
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
async function until(check, label, attempts = 240) {
	for (let i = 0; i < attempts; i++) {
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
				if (tree.frameTree.frame.url !== target) return false;
				return await evaluate(
					`location.href === ${JSON.stringify(target)} && document.readyState === 'complete'`
				);
			} catch {
				return false;
			}
		}, target);
	}
	async function capture(name) {
		await evaluate('document.fonts.ready');
		await evaluate(
			`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`
		);
		await sleep(250);
		const geometry = await evaluate(`({
			width: innerWidth, height: innerHeight,
			overflow: document.documentElement.scrollWidth > innerWidth,
			title: document.querySelector('.h1s, .bar .t, h1')?.textContent.trim() ?? '',
			text: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 200)
		})`);
		assert.equal(geometry.width, WIDTH);
		assert.equal(geometry.height, HEIGHT);
		assert.equal(geometry.overflow, false, name);
		const shot = await send('Page.captureScreenshot', {
			format: 'png',
			captureBeyondViewport: false
		});
		writeFileSync(path.join(output, `${name}.png`), Buffer.from(shot.data, 'base64'));
		console.log(`${name}: ${geometry.width}x${geometry.height} · ${geometry.text}`);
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

	// Сервер подменён на уровне fetch: ответы как у /api/v1, загрузка файлов
	// медленная (кадр «Загружаем круг»), POST /revive долгий (кадр «Сервер
	// собирает круг»).
	await send('Page.addScriptToEvaluateOnNewDocument', {
		source: `
		(() => {
			const json = (body, status = 200) => new Response(JSON.stringify(body), {
				status, headers: { 'Content-Type': 'application/json' }
			});
			const real = window.fetch.bind(window);
			const received = new Map();
			window.fetch = async (input, init = {}) => {
				const url = typeof input === 'string' ? input : input.url;
				const u = new URL(url, location.href);
				if (!u.pathname.startsWith('/api/v1/')) return real(input, init);
				const p = u.pathname.slice('/api/v1'.length);
				const method = (init.method || 'GET').toUpperCase();
				if (p === '/instance') return json({
					name: 'Семейный сервер', registration_mode: 'invite',
					source_url: 'https://github.com/mixeme/wynd', allow_name_erasure: true
				});
				if (p === '/revive/room') return json({
					room_bytes: 8589934592, disk_bytes: 8589934592, fits: true, limit: 'quota'
				});
				if (p === '/revive/invitable') return json({ invitable: 1 });
				if (p === '/revive/blobs') return json({ blobs: {} });
				if (p === '/uploads' && method === 'POST') return json({ id: 'up-' + Math.random().toString(36).slice(2) }, 201);
				if (p.startsWith('/uploads/') && method === 'PUT') {
					const id = p.split('/')[2];
					const size = (init.body?.byteLength ?? init.body?.length ?? 0);
					await new Promise((r) => setTimeout(r, 900));
					received.set(id, size);
					return json({ received_bytes: size });
				}
				if (p.startsWith('/uploads/') && p.endsWith('/complete')) {
					return json({ id: 'srv-' + p.split('/')[2] });
				}
				if (p === '/revive' && method === 'POST') {
					await new Promise((r) => setTimeout(r, 6000));
					return json({
						circle_id: 'new-circle', posts: 12, names: 2,
						bytes: ${BLOB_COUNT * BLOB_SIZE}, verified: true,
						invited: 1, not_joined: 1, already_here: 0
					}, 201);
				}
				return json({ error: 'unknown' }, 404);
			};
		})();
		`
	});

	// 1. Первый заход: приложение создаёт базу.
	await navigate(`${base}/settings/servers/accept`);
	await until(
		() => evaluate(`/принять круг/i.test(document.body.innerText)`),
		'accept screen'
	);

	// 2. Сессия участника: иначе экран не знает почту и спросит «это вы?».
	await evaluate(`(async () => {
		const db = await new Promise((res, rej) => {
			const r = indexedDB.open('wynd', 4);
			r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
		});
		await new Promise((res, rej) => {
			const tx = db.transaction('sessions', 'readwrite');
			tx.objectStore('sessions').put({
				origin: '', name: 'Семейный сервер', email: 'anya@example.org',
				token: 'token', account_id: 'a1', signed_in_at: new Date().toISOString()
			});
			tx.oncomplete = res; tx.onerror = () => rej(tx.error);
		});
		db.close();
		return 'seeded';
	})()`);

	// 3. Перезагрузка с сессией и выбор настоящего файла архива.
	await navigate(`${base}/settings/servers/accept`);
	await until(
		() => evaluate(`/оживить из архива/i.test(document.body.innerText)`),
		'accept screen with session'
	);
	const { root: docRoot } = await send('DOM.getDocument', { depth: -1 });
	const { nodeId } = await send('DOM.querySelector', {
		nodeId: docRoot.nodeId,
		selector: 'input[type=file]'
	});
	assert.ok(nodeId, 'file input');
	await send('DOM.setFileInputFiles', { nodeId, files: [archivePath] });
	await until(
		() => evaluate(`/оживить круг/i.test(document.body.innerText)`),
		'review step'
	);
	await capture('1-review');

	// 4. Оживление: загрузка файлов (медленная) — кадр «Загружаем круг».
	const clicked = await evaluate(`(() => {
		const b = [...document.querySelectorAll('button')].find((el) => el.textContent.trim() === 'Оживить круг');
		if (!b) return 'no-revive-button';
		b.click();
		return 'clicked';
	})()`);
	console.log('click:', clicked);
	await sleep(2000);
	console.log('after click:', await evaluate(`document.body.innerText.replace(/\s+/g, ' ').slice(0, 300)`));
	await until(
		() => evaluate(`/загружаем круг/i.test(document.body.innerText)`),
		'upload step',
		40
	);
	await sleep(1500);
	await capture('2-upload');

	// 5. Файлы на сервере, сервер собирает круг — новый кадр.
	await until(
		() => evaluate(`/сервер собирает круг/i.test(document.body.innerText)`),
		'collecting step'
	);
	await capture('3-collecting');

	// 6. Итог.
	await until(
		() => evaluate(`/круг на месте/i.test(document.body.innerText)`),
		'done step',
		400
	);
	await capture('4-done');

	assert.equal(errors.length, 0, JSON.stringify(errors));
	console.log('OK');
} finally {
	try {
		socket?.close();
	} catch {}
	edge.kill();
}
