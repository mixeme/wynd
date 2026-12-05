// Кадры окна «Wynd Подпись» без GitHub и ключа: vite отдаёт эту страницу
// вместо собранного окна, а window.go.main.App отвечает тем же, что отдаёт
// cmd/wynd-signer (данные повторяют выпуски mixeme/wynd на 2026-11-17:
// черновики 0.4.5 и 0.3.1 ждут подписи, 0.4.4 опубликована).
//
// mock.html?key=missing   — экран «ключа нет» (12а);
// mock.html?products=workshop — список без выпусков окна;
// mock.html?open=android-v0.1.0 — экран Android-выпуска (план 65);
// ?androidkey=missing — keystore Android не выбран; ?ready=0 — releaseReady=false.

const params = new URLSearchParams(location.search);
const keyExists = params.get("key") !== "missing";
const includeDesktop = params.get("products") !== "workshop";
const androidReady = params.get("ready") !== "0";
// signed — в черновике уже лежит подписанный APK (прежний прогон оборвался
// после загрузки): окно сверяет подпись и публикует, пароля нет.
const androidSigned = params.get("signed") === "1";
// bfail — кадр «Подписать всё» с отказом по одному выпуску.
const batchFail = params.get("bfail") === "1";
// bslow — растянутый проход: кадр середины «Подписать всё».
const batchSlow = params.get("bslow") === "1";
// progressListeners — окно подписывается на ход работы через runtime.EventsOn;
// стенд отдаёт те же снимки этапов, что и настоящее окно.
const progressListeners = [];
// itemListeners — итоги выпусков «Подписать всё» («signer:batch-item»).
const itemListeners = [];

const state = {
  key_path: "C:\\Users\\Mix\\.wynd\\workshop-signing.key",
  key_exists: keyExists,
  pub_path: "D:\\Local\\Git\\wynd\\cmd\\wynd-workshop\\signing-key.pub",
  key_store_path: "D:\\Local\\Git\\myenv\\wynd\\wynd-android.p12",
  key_store_exists: params.get("androidkey") !== "missing",
  push_cert_path: params.get("pushcert") === "missing" ? "" : "D:\\Local\\Git\\myenv\\wynd\\wynd-push.cert.pem",
};

function release(product, name, exe, tag, version, draft, publishedAt, signed) {
  return {
    product,
    name,
    exe,
    tag,
    version,
    draft,
    published_at: publishedAt,
    signed,
    url: "https://github.com/mixeme/wynd/releases/tag/" + tag,
  };
}

const releases = [
  release(
    "android",
    "Wynd Android",
    "wynd-android.apk",
    "android-v0.1.0",
    "0.1.0",
    true,
    undefined,
    androidSigned,
  ),
  ...(includeDesktop
    ? [
        release(
          "desktop",
          "Wynd Настольный",
          "wynd-desktop.exe",
          "desktop-v0.5.0",
          "0.5.0",
          true,
          undefined,
          false,
        ),
      ]
    : []),
  // Мастерская тоже выпускает Linux-пакеты: у свежего черновика .deb и
  // AppImage лежат рядом с exe, у старого 0.4.5 их нет.
  release(
    "workshop",
    "Wynd Мастерская",
    "wynd-workshop.exe",
    "workshop-v0.4.13",
    "0.4.13",
    true,
    undefined,
    false,
  ),
  release(
    "workshop",
    "Wynd Мастерская",
    "wynd-workshop.exe",
    "workshop-v0.4.5",
    "0.4.5",
    true,
    undefined,
    false,
  ),
  release(
    "workshop",
    "Wynd Мастерская",
    "wynd-workshop.exe",
    "workshop-v0.4.4",
    "0.4.4",
    false,
    "2026-11-16T20:23:08Z",
    true,
  ),
  // Опубликованные выпуски в стенде — как в mixeme/wynd: сворачиваются одной
  // строкой «Опубликованные выпуски», чтобы не мешать черновикам.
  release(
    "android",
    "Wynd Android",
    "wynd-android.apk",
    "android-v0.1.3",
    "0.1.3",
    false,
    "2026-11-25T07:33:25Z",
    true,
  ),
  release(
    "desktop",
    "Wynd Настольный",
    "wynd-desktop.exe",
    "desktop-v0.5.1",
    "0.5.1",
    false,
    "2026-11-25T16:25:32Z",
    true,
  ),
];

// Итог шага приходит вместе с действием в строке — как в настоящем окне.
function done(rows) {
  return rows.map(([id, title, note, link]) => ({
    id,
    title,
    status: "done",
    note,
    ...(link ? { link } : {}),
  }));
}

const attestationLink = {
  label: "проверить",
  url: "https://github.com/mixeme/wynd/attestations",
};

// Android-выпуск (план 65): свои этапы проверки, публикация по releaseReady
// (имя флага на экране не пишется — решение владельца 19.11).
const androidBlocked =
  "Публикация выпуска заблокирована. Подпишем и выложим подписанный APK в черновик — опубликовать его можно будет позже.";
const androidDetail = androidReady
  ? "Файл wynd-android.apk и его контрольная сумма выложены в выпуск на GitHub. Подпись APK проверена: сертификат не отладочный. Временные файлы на этом компьютере удалены."
  : "Файл wynd-android.apk и его контрольная сумма выложены в черновик. Выпуск не опубликован: публикация заблокирована. Временные файлы на этом компьютере удалены.";
const androidSignSteps = done([
  ["release", "Проверяем состояние выпуска"],
  ...(androidSigned
    ? [["signature", "Проверяем подпись в выпуске"]]
    : [
        ["signature", "Подписываем и проверяем подпись"],
        ["upload", "Загружаем подписанный APK на GitHub"],
      ]),
  ...(androidReady ? [["publish", "Публикуем выпуск"]] : []),
]);

const checks = {
  "desktop-v0.5.0": {
    check_id: "mock-check-desktop",
    product: "desktop",
    name: "Wynd Настольный",
    exe: "wynd-desktop.exe",
    self_update: true,
    publishes: true,
    tag: "desktop-v0.5.0",
    draft: true,
    size: 13397504,
    sum_ok: true,
    commit: "6b5964e3",
    attest_ok: true,
    key_in_release: true,
    extra: [
      {
        name: "wynd-desktop_0.5.0_amd64.deb",
        size: 5450000,
        sum_ok: true,
        attest_ok: true,
        commit: "6b5964e3",
      },
      {
        name: "Wynd-0.5.0-x86_64.AppImage",
        size: 7010000,
        sum_ok: true,
        attest_ok: true,
        commit: "6b5964e3",
      },
    ],
    notes:
      "## 0.5.0\n\n- Впервые Linux-версия окна\n- Автозапуск и уведомления Linux",
    steps: done([
      ["release", "Получаем сведения о выпуске"],
      ["download", "Скачиваем программу и контрольную сумму"],
      ["checksum", "Проверяем контрольную сумму"],
      ["attestation", "Проверяем происхождение сборки", "коммит 6b5964e3", attestationLink],
      // Файлы выпуска — одним этапом: exe и Linux-пакеты строками под ним.
      ["files", "Проверяем файлы выпуска", "3 файла"],
      ["key", "Проверяем открытый ключ"],
      ["notes", "Читаем описание выпуска"],
    ]),
  },
  "workshop-v0.4.13": {
    check_id: "mock-check-workshop-linux",
    product: "workshop",
    name: "Wynd Мастерская",
    exe: "wynd-workshop.exe",
    self_update: true,
    publishes: true,
    tag: "workshop-v0.4.13",
    draft: true,
    size: 91250688,
    sum_ok: true,
    commit: "a0c6c556",
    attest_ok: true,
    key_in_release: true,
    extra: [
      {
        name: "wynd-workshop_0.4.13_amd64.deb",
        size: 5450000,
        sum_ok: true,
        attest_ok: true,
        commit: "a0c6c556",
      },
      {
        name: "Wynd-Workshop-0.4.13-x86_64.AppImage",
        size: 7010000,
        sum_ok: true,
        attest_ok: true,
        commit: "a0c6c556",
      },
    ],
    notes:
      "## 0.4.13\n\n- Linux-пакеты Мастерской\n- Архивы и папки",
    steps: done([
      ["release", "Получаем сведения о выпуске"],
      ["download", "Скачиваем программу и контрольную сумму"],
      ["checksum", "Проверяем контрольную сумму"],
      ["attestation", "Проверяем происхождение сборки", "коммит a0c6c556", attestationLink],
      // У Мастерской Linux-пакеты тоже есть: три строки файлов.
      ["files", "Проверяем файлы выпуска", "3 файла"],
      ["key", "Проверяем открытый ключ"],
      ["notes", "Читаем описание выпуска"],
    ]),
  },
  "workshop-v0.4.5": {
    check_id: "mock-check-workshop",
    product: "workshop",
    name: "Wynd Мастерская",
    exe: "wynd-workshop.exe",
    self_update: true,
    publishes: true,
    tag: "workshop-v0.4.5",
    draft: true,
    size: 91250688,
    sum_ok: true,
    commit: "a0c6c556",
    attest_ok: true,
    key_in_release: true,
    notes:
      "## 0.4.5\n\n- Удаление «с данными» сверяет каталог установки\n- Понятные отказы, если каталог или том заняты",
    steps: done([
      ["release", "Получаем сведения о выпуске"],
      ["download", "Скачиваем программу и контрольную сумму"],
      ["checksum", "Проверяем контрольную сумму"],
      ["attestation", "Проверяем происхождение сборки", "коммит a0c6c556", attestationLink],
      // У старого выпуска без Linux-пакетов в списке файлов один exe.
      ["files", "Проверяем файлы выпуска", "1 файл"],
      ["key", "Проверяем открытый ключ"],
      ["notes", "Читаем описание выпуска"],
    ]),
  },
  "android-v0.1.0": {
    check_id: "mock-check-android",
    product: "android",
    name: "Wynd Android",
    exe: "wynd-android.apk",
    self_update: false,
    publishes: androidReady,
    publish_note: androidReady ? undefined : androidBlocked,
    tag: "android-v0.1.0",
    draft: true,
    signed: androidSigned,
    size: 1998548,
    sum_ok: true,
    commit: "df026c9f",
    attest_ok: true,
    key_in_release: false,
    notes: "## 0.1.0\n\n- Начальная оболочка на системном WebView\n- Установка обновления с проверкой подписи и подтверждением Android",
    steps: done([
      ["release", "Получаем сведения о выпуске"],
      ["download", "Скачиваем APK и контрольную сумму"],
      ["checksum", "Проверяем контрольную сумму"],
      ["attestation", "Проверяем происхождение сборки", "коммит df026c9f", attestationLink],
      ["package", "Проверяем пакет и версию"],
      ["align", "Проверяем выравнивание"],
      ["notes", "Читаем описание выпуска"],
      androidReady
        ? ["readiness", "Проверяем готовность к публикации"]
        : ["readiness", "Проверяем готовность к публикации", "публикация заблокирована"],
    ]),
  },
};

const app = {
  // Номер — из const Version (cmd/wynd-signer/main.go), тот же коммит.
  Version: async () => "0.6.5",
  State: async () => state,
  Releases: async () => ({ ok: true, releases }),
  CheckRelease: async (tag, requestId) => ({
    ...checks[tag],
    request_id: requestId,
  }),
  ChooseKeystore: async () => state,
  ChooseKeystorePlace: async (current) => current,
  CreateKeystore: async () => ({
    ok: false,
    message: "Кадр: создание ключа не выполняется",
  }),
  SignRelease: async (checkId, tag, requestId, pass) => {
    if (tag === "android-v0.1.0") {
      return {
        ok: true,
        published: androidReady,
        url: `https://github.com/mixeme/wynd/releases/tag/${tag}`,
        detail: androidDetail,
        steps: androidSignSteps,
      };
    }
    return {
      ok: true,
      published: true,
      url: `https://github.com/mixeme/wynd/releases/tag/${tag}`,
      steps: done([
        ["release", "Проверяем состояние выпуска"],
        ["signature", "Подписываем и проверяем подпись"],
        ["upload", "Загружаем подпись на GitHub"],
        ["publish", "Публикуем выпуск"],
      ]),
    };
  },
  PickExe: async () => "C:\\Users\\Mix\\Downloads\\wynd-desktop.exe",
  FileSize: async () => 47185920,
  SignFile: async (path) => ({ ok: true, path: path + ".sig" }),
  // «Подписать всё»: те же этапы, что у настоящего прохода, и та же форма
  // итога. ?bfail=1 — отказ по Android-выпуску, чтобы был кадр с «!».
  // Итог каждого выпуска уходит отдельным событием «signer:batch-item», как
  // у настоящего прохода: строка экрана получает галочку сразу после своего
  // выпуска. ?bslow=1 растягивает проход — кадр середины прохода.
  SignAll: async (tags, pass, requestId) => {
    const pause = batchSlow ? 1600 : 320;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const emit = (tag, titles, finished) =>
      progressListeners.forEach((cb) =>
        cb({
          check_id: "mock-batch",
          request_id: requestId,
          tag,
          phase: "sign",
          steps: titles.map((title, i) => ({
            id: "s" + i,
            title,
            status: finished ? (finished[i] ? "failed" : "done") : i === 0 ? "running" : "pending",
          })),
        }),
      );
    const steps = (tag) =>
      tag.startsWith("android") || tag.startsWith("push")
        ? [
            "Проверяем состояние выпуска",
            "Подписываем и проверяем подпись",
            "Загружаем подписанный APK на GitHub",
            "Публикуем выпуск",
          ]
        : [
            "Проверяем состояние выпуска",
            "Подписываем и проверяем подпись",
            "Загружаем подпись на GitHub",
            "Публикуем выпуск",
          ];
    const items = [];
    let signed = 0;
    let published = 0;
    // Итог выпуска уходит окну сразу после выпуска (main.go, reportItem):
    // строка экрана получает свой значок, не дожидаясь остальных.
    const emitItem = (item) =>
      itemListeners.forEach((cb) => cb({ request_id: requestId, item }));
    for (const tag of tags) {
      const titles = steps(tag);
      const rel = releases.find((r) => r.tag === tag);
      emit(tag, titles);
      await wait(pause);
      if (batchFail && tag.startsWith("android")) {
        const failed = titles.map((_, i) => i === 0);
        emit(tag, titles, failed);
        const item = {
          tag,
          ok: false,
          url: rel?.url,
          message:
            "Сертификат подписи не совпал с эталонным из тега — подписывать этим ключом нельзя",
        };
        emitItem(item);
        items.push(item);
        continue;
      }
      emit(tag, titles, titles.map(() => false));
      const publishes = !tag.startsWith("android") || androidReady;
      const item = {
        tag,
        ok: true,
        signed: true,
        published: publishes,
        url: rel?.url,
        ...(publishes ? {} : { message: androidBlocked }),
      };
      emitItem(item);
      items.push(item);
      signed++;
      if (publishes) published++;
    }
    return {
      ok: true,
      items,
      signed,
      verified: 0,
      published,
      failed: items.filter((i) => !i.ok).length,
      skipped: 0,
    };
  },
  ChooseKeyPlace: async (current) => current,
  ChooseKey: async () => state,
  CreateKey: async () => ({
    ok: false,
    message: "Кадр: создание ключа не выполняется",
  }),
  OpenLink: async () => {},
  ShowInFolder: async () => {},
};

window.go = { main: { App: app } };
window.runtime = {
  // Окно подписывается на «signer:progress» и «signer:batch-item»: стенд
  // запоминает обработчики, чтобы SignAll мог отдать ему те же снимки
  // этапов и итоги выпусков, что и настоящее окно.
  EventsOn: (name, cb) => {
    if (name === "signer:progress") progressListeners.push(cb);
    if (name === "signer:batch-item") itemListeners.push(cb);
    return () => {};
  },
  WindowMinimise() {},
  WindowToggleMaximise() {},
  WindowIsMaximised: async () => false,
  Quit() {},
};

// main.ts подключается динамически: статический импорт выполнился бы раньше
// наших window.go и окно не увидело бы ответов.
void import("../src/main.ts");

// Кадры открытых состояний доводятся теми же нажатиями, что у владельца:
// ?open=<tag> — открыть выпуск, ?pass=<пароль> — ввести пароль и подписать,
// ?file=1 — подписать файл на этом компьютере.
const tick = (ms) => new Promise((r) => setTimeout(r, ms));
const button = (text) =>
  [...document.querySelectorAll("main button")].find((b) =>
    b.textContent.trim().startsWith(text),
  );
function type(input, value) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(
    input,
    value,
  );
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
async function drive() {
  const pass = params.get("pass");
  if (params.get("published") === "1") {
    // Свернутая строка опубликованных выпусков: раскрываем тем же нажатием.
    await tick(1200);
    const link = button("показать");
    if (!link) throw new Error("кадр: нет строки опубликованных выпусков");
    link.click();
    await tick(300);
  }
  if (params.get("keys") === "1") {
    await tick(1200);
    // ?key=missing — с 12а на «Ключи подписи» ведёт «Уже есть ключи».
    const link = button("настроить") ?? button("Уже есть ключи");
    if (!link) throw new Error("кадр: нет строки ключей");
    link.click();
    await tick(400);
  }
  if (params.get("tolist") === "1") {
    // С «Ключей» обратно к выпускам: ?key=missing&keys=1&tolist=1.
    const link = button("К выпускам");
    if (!link) throw new Error("кадр: нет кнопки «К выпускам»");
    link.click();
    await tick(900);
  }
  if (params.get("androidcreate") === "1") {
    // Экран создания ключа Android: из кадра «ключ не выбран» по «Создать».
    await tick(1200);
    const link = button("подписать");
    if (!link) throw new Error("кадр: нет строки выпуска для подписи");
    link.click();
    await tick(800);
    const create = button("Создать");
    if (!create) throw new Error("кадр: нет кнопки «Создать»");
    create.click();
    await tick(400);
  }
  if (params.get("open")) {
    await tick(1200);
    const tag = params.get("open");
    const label = tag.startsWith("desktop")
      ? "Wynd Настольный"
      : tag.startsWith("android")
        ? "Wynd Android"
        : "Wynd Мастерская";
    // Строку ищем по программе и версии: у Мастерской в стенде два черновика
    // (0.4.13 с Linux-пакетами и старый 0.4.5 без них).
    const version = tag.replace(/^[a-z]+-v/, "");
    const row = [...document.querySelectorAll("main .ins-row")].find(
      (r) => r.textContent.includes(label) && r.textContent.includes(version),
    );
    const action = androidSigned ? "опубликовать" : "подписать";
    const link = row
      ? [...row.querySelectorAll("button")].find((b) =>
          b.textContent.trim().startsWith(action),
        )
      : undefined;
    if (!link) throw new Error("кадр: нет строки выпуска для подписи");
    link.click();
    await tick(800);
    if (pass) {
      const input = document.querySelector('main input[type="password"]');
      type(input, pass);
      await tick(200);
      button("Подписать").click();
    } else if (androidSigned && params.get("press") === "1") {
      button(androidReady ? "Опубликовать" : "Проверить подпись").click();
    }
  }
  if (params.get("batch") === "1") {
    // «Подписать всё»: открыть экран; ?bpass=… — ввести пароль и пустить проход.
    await tick(1200);
    const start = button("Подписать всё");
    if (!start) throw new Error("кадр: нет кнопки «Подписать всё»");
    start.click();
    await tick(500);
    const bpass = params.get("bpass");
    if (bpass) {
      type(document.querySelector('main input[type="password"]'), bpass);
      await tick(200);
      button("Подписать всё").click();
      await tick(2600);
    }
  }
  if (params.get("scroll") === "1") {
    // Итог подписи длиннее окна: кадр снимаем у конца экрана, где кнопки.
    await tick(pass ? 1400 : 200);
    document.querySelector("main.ins-body")?.scrollTo(0, 999999);
  }
  if (params.get("file") === "1") {
    await tick(1200);
    button("выбрать").click();
    await tick(500);
    type(
      document.querySelector('main input[type="password"]'),
      pass ?? "frame-password",
    );
    await tick(200);
    button("Подписать").click();
  }
}
void drive();
