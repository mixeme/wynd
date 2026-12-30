// Настоящий рендер второй итерации единой карточки задачи принятия круга (C253).
// Что проверяется вживую:
// 1) «Место попросили» держит выбранный архив в модуле; когда администратор даёт
//    место, загрузка стартует САМА, без повторного выбора файла (счётчик
//    window.__filePicks на change input[type=file] остаётся равным 1 от начала до
//    конца). Уход SPA-«Назад» на «Серверы» и возврат не требуют файла.
// 2) Карточка «Готово» содержит полный состав утверждённого итога «Круг на месте»
//    (7.33 / 7.34 и вариант C51 «Все уже на этом сервере»): сверку с числом имён,
//    строку приглашений, напоминание о почте и кнопку «Открыть круг».
// 3) Кнопка «Выбрать архив» на «Место дали» показывается только как запасной путь
//    после полного перезапуска самого приложения (Page.navigate).
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'docs/testing/c253-space-return-2026-12-29');
const profile = path.join(root, 'tmp', `c253-vc-${process.pid}`);
const archivePath = path.join(profile, 'family-3gb.wynd');
const port = Number(process.env.WYND_RENDER_PORT ?? 5226);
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
				const SHAS = ${JSON.stringify(SHAS)};
				const DECLARED = ${DECLARED_BLOB};
				const GiB = 1024 ** 3;
				const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
				const real = window.fetch.bind(window);
				const readJson = (k, fallback) => JSON.parse(sessionStorage.getItem(k) || JSON.stringify(fallback));
				const writeJson = (k, v) => sessionStorage.setItem(k, JSON.stringify(v));
				if (sessionStorage.getItem('mock-init') !== '1') {
					sessionStorage.setItem('mock-init', '1');
					sessionStorage.setItem('room-limit', String(GiB));
				}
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
				const currentTasks = () => {
					const bytes = readJson('bytes-by-sha', {});
					const done = sessionStorage.getItem('collect-done') === '1';
					const variant = sessionStorage.getItem('done-variant') || 'not-invited';
					return readJson('revive-tasks', []).map(t => {
						const copy = { ...t };
						if (copy.status === 'uploading') {
							copy.uploaded_bytes = SHAS.reduce((n, sha) => n + Math.min(DECLARED, bytes[sha] || 0), 0);
						}
						if (copy.status === 'collecting' && done) {
							copy.status = 'done';
							const invites = variant === 'invited'
								? { invited: 21, not_joined: 1, already_here: 0 }
								: variant === 'all-here'
									? { invited: 0, not_joined: 0, already_here: 21 }
									: { invited: 0, not_joined: 2, already_here: 0 };
							copy.result = { circle_id: 'new-circle', posts: 248, names: 2, bytes: copy.total_bytes || ${TOTAL_BYTES}, verified: true, ...invites };
						}
						return copy;
					});
				};
				window.fetch = async (input, init = {}) => {
					const url = typeof input === 'string' ? input : input.url;
					const u = new URL(url, location.href);
					if (!u.pathname.startsWith('/api/v1/')) return real(input, init);
					const p = u.pathname.slice('/api/v1'.length);
					const method = (init.method || 'GET').toUpperCase();
					if (p === '/instance') return json({ name: 'Семейный сервер', registration_mode: 'invite', source_url: 'https://github.com/mixeme/wynd', allow_name_erasure: true });
					if (p === '/circles' && method === 'GET') return json({ circles: [] });
					if (p === '/moves/incoming' && method === 'GET') return json({ move: readJson('incoming-move', null) });
					if (p === '/revive/room' && method === 'GET') {
						const need = Number(u.searchParams.get('bytes') || 0);
						const room = Number(sessionStorage.getItem('room-limit') || String(GiB));
						const req = readJson('room-request', null);
						return json({ room_bytes: room, disk_bytes: 40 * GiB, fits: need <= room, limit: 'quota', ...(req ? { request: req } : {}) });
					}
					if (p === '/revive/place_request' && method === 'POST') {
						const body = JSON.parse(String(init.body || '{}'));
						const prev = readJson('room-request', null);
						const req = {
							id: prev?.id || 'req-1',
							status: 'pending',
							requested_bytes: body.bytes,
							circle_name: body.circle_name,
							operation_key: body.operation_key,
							created_at: prev?.created_at || '2026-12-30T06:00:00Z'
						};
						writeJson('room-request', req);
						return json({ id: req.id, status: 'pending' });
					}
					if (p === '/revive/invitable' && method === 'POST') return json({ invitable: 1 });
					if (p === '/revive/tasks' && method === 'GET') return json({ tasks: currentTasks() });
					if (p === '/revive/tasks' && method === 'POST') {
						const body = JSON.parse(String(init.body || '{}'));
						const existing = readJson('revive-tasks', []);
						const task = {
							id: 'rt-live-1',
							status: 'uploading',
							circle_name: body.circle_name,
							circle_color: body.circle_color || 'terracotta',
							total_bytes: body.total_bytes || ${TOTAL_BYTES},
							uploaded_bytes: 0,
							created_at: '2026-12-30T06:05:00Z'
						};
						writeJson('revive-tasks', [...existing.filter(t => t.id !== task.id), task]);
						return json(task, 201);
					}
					if (p === '/revive/tasks/rt-live-1/start' && method === 'POST') {
						const body = JSON.parse(String(init.body || '{}'));
						sessionStorage.setItem('start-send-invites', body.send_invites ? '1' : '0');
						const tasks = currentTasks().map(t => t.id === 'rt-live-1' ? { ...t, status: 'collecting', uploaded_bytes: t.total_bytes } : t);
						writeJson('revive-tasks', tasks);
						return json(tasks.find(t => t.id === 'rt-live-1'));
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
						while (
							sessionStorage.getItem('hold-upload') === '1' &&
							completedCount() >= Number(sessionStorage.getItem('target-blobs') || '2')
						) {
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

	// === Живой маршрут 01→05 в одной вкладке (SPA) ===
	await navigate(`${base}/settings/servers`);
	await until(
		() =>
			evaluate(
				`[...document.querySelectorAll('.row2')].some(e => e.textContent.includes('Принять круг'))`
			),
		'servers list'
	);
	await spaEnterAccept();

	// vc-01. Выбрали архив один раз и попросили место. Карточка говорит, что после
	// ответа загрузка начнётся сама. Порог 2 файла фиксируем заранее, чтобы поймать
	// «Загружаем» сразу после автозапуска.
	await clickRow('Оживить из архива');
	await pickArchive();
	await until(
		() =>
			evaluate(
				`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Попросить место')`
			),
		'review ask place button'
	);
	await clickButton('Попросить место');
	await until(
		() =>
			evaluate(
				`[...document.querySelectorAll('.task-card')].some(el => el.querySelector('.task-pill')?.textContent.trim() === 'Место попросили')`
			),
		'vc-01 pending card'
	);
	await capture('vc-01-pending');
	assert.equal(metrics['vc-01-pending'].fileChangeCount, 1);
	assert.equal(metrics['vc-01-pending'].cards[0].buttons.length, 0);
	assert.ok(metrics['vc-01-pending'].cards[0].text.includes('файл выбирать заново не нужно'));

	// Администратор дал место. НИКАКИХ кликов на странице не делаем: опрос сам
	// замечает approved, находит архив в модуле и запускает загрузку.
	await evaluate(`(() => {
		sessionStorage.setItem('hold-upload', '1');
		sessionStorage.setItem('target-blobs', '2');
		sessionStorage.setItem('room-limit', String(8 * 1024 ** 3));
		const r = JSON.parse(sessionStorage.getItem('room-request'));
		sessionStorage.setItem('room-request', JSON.stringify({ ...r, status: 'approved' }));
	})()`);
	await until(
		() =>
			evaluate(
				`(() => { const c = [...document.querySelectorAll('.task-card')].find(el => el.querySelector('.task-pill')?.textContent.trim() === 'Загружаем'); return !!c && c.textContent.includes('1,0 ГБ из 3,0 ГБ'); })()`
			),
		'auto-started uploading card at 1.0 of 3.0 GB without clicks',
		60
	);
	await capture('vc-02-uploading-auto');
	assert.equal(metrics['vc-02-uploading-auto'].fileChangeCount, 1, 'повторный выбор файла НЕ происходил');
	assert.equal(metrics['vc-02-uploading-auto'].cards.length, 1, 'карточка просьбы не дублируется');
	assert.equal(metrics['vc-02-uploading-auto'].cards[0].buttons.length, 0);
	assert.equal(metrics['vc-02-uploading-auto'].statusCardsCount, 0);

	// Уходим SPA-«Назад» на «Серверы» — в фоне заливка доходит до 4 файлов; возвращаемся.
	await evaluate(`window.__spaMarker = 'alive-at-leave';`);
	await evaluate(`document.querySelector('button[aria-label="Назад"]').click()`);
	await until(
		() =>
			evaluate(
				`location.pathname === '/settings/servers' && [...document.querySelectorAll('.row2')].some(e => e.textContent.includes('Принять круг'))`
			),
		'SPA back to servers during auto upload'
	);
	const blobsRightAfterLeave = await evaluate(
		`Object.values(JSON.parse(sessionStorage.getItem('bytes-by-sha') || '{}')).filter(n => n >= ${DECLARED_BLOB}).length`
	);
	await evaluate(`sessionStorage.setItem('target-blobs', '4');`);
	await until(
		() =>
			evaluate(
				`Object.values(JSON.parse(sessionStorage.getItem('bytes-by-sha') || '{}')).filter(n => n >= ${DECLARED_BLOB}).length >= 4`
			),
		'background upload advanced to 4 blobs while away',
		60
	);
	await spaEnterAccept();
	await until(
		() =>
			evaluate(
				`(() => { const c = [...document.querySelectorAll('.task-card')].find(el => el.querySelector('.task-pill')?.textContent.trim() === 'Загружаем'); return !!c && c.textContent.includes('2,0 ГБ из 3,0 ГБ'); })()`
			),
		'returned to 2.0 of 3.0 GB uploading card',
		40
	);
	await capture('vc-03-uploading-after-return', {
		backgroundProof: {
			blobsCompletedAtLeave: blobsRightAfterLeave,
			blobsCompletedWhileAway: 4,
			filePicksTotal: metrics['vc-03-uploading-after-return']?.fileChangeCount ?? 1,
			spaContextKept: (await evaluate(`window.__spaMarker`)) === 'alive-at-leave'
		}
	});
	assert.equal(metrics['vc-03-uploading-after-return'].fileChangeCount, 1, 'и после возврата выбор файла всё ещё один');
	assert.equal(metrics['vc-03-uploading-after-return'].cards[0].buttons.length, 0);
	assert.equal(metrics['vc-03-uploading-after-return'].spaAlive, 'alive-at-leave');

	// Отпускаем заливку — сервер начинает сборку.
	await evaluate(`sessionStorage.setItem('hold-upload', '0');`);
	await until(
		() =>
			evaluate(
				`[...document.querySelectorAll('.task-card')].some(el => el.querySelector('.task-pill')?.textContent.trim() === 'Сервер собирает')`
			),
		'card switched itself to collecting'
	);
	await capture('vc-04-collecting');
	assert.equal(metrics['vc-04-collecting'].cards[0].buttons.length, 0);
	assert.equal(metrics['vc-04-collecting'].fileChangeCount, 1);

	// vc-05: круг собран. Автозапуск шёл с рассылкой по умолчанию (выключена) —
	// на «Готово» полная сверка, дверь «Приглашения не отправлены» в участники и напоминание.
	await evaluate(`sessionStorage.setItem('done-variant', 'not-invited'); sessionStorage.setItem('collect-done', '1');`);
	await until(
		() =>
			evaluate(
				`[...document.querySelectorAll('.task-card')].some(el => el.querySelector('.task-pill')?.textContent.trim() === 'Готово')`
			),
		'vc-05 done card'
	);
	await capture('vc-05-done-not-invited');
	const done1 = metrics['vc-05-done-not-invited'].cards[0];
	assert.equal(metrics['vc-05-done-not-invited'].cards.length, 1);
	assert.equal(metrics['vc-05-done-not-invited'].statusCardsCount, 0);
	assert.ok(done1.text.includes('248 записей, 2 имени, 3,0 ГБ — сверено с файлом архива'));
	assert.ok(done1.extraText.includes('Приглашения не отправлены'));
	assert.ok(done1.extraText.includes('позвать можно сейчас или позже — в участниках круга'));
	assert.equal(done1.extraRowButtons[0]?.tag, 'BUTTON', 'строка приглашений нажимается');
	assert.ok(done1.hintInExtra.includes('Кто войдёт сюда той же почтой'));
	assert.deepEqual(done1.buttons, ['Открыть круг']);
	assert.equal(done1.fitsInViewport, true, 'карточка «Готово» целиком помещается в экран 844');
	assert.equal(metrics['vc-05-done-not-invited'].fileChangeCount, 1);

	// vc-06: итог с включённой рассылкой (как 7.34) — строка «Приглашения отправлены» с числом.
	await evaluate(`sessionStorage.setItem('done-variant', 'invited');`);
	await until(
		() => evaluate(`[...document.querySelectorAll('.task-card .task-extra')].some(el => el.textContent.includes('Приглашения отправлены'))`),
		'vc-06 invited row on done card'
	);
	await capture('vc-06-done-invited');
	const done2 = metrics['vc-06-done-invited'].cards[0];
	assert.ok(done2.extraText.includes('Приглашения отправлены') && done2.extraText.includes('21'));
	assert.ok(done2.hintInExtra.includes('Кто войдёт сюда той же почтой'));
	assert.deepEqual(done2.buttons, ['Открыть круг']);
	assert.equal(done2.fitsInViewport, true);

	// vc-07: все остальные уже на этом сервере (C51) — строка «Все уже на этом сервере», без лишнего напоминания.
	await evaluate(`sessionStorage.setItem('done-variant', 'all-here');`);
	await until(
		() =>
			evaluate(
				`[...document.querySelectorAll('.task-card .task-extra')].some(el => el.textContent.includes('Все уже на этом сервере'))`
			),
		'vc-07 all-here row on done card'
	);
	await capture('vc-07-done-all-here');
	const done3 = metrics['vc-07-done-all-here'].cards[0];
	assert.ok(done3.extraText.includes('Все уже на этом сервере'));
	assert.ok(done3.extraText.includes('круг уже в их списке кругов — письма не нужны'));
	assert.equal(done3.hintInExtra, '');
	assert.deepEqual(done3.buttons, ['Открыть круг']);

	// vc-08: запасной путь — ТОЛЬКО полный перезапуск самого приложения стирает модуль
	// с архивом в памяти. Делаем Page.navigate при approved без задач: карточка
	// честно говорит «Приложение перезапускали» и просит тот же файл один раз.
	await evaluate(`(() => {
		sessionStorage.setItem('revive-tasks', '[]');
		sessionStorage.setItem('collect-done', '0');
		sessionStorage.setItem('hold-upload', '0');
		sessionStorage.setItem('done-variant', 'not-invited');
	})()`);
	await navigate(`${base}/settings/servers/accept`);
	await until(
		() =>
			evaluate(
				`[...document.querySelectorAll('.task-card')].some(el => el.querySelector('.task-pill')?.textContent.trim() === 'Место дали')`
			),
		'vc-08 fallback approved card after full app reload'
	);
	await capture('vc-08-approved-after-restart');
	const fallback = metrics['vc-08-approved-after-restart'].cards[0];
	assert.deepEqual(fallback.buttons, ['Выбрать архив']);
	assert.ok(fallback.text.includes('Приложение перезапускали'));
	assert.equal(metrics['vc-08-approved-after-restart'].fileChangeCount, 0);

	writeFileSync(
		path.join(output, 'metrics-card-vc.json'),
		JSON.stringify(metrics, null, 2)
	);
	assert.equal(errors.length, 0, JSON.stringify(errors));
	console.log('MODE=card-vc OK');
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
