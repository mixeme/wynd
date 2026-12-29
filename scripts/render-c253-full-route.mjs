// Настоящий рендер полного маршрута оживления большого архива (C253):
// старт с файлом (круг ~3 ГБ) -> загрузка на сервер (50%) -> уход -> возврат
// в карточку загрузки -> продолжение без повторной заливки -> сборка сервером
// -> уход во время сборки -> возврат в карточку сбора -> «Круг на месте».
// Все переходы — реальные клики в отрисованном Svelte, выбор файла —
// DOM.setFileInputFiles на настоящий ZIP .wynd. HTTP /api/v1 подменён fetch.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = path.join(root, "docs/testing/c253-space-return-2026-12-29");
const profile = path.join(root, "tmp", `c253-full-route-${process.pid}`);
const archivePath = path.join(profile, "family-3gb.wynd");
const port = Number(process.env.WYND_RENDER_PORT ?? 5219);
const base = `http://127.0.0.1:${port}`;
const WIDTH = 390;
const HEIGHT = 844;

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
  for (let i = 0; i < buf.length; i++)
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function zipStore(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBuf = Buffer.from(name, "utf8");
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

// Круг заявляет вес 6 × 512 МБ = 3,0 ГиБ (formatBytes — «3,0 ГБ»). Чтобы тестовый
// файл оставался компактным, в ZIP лежат маленькие фрагменты; размеры берутся
// из size_bytes таблицы (как и в loadArchive), а мок PUT отвечает полным объёмом
// сессии. Сборка и /revive/tasks моделируют серверные ответы.
const BLOB_COUNT = 6;
const DECLARED_BLOB = 512 * 1024 * 1024;
const TOTAL_BYTES = BLOB_COUNT * DECLARED_BLOB;
const SHAS = Array.from({ length: BLOB_COUNT }, (_, i) =>
  String(i + 1).padStart(64, "b"),
);
const tables = {
  circles: {
    columns: ["id", "owner_account_id", "name", "color", "text_bytes", "archive_all"],
    rows: [["c1", "a1", "Семья", "terracotta", 0, 1]],
  },
  accounts: {
    columns: ["id", "email"],
    rows: [
      ["a1", "anya@example.org"],
      ["a2", "bob@example.org"],
    ],
  },
  identities: {
    columns: ["id", "account_id"],
    rows: [
      ["i1", "a1"],
      ["i2", "a2"],
    ],
  },
  identity_names: {
    columns: ["identity_id", "name", "effective_at"],
    rows: [
      ["i1", "Аня", "2026-01-01T00:00:00Z"],
      ["i2", "Боб", "2026-01-01T00:00:00Z"],
    ],
  },
  memberships: {
    columns: ["account_id", "identity_id", "status"],
    rows: [
      ["a1", "i1", "active"],
      ["a2", "i2", "active"],
    ],
  },
  posts: {
    columns: ["id", "entry_date", "deleted"],
    rows: Array.from({ length: 248 }, (_, i) => [
      `p${i}`,
      "2026-11-01",
      0,
    ]),
  },
  blobs: {
    columns: ["id", "sha256", "size_bytes", "mime_type", "original_filename"],
    rows: SHAS.map((sha, i) => [
      `b${i}`,
      sha,
      DECLARED_BLOB,
      "image/jpeg",
      `photo-${i}.jpg`,
    ]),
  },
};
const manifest = {
  format: "wynd-circle",
  format_version: 3,
  schema_version: 7,
  wynd_version: "0.77.4",
  server: "https://home.example.org",
  circle_id: "c1",
  circle_name: "Семья",
  snapshot_at: "2026-12-24T12:00:00Z",
  posts: 248,
  tables: Object.keys(tables),
};
const entries = [["manifest.json", Buffer.from(JSON.stringify(manifest))]];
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
    path.join(root, "web/node_modules/vite/bin/vite.js"),
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    "--strictPort",
  ],
  { cwd: path.join(root, "web"), stdio: "ignore", windowsHide: true },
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
  }, "vite dev");

  edge = spawn(
    process.env.WYND_EDGE ??
      "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    [
      "--headless=new",
      "--disable-gpu",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-sync",
      "--hide-scrollbars",
      "about:blank",
    ],
    { windowsHide: true, stdio: "ignore" },
  );
  const portFile = path.join(profile, "DevToolsActivePort");
  await until(() => {
    try {
      return readFileSync(portFile, "utf8").includes("/devtools/");
    } catch {
      return false;
    }
  }, "headless Edge");
  [cdpPort] = readFileSync(portFile, "utf8").trim().split(/\r?\n/).map(Number);
  const targets = await fetch(`http://127.0.0.1:${cdpPort}/json/list`).then((r) =>
    r.json(),
  );
  socket = new WebSocket(
    targets.find((t) => t.type === "page").webSocketDebuggerUrl,
  );
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let sequence = 0;
  const requests = new Map();
  socket.addEventListener("message", ({ data }) => {
    const reply = JSON.parse(data);
    if (reply.method === "Runtime.exceptionThrown")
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
      }, 60000);
      requests.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression) {
    const result = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    assert(
      !result.exceptionDetails,
      result.exceptionDetails?.exception?.description,
    );
    return result.result.value;
  }
  async function navigate(url) {
    const target = new URL(url).href;
    const navigation = await send("Page.navigate", { url: target });
    assert(!navigation.errorText, navigation.errorText);
    await until(async () => {
      try {
        const tree = await send("Page.getFrameTree");
        if (tree.frameTree.frame.url !== target) return false;
        return await evaluate(
          `location.href === ${JSON.stringify(target)} && document.readyState === 'complete'`,
        );
      } catch {
        return false;
      }
    }, target);
  }
  async function capture(name) {
    await evaluate("document.fonts.ready");
    await evaluate(
      `new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
    );
    await sleep(350);
    const geometry = await evaluate(`(() => {
			const rect = (el) => el ? (r => ({ top: +r.top.toFixed(2), height: +r.height.toFixed(2), width: +r.width.toFixed(2) }))(el.getBoundingClientRect()) : null;
			return {
				width: innerWidth, height: innerHeight,
				overflow: document.documentElement.scrollWidth > innerWidth,
				serverCard: rect(document.querySelector('button.server-card')),
				meters: [...document.querySelectorAll('.meter')].map(rect),
				statusTitle: document.querySelector('.status-card-title')?.textContent.trim() ?? '',
				text: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 420),
				url: location.href
			};
		})()`);
    assert.equal(geometry.width, WIDTH);
    assert.equal(geometry.height, HEIGHT);
    assert.equal(geometry.overflow, false, name);
    const shot = await send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    const png = Buffer.from(shot.data, "base64");
    writeFileSync(path.join(output, `${name}.png`), png);
    geometry.sha256 = createHash("sha256").update(png).digest("hex");
    metrics[name] = geometry;
    console.log(`${name}: ${geometry.statusTitle} · ${geometry.text.slice(0, 170)}`);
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
  async function clickBack() {
    await evaluate(`document.querySelector('button[aria-label="Назад"]').click()`);
  }
  async function pickArchive() {
    const { root: docRoot } = await send("DOM.getDocument", { depth: -1 });
    const { nodeId } = await send("DOM.querySelector", {
      nodeId: docRoot.nodeId,
      selector: "input[type=file]",
    });
    assert.ok(nodeId, "file input");
    await send("DOM.setFileInputFiles", { nodeId, files: [archivePath] });
  }
  async function openServersFromChoose() {
    // Полный переход страницы (аналог закрытия страницы/приложения): старый
    // JS-контекст и незавершённые fetch-циклы прекращаются детерминированно,
    // sessionStorage мок-сервера при этом сохраняется, как на сервере.
    await navigate(`${base}/settings/servers`);
    await until(
      () =>
        evaluate(
          `location.pathname === '/settings/servers' && [...document.querySelectorAll('.row2')].some(e => e.textContent.includes('Принять круг'))`,
        ),
      "on servers page",
    );
    await sleep(450);
  }
  async function enterAcceptFromServers() {
    await clickRow("Принять круг");
    await until(
      () =>
        evaluate(
          `location.pathname === '/settings/servers/accept' && !!document.querySelector('button.server-card')`,
        ),
      "on accept page",
    );
  }

  await send("Page.enable");
  await send("Runtime.enable");
  await send("DOM.enable");
  await send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: "light" }],
  });
  await send("Emulation.setDeviceMetricsOverride", {
    width: WIDTH,
    height: HEIGHT,
    deviceScaleFactor: 2,
    mobile: true,
  });
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `
			(() => {
				const SHAS = ${JSON.stringify(SHAS)};
				const DECLARED = ${DECLARED_BLOB};
				const TOTAL = ${TOTAL_BYTES};
				const BYTES_KEY = 'full-bytes-by-sha';
				const SESSIONS_KEY = 'full-sessions';
				const COUNT_KEY = 'full-up-counter';
				const TASKS_KEY = 'full-revive-tasks';
				const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
				const real = window.fetch.bind(window);
				const readJson = (k, fallback) => JSON.parse(sessionStorage.getItem(k) || JSON.stringify(fallback));
				const writeJson = (k, v) => sessionStorage.setItem(k, JSON.stringify(v));
				const uploadedBlobs = () => {
					const bytes = readJson(BYTES_KEY, {});
					const blobs = {};
					SHAS.forEach((sha, i) => { if ((bytes[sha] || 0) >= DECLARED) blobs[sha] = 'srv-blob-' + i; });
					return blobs;
				};
				const currentTasks = () => {
					const bytes = readJson(BYTES_KEY, {});
					const done = sessionStorage.getItem('full-collecting-done') === '1';
					const tasks = readJson(TASKS_KEY, []);
					return tasks.map(t => {
						if (t.status === 'uploading') {
							t.uploaded_bytes = SHAS.reduce((n, sha) => n + Math.min(DECLARED, bytes[sha] || 0), 0);
						}
						if (t.status === 'collecting' && done) {
							t.status = 'done';
							t.result = { circle_id: 'new-circle', posts: 248, names: 2, bytes: TOTAL, verified: true, invited: 1, not_joined: 1, already_here: 0 };
						}
						return t;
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
					if (p === '/revive/room' && method === 'GET') {
						const need = Number(u.searchParams.get('bytes') || 0);
						const room = 8 * 1024 ** 3;
						return json({ room_bytes: room, disk_bytes: 40 * 1024 ** 3, fits: need <= room, limit: 'quota' });
					}
					if (p === '/revive/invitable') return json({ invitable: 1 });
					if (p === '/revive/tasks' && method === 'GET') return json({ tasks: currentTasks() });
					if (p === '/revive/tasks' && method === 'POST') {
						const body = JSON.parse(String(init.body || '{}'));
						const tasks = [{ id: 'rt-1', status: 'uploading', circle_name: body.circle_name, circle_color: body.circle_color || 'terracotta', total_bytes: body.total_bytes || TOTAL, uploaded_bytes: 0, created_at: '2026-12-29T20:15:00Z' }];
						writeJson(TASKS_KEY, tasks);
						return json(tasks[0], 201);
					}
					if (p === '/revive/tasks/rt-1/start' && method === 'POST') {
						const tasks = currentTasks().map(t => t.id === 'rt-1' ? { ...t, status: 'collecting', uploaded_bytes: t.total_bytes } : t);
						writeJson(TASKS_KEY, tasks);
						return json(tasks[0]);
					}
					if (p === '/revive/blobs' && method === 'POST') return json({ blobs: uploadedBlobs() });
					if (p === '/uploads' && method === 'POST') {
						const n = Number(sessionStorage.getItem(COUNT_KEY) || '0');
						sessionStorage.setItem(COUNT_KEY, String(n + 1));
						const sessions = readJson(SESSIONS_KEY, {});
						// Сессия номер n — n-й файл архива (нумерация на сервере сквозная).
						const haveNow = uploadedBlobs();
						sessions['up-' + n] = SHAS.find(sha => !haveNow[sha]);
						writeJson(SESSIONS_KEY, sessions);
						return json({ id: 'up-' + n }, 201);
					}
					if (p.startsWith('/uploads/') && method === 'PUT') {
						const id = p.split('/')[2];
						// Пауза на четвёртом файле (индекс 3): первые 3 уже на сервере — 50%.
						if (id === 'up-3' && sessionStorage.getItem('full-pause-upload') === '1') {
							while (sessionStorage.getItem('full-pause-upload') === '1') {
								await new Promise((r) => setTimeout(r, 200));
							}
						}
						const sessions = readJson(SESSIONS_KEY, {});
						const sha = sessions[id];
						const bytes = readJson(BYTES_KEY, {});
						bytes[sha] = DECLARED;
						writeJson(BYTES_KEY, bytes);
						return json({ received_bytes: DECLARED });
					}
					if (p.startsWith('/uploads/') && p.endsWith('/complete')) {
						const id = p.split('/')[2];
						const sessions = readJson(SESSIONS_KEY, {});
						const idx = SHAS.indexOf(sessions[id]);
						return json({ id: 'srv-blob-' + idx });
					}
					return json({ error: 'unknown', path: p }, 404);
				};
			})();
		`,
  });

  // Сессия в IndexedDB.
  await navigate(`${base}/settings/servers/accept`);
  await until(
    () => evaluate(`/принять круг/i.test(document.body.innerText)`),
    "initial accept",
  );
  await evaluate(`(async () => {
		const db = await new Promise((res, rej) => { const r = indexedDB.open('wynd'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
		await new Promise((res, rej) => {
			const tx = db.transaction('sessions', 'readwrite');
			tx.objectStore('sessions').put({ origin: '', name: 'Семейный сервер', email: 'anya@example.org', token: 'token', account_id: 'a1', signed_in_at: '2026-12-20T10:00:00Z' });
			tx.oncomplete = res; tx.onerror = () => rej(tx.error);
		});
		db.close();
	})()`);

  // 1. Заходим через «Серверы» → «Принять круг» → «Оживить из архива» + файл.
  await navigate(`${base}/settings/servers`);
  await until(
    () =>
      evaluate(
        `[...document.querySelectorAll('.row2')].some(e => e.textContent.includes('Принять круг'))`,
      ),
    "servers with Принять круг",
  );
  await enterAcceptFromServers();
  await clickRow("Оживить из архива");
  await pickArchive();
  await until(
    () =>
      evaluate(
        `/оживить круг/i.test(document.body.innerText) && [...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Оживить круг')`,
      ),
    "review fits button",
  );
  await sleep(350);
  await capture("full-01-review-fits");

  // 2. Нажимаем «Оживить круг» — идёт загрузка, стоит на 50% (3 из 6 файлов).
  await evaluate(`sessionStorage.setItem('full-pause-upload', '1')`);
  await clickButton("Оживить круг");
  await until(
    () =>
      evaluate(
        `document.body.innerText.includes('1,5 ГБ из 3,0 ГБ') && document.querySelector('.meter u')`,
      ),
    "upload progress at 1.5 of 3.0 GB",
  );
  await sleep(300);
  await capture("full-02-upload-progress");

  // 3. Уходим во время загрузки стрелкой «Назад» на «Серверы».
  await openServersFromChoose();
  await capture("full-03-left-upload-servers");
  const sessionsBeforeLeave = await evaluate(
    `Number(sessionStorage.getItem('full-up-counter') || '0')`,
  );
  assert.equal(sessionsBeforeLeave, 4, "до ухода стартовало ровно 4 сессии (3 готовы, 1 на паузе)");

  // 4. Возвращаемся в «Принять круг» — в «Задачах» карточка незавершённой загрузки.
  await enterAcceptFromServers();
  await until(
    () => evaluate(`document.querySelectorAll('.task-card').length === 1`),
    "upload task card shown",
  );
  await evaluate(`sessionStorage.removeItem('full-pause-upload')`);
  await sleep(350);
  await capture("full-04-return-upload-card");
  assert.equal(
    await evaluate(`document.querySelector('input[type=file]').files.length`),
    0,
  );

  // 5. «Открыть задачу» — экран возобновления с полосой уже залитого.
  await evaluate(`document.querySelector('.task-card button.task-btn').click()`);
  await until(
    () => evaluate(`document.body.innerText.includes('Выбрать файл и продолжить')`),
    "resume upload screen",
  );
  await sleep(350);
  await capture("full-05-task-upload-resume");

  // 6. «Выбрать файл и продолжить» — снова выбираем тот же .wynd, остаток заливается,
  //    уже загруженные 3 файла сервер пропускает; начинается сборка сервером.
  await clickButton("Выбрать файл и продолжить");
  await sleep(300);
  await pickArchive();
  await until(
    () =>
      evaluate(
        `document.querySelector('.status-card-title')?.textContent.trim() === 'Сервер собирает круг'`,
      ),
    "collecting after resume",
  );
  const sessionsAfterResume = await evaluate(
    `Number(sessionStorage.getItem('full-up-counter') || '0')`,
  );
  assert.equal(
    sessionsAfterResume - sessionsBeforeLeave,
    3,
    "при продолжении загружаются только 3 недостающих файла, 3 уже лежащих на сервере пропущены",
  );
  await sleep(350);
  await capture("full-06-collecting-after-resume");

  // 7. Уходим уже во время сборки сервером — сборка продолжается на сервере.
  await openServersFromChoose();
  await capture("full-07-left-collecting-servers");

  // 8. Возвращаемся на «Принять круг» — карточка уже про сборку сервером.
  await enterAcceptFromServers();
  await until(
    () =>
      evaluate(
        `document.querySelector('.task-card')?.textContent.includes('Сервер собирает')`,
      ),
    "collecting task card shown",
  );
  await sleep(350);
  await capture("full-08-return-collecting-card");

  // 9. «Открыть задачу» — снова открыт экран «Сервер собирает круг» и идёт опрос.
  await evaluate(`document.querySelector('.task-card button.task-btn').click()`);
  await until(
    () =>
      evaluate(
        `document.querySelector('.status-card-title')?.textContent.trim() === 'Сервер собирает круг'`,
      ),
    "collecting opened from card",
  );
  await sleep(350);
  await capture("full-09-collecting-opened");

  // 10. Сервер заканчивает сборку — открытый экран сам переходит на «Круг на месте».
  await evaluate(`sessionStorage.setItem('full-collecting-done', '1')`);
  await until(
    () =>
      evaluate(
        `document.querySelector('.status-card-title')?.textContent.trim() === 'Круг на месте'`,
      ),
    "done screen after task done",
    60,
  );
  await sleep(350);
  await capture("full-10-done");

  writeFileSync(
    path.join(output, "metrics-full-route.json"),
    JSON.stringify(metrics, null, 2),
  );
  assert.equal(errors.length, 0, JSON.stringify(errors));
  console.log("MODE=full-route OK");
} catch (err) {
  try {
    if (socket)
      console.error("PAGE TEXT:", await evaluate("document.body.innerText.slice(0, 1500)"));
  } catch {}
  throw err;
} finally {
  try {
    socket?.close();
  } catch {}
  try {
    if (cdpPort) {
      const ver = await fetch(`http://127.0.0.1:${cdpPort}/json/version`).then((r) =>
        r.json(),
      );
      const bws = new WebSocket(ver.webSocketDebuggerUrl);
      await new Promise((resolve) => {
        const t = setTimeout(resolve, 2000);
        bws.addEventListener("open", () =>
          bws.send(JSON.stringify({ id: 1, method: "Browser.close" })),
        );
        bws.addEventListener("close", () => {
          clearTimeout(t);
          resolve();
        });
      });
    }
  } catch {}
  await sleep(1000);
  if (edge?.pid)
    spawnSync("taskkill", ["/PID", String(edge.pid), "/T", "/F"], { stdio: "ignore" });
  if (vite.pid)
    spawnSync("taskkill", ["/PID", String(vite.pid), "/T", "/F"], { stdio: "ignore" });
  await sleep(1000);
  try {
    if (existsSync(profile))
      rmSync(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 500 });
  } catch (cleanupErr) {
    console.warn("profile cleanup warning:", cleanupErr.message);
  }
}
