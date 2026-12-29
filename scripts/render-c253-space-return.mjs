// Настоящий рендер C253: возврат на «Место попросили» (7.31) без повторного
// выбора .wynd через карточки «Задач» на «Принять круг». Режимы:
//   MODE=before — код исходного main: после ухода на «Принять круг» точки входа
//                 нет, для возврата к 7.31 файл выбирают заново;
//   MODE=after  — правка ветки (вариант 2 после отклонения строки меню 29.12):
//                 блок «Задачи» с карточками задач принятия (одна и две
//                 параллельно), возврат на 7.31 кнопкой карточки без файла.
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
const mode = process.env.MODE ?? "after";
const output = path.join(root, "docs/testing/c253-space-return-2026-12-29");
const profile = path.join(root, "tmp", `c253-render-${mode}-${process.pid}`);
const archivePath = path.join(profile, "family.wynd");
const port = Number(process.env.WYND_RENDER_PORT ?? 5213);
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

const BLOB_COUNT = 6;
const BLOB_SIZE = 512 * 1024;
const blobBytes = BLOB_COUNT * BLOB_SIZE;
const textBytes = Math.round(8.4 * 1024 ** 3) - blobBytes;
const tables = {
  circles: {
    columns: [
      "id",
      "owner_account_id",
      "name",
      "color",
      "text_bytes",
      "archive_all",
    ],
    rows: [["c1", "a1", "Семья", "terracotta", textBytes, 1]],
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
    rows: Array.from({ length: 12 }, (_, i) => [`p${i}`, "2026-11-01", 0]),
  },
  blobs: {
    columns: ["id", "sha256", "size_bytes", "mime_type", "original_filename"],
    rows: Array.from({ length: BLOB_COUNT }, (_, i) => [
      `b${i}`,
      String(i).padStart(64, "a"),
      BLOB_SIZE,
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
  posts: 12,
  tables: Object.keys(tables),
};
const entries = [["manifest.json", Buffer.from(JSON.stringify(manifest))]];
for (const [name, table] of Object.entries(tables)) {
  entries.push([`data/${name}.json`, Buffer.from(JSON.stringify(table))]);
}
for (let i = 0; i < BLOB_COUNT; i++) {
  entries.push([`media/b${i}.jpg`, Buffer.alloc(BLOB_SIZE, i + 1)]);
}

mkdirSync(output, { recursive: true });
mkdirSync(profile, { recursive: true });
writeFileSync(archivePath, zipStore(entries));

// Запускаем настоящий vite dev из этого worktree.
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
  {
    cwd: path.join(root, "web"),
    stdio: "ignore",
    windowsHide: true,
  },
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
  const targets = await fetch(`http://127.0.0.1:${cdpPort}/json/list`).then(
    (r) => r.json(),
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
    await sleep(300);
    const geometry = await evaluate(`(() => {
			const rect = (el) => el ? (r => ({ top: +r.top.toFixed(2), height: +r.height.toFixed(2), width: +r.width.toFixed(2) }))(el.getBoundingClientRect()) : null;
			return {
				width: innerWidth, height: innerHeight,
				overflow: document.documentElement.scrollWidth > innerWidth,
				serverCard: rect(document.querySelector('button.server-card')),
				archiveRow: rect(document.querySelector('.status-card')?.previousElementSibling?.previousElementSibling),
				statusCard: rect(document.querySelector('.status-card')),
				statusTitle: document.querySelector('.status-card-title')?.textContent.trim() ?? '',
				text: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 360),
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
    console.log(
      `${name}: ${geometry.statusTitle} · ${geometry.text.slice(0, 150)}`,
    );
  }
  async function chooseArchiveFile() {
    const { root: docRoot } = await send("DOM.getDocument", { depth: -1 });
    const { nodeId } = await send("DOM.querySelector", {
      nodeId: docRoot.nodeId,
      selector: "input[type=file]",
    });
    assert.ok(nodeId, "file input");
    await send("DOM.setFileInputFiles", { nodeId, files: [archivePath] });
    await until(
      () =>
        evaluate(
          `/круг сюда не помещается|место попросили/i.test(document.querySelector('.status-card')?.textContent ?? '')`,
        ),
      "review / space state",
    );
  }
  async function reachSevenThirtyOneWithFile() {
    await navigate(`${base}/settings/servers/accept`);
    await until(
      () => evaluate(`/оживить из архива/i.test(document.body.innerText)`),
      "choose screen",
    );
    await chooseArchiveFile();
    await until(
      () =>
        evaluate(
          `!!document.querySelector('.status-card') && /круг сюда не помещается/i.test(document.querySelector('.status-card').textContent)`,
        ),
      "no room card",
    );
    await evaluate(`(() => {
			const b = [...document.querySelectorAll('button')].find(el => el.textContent.trim() === 'Попросить место');
			b.click();
		})()`);
    await until(
      () =>
        evaluate(
          `/место попросили/i.test(document.querySelector('.status-card')?.textContent ?? '')`,
        ),
      "7.31 pending",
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
				const KEY = 'mock-c253-place-request';
					const MOVE_KEY = 'mock-c253-incoming-move';
				const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
				const real = window.fetch.bind(window);
				window.fetch = async (input, init = {}) => {
					const url = typeof input === 'string' ? input : input.url;
					const u = new URL(url, location.href);
					if (!u.pathname.startsWith('/api/v1/')) return real(input, init);
					const p = u.pathname.slice('/api/v1'.length);
					const method = (init.method || 'GET').toUpperCase();
					const saved = JSON.parse(sessionStorage.getItem(KEY) || 'null');
					const savedMove = JSON.parse(sessionStorage.getItem(MOVE_KEY) || 'null');
						if (p === '/moves/incoming' && method === 'GET') return json({ move: savedMove });
						if (p === '/instance') return json({ name: 'Семейный сервер', registration_mode: 'invite', source_url: 'https://github.com/mixeme/wynd', allow_name_erasure: true });
					if (p === '/revive/room' && method === 'GET') {
						const need = Number(u.searchParams.get('bytes') || 0);
						const room = 3 * 1024 ** 3;
						return json({ room_bytes: room, disk_bytes: 40 * 1024 ** 3, fits: need <= room, limit: 'quota', ...(saved ? { request: saved } : {}) });
					}
					if (p === '/revive/place_request' && method === 'POST') {
						const body = JSON.parse(String(init.body || '{}'));
						const req = { id: 'req-c253', status: 'pending', requested_bytes: body.bytes, circle_name: body.circle_name, operation_key: body.operation_key || '', created_at: '2026-12-26T09:41:00Z' };
						sessionStorage.setItem(KEY, JSON.stringify(req));
						return json({ id: req.id, status: 'pending' }, 201);
					}
					if (p === '/revive/invitable') return json({ invitable: 1 });
						if (p === '/circles' && method === 'GET') return json({ circles: [] });
					return json({ error: 'unknown', path: p }, 404);
				};
			})();
		`,
  });

  await navigate(`${base}/settings/servers/accept`);
  await until(
    () => evaluate(`/принять круг/i.test(document.body.innerText)`),
    "initial accept screen",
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

  if (mode === "route") {
    // Маршрут из шести кадров одной сессией: начать оживление -> уйти -> вернуться.
    const clickRowByText = (text) =>
      evaluate(`(() => {
				const el = [...document.querySelectorAll('.row2')].find(e => e.textContent.includes(${JSON.stringify(text)}));
				if (!el) throw new Error('row not found: ${text}');
				el.click();
			})()`);

    // Старт — экран «Серверы» (блок единственного сервера раскрыт по умолчанию).
    await navigate(`${base}/settings/servers`);
    await until(
      () => evaluate(`[...document.querySelectorAll('.row2')].some(e => e.textContent.includes('Принять круг'))`),
      "servers page with Принять круг row",
    );
    await sleep(300);
    await clickRowByText("Принять круг");
    await until(
      () =>
        evaluate(
          `location.pathname === '/settings/servers/accept' && !document.body.innerText.includes('ЗАГРУЖАЕМ') && document.querySelector('button.server-card') && document.querySelectorAll('.task-card').length === 0 && [...document.querySelectorAll('.row2')].some(e => e.textContent.includes('Оживить из архива'))`,
        ),
      "route step 1 choose",
    );
    await sleep(400);
    await capture("route-01-choose-start");

    // Шаг 2: выбрать «Оживить из архива» — выбираем настоящий файл .wynd.
    await clickRowByText("Оживить из архива");
    await chooseArchiveFile();
    await sleep(400);
    await capture("route-02-review-noroom");

    // Шаг 3: «Попросить место» — 7.31 «Место попросили».
    await evaluate(`(() => {
			const b = [...document.querySelectorAll('button')].find(el => el.textContent.trim() === 'Попросить место');
			b.click();
		})()`);
    await until(
      () =>
        evaluate(
          `/место попросили/i.test(document.querySelector('.status-card')?.textContent ?? '') && document.body.innerText.toLowerCase().includes('задачах')`,
        ),
      "route step 3 7.31 after asking",
    );
    await sleep(300);
    assert.ok(
      await evaluate(`Object.keys(localStorage).some(k => k.startsWith('wynd:revive-pending:'))`),
      "локальное несекретное описание сохранено",
    );
    await capture("route-03-731-request-sent");

    // Шаг 4: уйти стрелкой «Назад» в шапке на «Серверы».
    await evaluate(`(() => {
			const b = document.querySelector('button[aria-label="Назад"]');
			if (!b) throw new Error('back button missing');
			b.click();
		})()`);
    await until(
      () =>
        evaluate(
          `location.pathname === '/settings/servers' && [...document.querySelectorAll('.row2')].some(e => e.textContent.includes('Принять круг'))`,
        ),
      "route step 4 back on servers",
    );
    await sleep(500);
    await capture("route-04-left-servers");

    // Шаг 5: вернуться позже — снова зайти в «Принять круг» кликом по пункту.
    // Компонент монтируется заново (память шагов пуста), файл не выбирался.
    await clickRowByText("Принять круг");
    await until(
      () =>
        evaluate(
          `location.pathname === '/settings/servers/accept' && document.querySelectorAll('.task-card').length === 1`,
        ),
      "route step 5 returned with task card",
    );
    assert.equal(
      await evaluate(`document.querySelector('input[type=file]').files.length`),
      0,
      "на шаге 5 файл не выбирался",
    );
    await sleep(400);
    await capture("route-05-return-choose-task");

    // Шаг 6: нажать «Открыть задачу» — открыта 7.31, файл по-прежнему не выбирался.
    await evaluate(`(() => {
			const b = document.querySelector('.task-card button.task-btn');
			if (!b) throw new Error('task button missing');
			b.click();
		})()`);
    await until(
      () =>
        evaluate(
          `/место попросили/i.test(document.querySelector('.status-card')?.textContent ?? '') && location.search.includes('pending=')`,
        ),
      "route step 6 opened 7.31",
    );
    assert.equal(
      await evaluate(`document.querySelector('input[type=file]').files.length`),
      0,
      "при открытии задачи файл не выбирался",
    );
    await sleep(300);
    await capture("route-06-return-731-opened");
  } else {
  await reachSevenThirtyOneWithFile();
  await sleep(300);

  // Уход с экрана и возврат на «Принять круг» через открытие маршрута заново.
  await navigate(`${base}/settings/servers`);
  await until(
    () => evaluate(`document.readyState === 'complete'`),
    "servers page",
  );
  await navigate(`${base}/settings/servers/accept`);
  await until(
    () =>
      evaluate(
        `/оживить из архива/i.test(document.body.innerText) && document.querySelectorAll('button.server-card').length > 0`,
      ),
    "returned choose screen",
  );
  await sleep(300);

  if (mode === "before") {
    assert.equal(
      await evaluate(
        `[...document.querySelectorAll('button')].some(b => b.textContent.includes('Место попросили'))`,
      ),
      false,
      "до правки строки возврата на «Принять круг» быть не должно",
    );
    await capture("before-choose");
    // Исходный путь обратно на 7.31 — только заново выбрать .wynd.
    await chooseArchiveFile();
    await until(
      () =>
        evaluate(
          `/место попросили/i.test(document.querySelector('.status-card')?.textContent ?? '')`,
        ),
      "7.31 after re-pick",
    );
    await capture("before-731-file");
  } else {
    // Вариант 2: задачи показаны карточками в секции «Задачи», не строкой меню.
    assert.equal(
      await evaluate(
        `document.querySelectorAll('.task-card').length`,
      ),
      1,
      "после правки на «Принять круг» одна карточка задачи",
    );
    assert.equal(
      await evaluate(
        `[...document.querySelectorAll('.row2')].some(el => el.textContent.includes('Место попросили'))`,
      ),
      false,
      "в списке меню (SettingsRow) строки просьбы быть не должно",
    );
    await capture("v2-after-choose-one-task");

    await evaluate(`(() => {
			const b = [...document.querySelectorAll('.task-card button.task-btn')].find(el => el.textContent.includes('Открыть задачу'));
			b.click();
		})()`);
    await until(
      () =>
        evaluate(
          `/место попросили/i.test(document.querySelector('.status-card')?.textContent ?? '') && location.search.includes('pending=')`,
        ),
      "returned 7.31 without file",
    );
    await capture("v2-after-731-return");
    const before = JSON.parse(
      readFileSync(path.join(output, "metrics.json"), "utf8"),
    );
    assert(
      Math.abs(
        metrics["v2-after-731-return"].statusCard.top -
          before["before-731-file"].statusCard.top,
      ) < 1,
      "StatusCard 7.31 не сдвинулась по вертикали",
    );
    assert(
      Math.abs(
        metrics["v2-after-731-return"].serverCard.top -
          before["before-731-file"].serverCard.top,
      ) < 1,
      "ServerRow 7.31 не сдвинулась по вертикали",
    );

    // Второй сценарий: возврат с устройства без локального описания архива.
    await evaluate(
      `Object.keys(localStorage).filter(k => k.startsWith('wynd:revive-pending:')).forEach(k => localStorage.removeItem(k))`,
    );
    await navigate(`${base}/settings/servers/accept`);
    await until(
      () =>
        evaluate(
          `document.querySelectorAll('.task-card button.task-btn').length === 1`,
        ),
      "server-backed task card without summary",
    );
    await evaluate(
      `(() => { document.querySelector('.task-card button.task-btn').click(); })()`,
    );
    await until(
      () =>
        evaluate(
          `/место попросили/i.test(document.querySelector('.status-card')?.textContent ?? '')`,
        ),
      "7.31 without summary",
    );
    await capture("v2-after-731-return-server-only");

    // Третий сценарий: две параллельные задачи — идёт перенос круга «Дача» и
    // ждёт ответа просьба о месте для круга «Семья» из архива.
    await evaluate(`(() => {
			sessionStorage.setItem('mock-c253-incoming-move', JSON.stringify({
				id: 'm-dacha',
				status: 'pulling',
				operation_key: 'move:dacha',
				source_url: 'https://dacha.example.org',
				source_name: 'Дачный',
				expires_at: '2027-01-05T12:00:00Z',
				link_alive: true,
				send_invites: false,
				pulled_bytes: 890 * 1024 * 1024,
				circle: { name: 'Дача', color: 'teal', posts: 48, members: 5, bytes: 2 * 1024 * 1024 * 1024 }
			}));
		})()`);
    await navigate(`${base}/settings/servers/accept`);
    await until(
      () => evaluate(`document.querySelectorAll('.task-card').length === 2`),
      "two parallel task cards",
    );
    await sleep(300);
    await capture("v2-after-choose-two-tasks");
  }

  }

  writeFileSync(
    path.join(
      output,
      mode === "before" ? "metrics.json" : mode === "route" ? "metrics-route.json" : "metrics-after.json",
    ),
    JSON.stringify(metrics, null, 2),
  );
  assert.equal(errors.length, 0, JSON.stringify(errors));
  console.log(`MODE=${mode} OK`);
} catch (err) {
  try {
    if (socket)
      console.error(
        "PAGE TEXT:",
        await evaluate("document.body.innerText.slice(0, 1200)"),
      );
  } catch {}
  throw err;
} finally {
  try {
    socket?.close();
  } catch {}
  try {
    if (cdpPort) {
      const ver = await fetch(`http://127.0.0.1:${cdpPort}/json/version`).then(
        (r) => r.json(),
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
    spawnSync("taskkill", ["/PID", String(edge.pid), "/T", "/F"], {
      stdio: "ignore",
    });
  if (vite.pid)
    spawnSync("taskkill", ["/PID", String(vite.pid), "/T", "/F"], {
      stdio: "ignore",
    });
  await sleep(800);
  try {
    if (existsSync(profile))
      rmSync(profile, {
        recursive: true,
        force: true,
        maxRetries: 6,
        retryDelay: 400,
      });
  } catch (cleanupErr) {
    console.warn("profile cleanup warning:", cleanupErr.message);
  }
}
