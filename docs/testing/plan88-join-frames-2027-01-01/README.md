# План 88 — единое поле «Адрес сервера или приглашение» на «Войти на сервер»: кадры на приёмку (01.01.2027)

**Статус: кадры сняты на настоящем рендере и показаны владельцу 01.01.2027; ждут выбора варианта (А или Б) и явного «Принимаем».**
Код в `main` не влит. Временная разметка для съёмки не коммитилась и сразу после съёмки откачена:
`web/src/routes/join/+page.svelte` в worktree идентичен HEAD.

## Задача и место

- План 88 «Единое поле адреса и ссылок (приглашение / быстрый вход)» — `docs/plans/desktop.plans.md`, раздел `# 88`.
  Статус в `docs/plans/desktop/index.md`: категория «Wynd Настольный», «Реализация и кадры впереди; в main вливать только после принятия кадров».
- Ветка `plan88-join-field`, worktree `D:/Local/Git/wynd/dev/wynd-plan88-join`, база от `origin/main` `c17e255c`,
  HEAD при съёмке `7006f716e992cc85c5bc5f38f7fa64fcb876834e` (коммит строки реестра «в работе»). `sourceCommit` и SHA-256 снятого файла маршрута записаны в `geometry-a.json` / `geometry-b.json`.
- Экран: «Войти на сервер» — `web/src/routes/join/+page.svelte`, только ветка `adding` (`/join?from=servers`).
  Ветка `title="Регистрация"` (`:else`, не-`adding`) в съёмку и в план 88 не входит и не менялась.

## Утверждённая основа

- Плашка и экран `/join`: `docs/testing/serverplate-frames-2026-12-28/`, кадры `join-390-ready.png` и `join-390-invite.png`
  (а также остальные состояния `join-390-*` того протокола). Вёрстка принята владельцем **28.12.2026 («Принимаем»)**,
  код перенесён в `main` cherry-pick `0a8e466b`.
- Основа входа 11.12: `docs/testing/login-unify-2026-12-10/`, коммит приёмки владельцем `d4f2d402` («Принимаем», смысл и вёрстка).
- Ориентир подписи и placeholder единого поля (по плану 88): уже принятое поле «Адрес сервера или приглашение» с
  `placeholder="wynd.example.org"` на стартовых экранах `web/src/routes/dev/smoke/android-startup/+page.svelte` и
  `cmd/wynd-desktop/frontend/src/App.svelte`.

### Доказательство эквивалентности стенда принятой основе

Прогон `WYND_PLAN88_MODE=baseline` на неизменённом `+page.svelte` (HEAD) дал два кадра, **побайтово совпадающие**
с принятыми 28.12 (`approvedMatch` в `baseline-geometry.json`, `identicalToApproved: true`):

| Файл основы в папке протокола | SHA-256 снятого `base-*.png` | SHA-256 принятого 28.12 файла | Сверка |
|---|---|---|---|
| `base-390-ready.png` | `651408767dd54f38eec9ccdf4fb647cbc62763bb8d5d65e7845e52d2e9edb37e` | `651408767dd54f38eec9ccdf4fb647cbc62763bb8d5d65e7845e52d2e9edb37e` | `identicalToApproved: true` |
| `base-390-invite.png` | `af0467773ee6cd9cf7ab73ae7443699d0d96d17ac7dca8f02325f52d1481c07c` | `af0467773ee6cd9cf7ab73ae7443699d0d96d17ac7dca8f02325f52d1481c07c` | `identicalToApproved: true` |

Это подтверждает, что фикстура `__wyndAndroid`, перехват `/api/v1/instance` и headless Edge в `scripts/render-plan88-frames.mjs`
воспроизводят ровно тот рендер, на котором была дана приёмка 28.12.

## Изменение (точный список отличий от основы)

Экран собран только из существующих `FormLayout`, `ServerPlate`, `Label`, `Input`, `Hint`, `Button`; новых классов, стилей,
компонентов в `$ui` и правил в `app.css` не добавлено.

### Общее для обоих вариантов (и А, и Б)

1. Подпись «Адрес сервера» заменена на «Адрес сервера или приглашение» (как на стартовых экранах обёрток).
2. Поле адреса сохранило все принятые пропсы `active mono small type="text" spellcheck="false"` и `bind:value={address}`;
   добавлены только `placeholder="wynd.example.org"`, `aria-label="Адрес сервера или приглашение"`, `autocomplete="off"`
   (по образцу стартового поля).
3. Удалён весь блок «Есть приглашение»: его `<Label class="mt-16">Есть приглашение</Label>`, второе поле ввода ссылки
   (`placeholder="вставьте ссылку"`, `bind:value={linkText}`) и подсказка при `blocked`
   «Ссылку в круг даёт любой его участник, на сервер — тот, кто его держит.».
4. Кнопки «Сканировать QR-код» (`variant="ghost" class="mt-16"`) и «Фото с QR-кодом» (`variant="ghost"`) сохранены без
   переименований и показаны **при любом `registration_mode`**, в том числе при `closed`.
   **Это явное отличие поведения видимости:** в основе весь блок с этими кнопками был скрыт при `registration_mode === 'closed'`
   (см. кадр `closed` ниже). Вариант А и вариант Б показывают их на `closed` одинаково; подтверждается вместе с выбором варианта.
5. `ServerPlate` (`top=14`), поясняющая подсказка при `invite`/`closed`
   («Для регистрации нужна ссылка-приглашение. Если вы уже на этом сервере — войдите своей почтой.» / «Регистрация на этом сервере закрыта. …»),
   поле «Почта» и «Получить код», нижняя подсказка про хранение незашифрованными со ссылкой «запустите свой» и нижний блок
   `{#if error}<Hint class="mt-8">{error}</Hint>{/if}` сохранены с прежними текстами, компонентами и отступами (`mt-16`, `mt-8`).

### Вариант А — кнопки QR сразу под единым полем (рекомендуемый)

Порядок в `FormLayout`:
`ServerPlate` → Label и единое поле → поясняющая подсказка `blocked` (только `invite`/`closed`) → «Сканировать QR-код»,
«Фото с QR-кодом» → Label «Почта», поле почты, «Получить код», нижние подсказки → Hint ошибки (`error`).

- Смысл раскладки: группа «куда идти» (адрес/ссылка, сканер и фото кода) собрана вместе у одного поля — буквально по фразе плана
  «кнопки … оставить у того же поля» и по аналогии со стартовым экраном.
- Цена: блок «Почта» и «Получить код» смещён вниз относительно основы (на `ready` `mail.y` 375.9 вместо 244.8,
  `code.y` 484.9 вместо 353.8; на `invite` 429.4 / 511.7 вместо 298.3 / 380.5).

### Вариант Б — «Почта» на прежнем месте, кнопки QR внизу вместо старого блока ссылки

Порядок в `FormLayout`:
`ServerPlate` → Label и единое поле → поясняющая подсказка `blocked` и блок «Почта»/«Получить код» с нижними подсказками
(ровно прежней структурой) → «Сканировать QR-код», «Фото с QR-кодом» внизу (на месте удалённого блока «Есть приглашение», но без
заголовка и второго поля) → Hint ошибки (`error`).

- Смысл раскладки: минимальное отступление от принятой основы — главный путь входа почтой не сдвигается ни на пиксель.
- Геометрия совпадает с основой: на `ready` `mail.y = 244.8`, `code.y = 353.8`; на `invite` и `closed` `mail.y = 298.3`,
  `code.y = 380.5` (в замерах основы `baseline-geometry.json` — те же 244.8 / 353.8 и 298.3 / 380.5).
- Отличие от А: две ghost-кнопки QR визуально отделены от единого поля основным действием «Получить код» и нижней подсказкой.

## Рендер

- Скрипт: `scripts/render-plan88-frames.mjs` (сам ищет свободный TCP-порт, запускает `vite dev` для `web/` и гасит его с браузером в `finally`).
- Инструменты: Vite 8.4.0 из `web/node_modules` этого worktree (свой `npm ci`, не junction), настоящий Node
  `C:/Program Files/nodejs/node.exe` (шим `node` в PATH среды агента не используется), headless Microsoft Edge
  (`C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`, `--headless=new`) по CDP WebSocket (`Page.captureScreenshot`,
  `captureBeyondViewport: false` — кадр целиком за один снимок, без склейки).
- Доступ по HTTP: `http://127.0.0.1:<случайный свободный порт>/join?from=servers&mock=<сцена>&server=<https-адрес>`.
  Не `file://`. Порты в JSON — локальные порты разовых запусков съёмки, уже остановлены.
- Параметры окна: **390×780** (`mobile: true`) и **900×700** (`mobile: true` — окно того же метода, меняется только ширина/высота viewport);
  DPR 1 (`--force-device-scale-factor=1`, `deviceScaleFactor: 1`), светлая тема (`prefers-color-scheme: light`),
  `prefers-reduced-motion: reduce`, `--force-color-profile=srgb`, `--hide-scrollbars`.
- Фикстуры в браузере (`Page.addScriptToEvaluateOnNewDocument`, в исходники приложения не попадают):
  - `window.__wyndAndroid` с протоколом версии — чтобы `ADD_SERVER_IN_APP` был истинен и `/join?from=servers` не уводило на
    `/settings/servers` по правилу C69 для браузера;
  - перехват `window.fetch` для пути `/api/v1/instance`: ответ `name: "Дом Ани"`, `version: "0.78.0"`,
    `registration_mode` по `mock` (`open` / `invite` / `closed`); при `mock=unavailable` — `TypeError('Failed to fetch')`,
    при `mock=checking` — задержка ответа 5 с. Другие сетевые вызовы идут штатно (страница только читает карточку сервера).
- Адреса серверов в кадрах вымышленные в зоне `.example.org` (`home.example.org`, `invite.example.org`, `closed.example.org`,
  `offline.example.org`, `checking.example.org`, чужой `other.example.org`); адреса и данные из `myenv` не использовались.
- Сцены:
  - `empty` — после загрузки адрес стёрт через нативный сеттер значения input с событиями `input`/`change`/`blur` (жест очистки поля):
    видны placeholder `wynd.example.org`, пустой зарезервированный слот плашки и пассивная кнопка «Получить код».
    Примечание: без очистки при открытии `/join?from=servers` действующий `onMount` заполняет поле хостом текущей страницы (`displayHost('')`).
  - `ready`, `invite`, `closed`, `unavailable` — сразу после перехода по ссылке с параметром `server=` (`onMount` ставит адрес и вызывает `checkServer`).
  - `checking` — `mock=checking`, снимок в момент `aria-busy="true"` слота плашки («Проверяем связь…»).
  - `foreign-link` — на доступном сервере `home.example.org` в единое поле диспатчится настоящее `ClipboardEvent('paste')` с текстом
    `https://other.example.org/invite/abc12345`. Срабатывает действующий в исходнике `onAddressPaste` → `foreignWyndLinkOrigin` →
    `foreignLinkError`, и внизу формы появляется штатный Hint «Ссылка ведёт на другой сервер (https://other.example.org) — откройте её там»
    (маршрут не уходит на чужой сервер).

## Команды съёмки и связь с исходником

Команды из корня worktree (`PATH` с настоящим `nodejs` — чтобы дочерний процесс Vite не подхватывал шим `node`):

```bash
PATH="/c/Program Files/nodejs:$PATH" WYND_PLAN88_MODE=baseline WYND_PLAN88_OUT=docs/testing/plan88-join-frames-2027-01-01 node scripts/render-plan88-frames.mjs
PATH="/c/Program Files/nodejs:$PATH" WYND_PLAN88_MODE=a WYND_PLAN88_OUT=docs/testing/plan88-join-frames-2027-01-01 node scripts/render-plan88-frames.mjs
PATH="/c/Program Files/nodejs:$PATH" WYND_PLAN88_MODE=b WYND_PLAN88_OUT=docs/testing/plan88-join-frames-2027-01-01 node scripts/render-plan88-frames.mjs
```

Разметка вариантов временно подставлялась в `web/src/routes/join/+page.svelte` между неизменными `ServerPlate` и `{#if error}`
из того же файла (куски `Hint`, email-блоков и двух `Button` скопированы из исходника один в один, менялся только порядок и подпись поля).

- Базовый `+page.svelte` на HEAD (`7006f716e992cc85c5bc5f38f7fa64fcb876834e`): идентичен файлу ветки.
- SHA-256 `web/src/routes/join/+page.svelte`, с которого снят вариант А (`capturedRouteSha256` в `geometry-a.json`):
  `f039b361ec72b3bf41d05539fe383ee3e72925827c8a95becf7f8fe626b92a47`
- SHA-256 `web/src/routes/join/+page.svelte`, с которого снят вариант Б (`capturedRouteSha256` в `geometry-b.json`):
  `cf40b0445cf4b9d40638317bf7cb896a59baf6f9bdb1e7d8afd4ac9c57648dd2`
- После съёмки файл маршрута откачен (`git checkout -- web/src/routes/join/+page.svelte`, `git diff` по нему пуст).
- Временная разметка кадров **не содержит финального единого обработчика разбора текста при `change`/Enter** (обработчики оставлены
  исходные); полная логика единого поля пишется после приёмки и проверяется повторным съёмом на совпадение с принятыми PNG ниже.

## Кадры варианта А (SHA-256 и замеры)

Колонки замеров: `mail.y / code.y` — верхний Y подписи «Почта» и кнопки «Получить код»; `qr.y` — верх «Сканировать QR-код»;
`lastBottom` — нижний край последней видимой кнопки на экране. Во всех строках обеих таблиц `addrLabel.y = 164`,
`addrInput.y = 184.7`, слот плашки `slot.y = 48`, `slot.h = 100`.

### А — 390×780

| Файл | Сцена | SHA-256 | mail.y / code.y | qr.y | lastBottom | codeDisabled |
|---|---|---|---|---|---|---|
| `p88-a-390-empty.png` | `empty` | `2df43c0d34f81398cfe1d398884b616b5482803a27c6b7a87866884daee5940e` | 375.9 / 484.9 | 244.8 | 534.5 | true |
| `p88-a-390-ready.png` | `ready` | `7cf70e5733bc1633c17b6c2e1dbe9c3dc408f5f8a0273e7e7d4fbacd5ae7638c` | 375.9 / 484.9 | 244.8 | 532.5 | false |
| `p88-a-390-invite.png` | `invite` | `1131c594d7b7c63aa71582357fbd4d6dacc32d5b891d8515aa39013ec5e07b2f` | 429.4 / 511.7 | 298.3 | 559.2 | false |
| `p88-a-390-closed.png` | `closed` | `ad0f4b9b81180097c2d489ec0f258125c9b19c2a14d90a841591e1f146b2ff31` | 429.4 / 511.7 | 298.3 | 559.2 | false |
| `p88-a-390-unavailable.png` | `unavailable` | `3cdd315b868f2cb94f92a86c2a921df1960dddeefaa1fefdc9220c77d450abd2` | 375.9 / 484.9 | 244.8 | 534.5 | true |
| `p88-a-390-checking.png` | `checking` | `8df02e119f01e72e1bc56436e91b75977ea00493d96e492678ff576357dbce33` | 375.9 / 484.9 | 244.8 | 534.5 | true |
| `p88-a-390-foreign-link.png` | `foreign-link` | `6315cfa3b471dbfdc4694eb64433b84f213b6ede31734add01c14dbd78e20244` | 375.9 / 484.9 | 244.8 | 532.5 | false |

### А — 900×700

| Файл | Сцена | SHA-256 | mail.y / code.y | qr.y | lastBottom | codeDisabled |
|---|---|---|---|---|---|---|
| `p88-a-900-empty.png` | `empty` | `bcbd47560c8bbf055940398ed49f0bda7767b5dfc2fb54d1d5d6749ec4776f48` | 375.9 / 484.9 | 244.8 | 534.5 | true |
| `p88-a-900-ready.png` | `ready` | `6deb378d02f84eaac61487705600187f5c0654a653d29cacf1019a90e3d5537a` | 375.9 / 484.9 | 244.8 | 532.5 | false |
| `p88-a-900-invite.png` | `invite` | `01257da13cea1cea49071c24c055080d14a58aec725f69c5ad6a0798865d42d3` | 410.7 / 492.9 | 279.5 | 540.5 | false |
| `p88-a-900-closed.png` | `closed` | `b4f21a0cb3a10ed63bb72486fdde28b54c271054b50009042493121eb21346b7` | 410.7 / 492.9 | 279.5 | 540.5 | false |
| `p88-a-900-unavailable.png` | `unavailable` | `8912319c4b8e37775e8288ca21910a4002bd0f29a44c50e8cfec8aaf414b712b` | 375.9 / 484.9 | 244.8 | 534.5 | true |
| `p88-a-900-checking.png` | `checking` | `c620187df7d53f2d5275ea04db0d6624f2c14a28b56c7bc1ef392214ea0dd397` | 375.9 / 484.9 | 244.8 | 534.5 | true |
| `p88-a-900-foreign-link.png` | `foreign-link` | `5c5d2e1d3e67469c9aaed93a3abe758086e30b256968405ce6690c00032949c5` | 375.9 / 484.9 | 244.8 | 532.5 | false |

## Кадры варианта Б (SHA-256 и замеры)

### Б — 390×780

| Файл | Сцена | SHA-256 | mail.y / code.y | qr.y | lastBottom | codeDisabled |
|---|---|---|---|---|---|---|
| `p88-b-390-empty.png` | `empty` | `3b8efdb5e5d46a627d6e42d80cd1e9f3cd196f92d45f9d6497121e0cadffd703` | 244.8 / 353.8 | 464.8 | 580 | true |
| `p88-b-390-ready.png` | `ready` | `dc71ca983f61f6759d1eae08d35a4678facd6f51b6978abdc2810848be6e9fa0` | 244.8 / 353.8 | 462.8 | 578 | false |
| `p88-b-390-invite.png` | `invite` | `e513014a8ed973e4d0aec23bb94e09ebf046de512109f8ab64a17f363d979d16` | 298.3 / 380.5 | 444.1 | 559.2 | false |
| `p88-b-390-closed.png` | `closed` | `d85e29e0b2ed43863e9b6f45c69329d0e163e709b44b0b40f94393becbb13bb0` | 298.3 / 380.5 | 444.1 | 559.2 | false |
| `p88-b-390-unavailable.png` | `unavailable` | `357f1d1d42eb354cf0f05149c5ff991d54c34f311ccfc065a5f604c10587997e` | 244.8 / 353.8 | 464.8 | 580 | true |
| `p88-b-390-checking.png` | `checking` | `187c54610f7428707e67942f21b6a91dde49043db7da61d32c2e2baf2619d119` | 244.8 / 353.8 | 464.8 | 580 | true |
| `p88-b-390-foreign-link.png` | `foreign-link` | `ce146161ebdae2a0655eef640737753ded8a444eff5140e39e005e85ee673fef` | 244.8 / 353.8 | 462.8 | 578 | false |

### Б — 900×700

| Файл | Сцена | SHA-256 | mail.y / code.y | qr.y | lastBottom | codeDisabled |
|---|---|---|---|---|---|---|
| `p88-b-900-empty.png` | `empty` | `0017cccb88372c4d8265dfb31e041e6398630dc59dfe750654a1cd10ce2d23a8` | 244.8 / 353.8 | 446.1 | 561.2 | true |
| `p88-b-900-ready.png` | `ready` | `109f687931abcd7d6d0d111c7eff9db963b9369a0c68ea38e485dc683ccb7dd5` | 244.8 / 353.8 | 444.1 | 559.2 | false |
| `p88-b-900-invite.png` | `invite` | `3d1967ede032689a5c9e7f0f81f9ab7a57df9691290ffc34804a196ffa0ad63c` | 279.5 / 361.8 | 425.3 | 540.5 | false |
| `p88-b-900-closed.png` | `closed` | `febe4611ce96c85070d2031302a4f73bd6668275f6df5b880cba5c54d1bec8d0` | 279.5 / 361.8 | 425.3 | 540.5 | false |
| `p88-b-900-unavailable.png` | `unavailable` | `171dc577fdcbb4c4d0c48b0813cccd2b007378d80f3ea5ec4147c6a4f69c1997` | 244.8 / 353.8 | 446.1 | 561.2 | true |
| `p88-b-900-checking.png` | `checking` | `e2fba80cdebc7b07d301daeec3dfdfec3651249459418961dd70602381a1c27b` | 244.8 / 353.8 | 446.1 | 561.2 | true |
| `p88-b-900-foreign-link.png` | `foreign-link` | `46fdf6a4791cdb44ea03f49280eb1bfc4474285a1a368faf5118932b02eee2c2` | 244.8 / 353.8 | 444.1 | 559.2 | false |

## Результаты осмотра и автоматических проверок

### Автоматические проверки (встроены в скрипт съёмки и проверены по JSON)

- `runtimeErrors` — пустые массивы в `geometry-a.json` и `geometry-b.json` (0 ошибок JS за весь прогон каждого варианта).
- `overflowX = false` на всех 28 новых кадрах (ни 390, ни 900 горизонтальной прокрутки нет).
- `formBodyOverflowY = false` на всех 28 новых кадрах (`.form-body` не прокручивается вертикально; весь контент виден без прокрутки).
- Неизменность геометрии поля адреса и плашки: во всех 14 сценах варианта А и во всех 14 сценах варианта Б `slot.y = 48`,
  `slot.h = 100`, `addrLabel.y = 164`, `addrInput.y = 184.7` — переход между `empty`, `ready`, `invite`, `closed`, `unavailable`,
  `checking` и `foreign-link` не двигает поле адреса и кнопки QR (резерв высоты `ServerPlate` держит геометрию).
- Состояние кнопки «Получить код»: `codeDisabled = true` в сценах `empty`, `unavailable`, `checking` и `false` в `ready`,
  `invite`, `closed` и `foreign-link` — совпадает с принятой логикой `canSendCode` и C240.

### Осмотр глазами PNG (открыты и просмотрены агентом до показа владельцу)

- Вариант А: `p88-a-390-ready.png`, `p88-a-390-invite.png`, `p88-a-390-closed.png`, `p88-a-390-empty.png`,
  `p88-a-390-unavailable.png`, `p88-a-390-checking.png`, `p88-a-390-foreign-link.png`, `p88-a-900-ready.png` — осмотрены все 8.
- Вариант Б: `p88-b-390-ready.png`, `p88-b-390-invite.png`, `p88-b-390-closed.png`, `p88-b-900-ready.png` — осмотрены 4
  (остальные состояния Б совпадают по вёрстке блоков с соответствующими кадрами А и замерами Б).
- Что проверено глазами: шапка «Войти на сервер» с кнопкой назад и её отступы не изменились; подпись «АДРЕС СЕРВЕРА ИЛИ ПРИГЛАШЕНИЕ»
  идёт в одну строку без переноса и обрезки и на 390, и на 900; типографика Label/Input/Hint/Button и размеры полей те же, что в основе;
  подсказки `invite`/`closed` корректно переносятся в две строки на 390 и в одну строку на 900 (отсюда сдвиг `mail.y` между 390 и 900 на
  этих двух сценах — 18.7 px разницы высоты текста подсказки, а не скачок плашки или поля); плашки «Дом Ани» (три строки),
  «Сервер не отвечает», «Проверяем связь…» вписываются в слот без наложения на подпись поля; placeholder `wynd.example.org` на `empty`
  читается и не переполняет поле; на `foreign-link` нижняя подсказка про чужой сервер переносится в две строки и целиком помещается на экране
  ниже подсказки про хранение данных; ни на одном осмотренном кадре нет наложения текста, обрезки кнопок или внешнего скролла страницы.

### Границы проверки (что эти кадры НЕ подтверждают)

1. Это настоящий рендер **веб-маршрута** `web/src/routes/join/+page.svelte` в Chromium (Edge), а не снимок окна Wails Настольного и не
   снимок WebView на Android-устройстве. Маршрут общий для клиентов и собран из тех же компонентов Wynd UI, но окружение — браузерное
   (`vite dev` с `__wyndAndroid`-фикстурой), с фиктивными ответами `/api/v1/instance`. Живая проверка на настоящем сервере/окне —
   отдельный этап после принятия кадров и реализации.
2. Кадры подтверждают **вёрстку** состояний и наличие подсказки о чужой ссылке при штатной вставке (`paste`). Они не подтверждают
   финальную логику единого разбора ссылок (объединение `openLinkText`/`applyLoginLink`/`onAddressPaste`, набранный вручную URL,
   сброс состояния ссылки при ручном редактировании, переход `goto` по своему приглашению, единый путь камеры и фото) — она будет
   проверена тестами и прогонами на этапе реализации до вливания в `main`.

## Показ в чате

Первая отправка (из `dev/wynd-plan88-join/...`) у владельца в RC-чате не отрисовалась — по регламенту §5 `ui-frames.md` путь показа должен быть в основном дереве `D:/Local/Git/wynd/docs/testing/...`. Для повторного показа папка скопирована без коммита (untracked, хеши побайтово совпадают) в `D:/Local/Git/wynd/docs/testing/plan88-join-frames-2027-01-01/`; вставки Markdown в чате ведут туда. Untracked-копию в основной копии удалить перед её `git merge --ff-only` после вливания ветки (коммит в основной копии не делать).

## Ответ владельца

Ожидается ответ владельца на показанные в чате кадры 01.01.2027:

- выбор варианта расположения кнопок QR — **А** (под единым полем) или **Б** (внизу, с «Почта»/«Получить код» на принятых местах);
- отдельно подтверждение, что кнопки «Сканировать QR-код» и «Фото с QR-кодом» теперь видны и при `registration_mode === 'closed'`;
- приёмка смысла и вёрстки — только явными словами владельца («Принимаем», «Принимаем А» / «Принимаем Б» с явной приёмкой).

Записано дословно после ответа: _(ожидается)_.
