# Кадры C260 (вариант А, с текстом про Google) и C262: единый путь настройки и первый кадр «Приложения» — 2026-12-30

Запись проверки по регламенту `docs/regulations/ui-frames.md` §5 и §7. Статус: **второй вариант кадров (вариант А с сохранением текста про Google и откатом Switch в OFF) показан владельцу 30.12.2026, приёмка ожидается** (`«Принимаем»` ещё не получено). Код и кадры находятся в ветке `c260-c262-push` (worktree `dev/wynd-c260-c262-push`); в `main` не влиты.

## История согласования в этой сессии

1. Первая редакция (коммит `0bb58fbf`) была показана владельцу: три подсказки просто выносились из-под ветки `notificationsOn || pushServerUnsetNotice` вниз при OFF, а блок кнопок оставался только для `!distributorPresent`.
2. Владелец 30.12 в 15:12 указал на два приложенных снимка (N2 после клика с горящим ON тумблером и длинной подсказкой и N4 с OFF и кнопками): «Чем отличаются эти состояния? Уведомления выключены. Доставщика нет. Как будто это два экрана одного и того же состояния.»
3. Владелец 30.12 в 15:22 выбрал: **«Вариант А. Но текст про Google надо оставить. Люди должны хотя бы примерно понимать, к чему все эти заморочки с уведомлениями, вместо того, чтобы уведомления просто включились, как это обычно происходит в других приложения.»**
4. Под «вариант А» при разборе имелось в виду: свести выключенные/ненастроенные состояния к одному пути настройки (с кнопками установки/встроенных и списком) и чинить откат ползунка `Switch` в OFF при неудачном включении. Текст про сервисы Google оставлен дословно и показывается на этом едином пути настройки (и при полном отсутствии дистрибьюторов, и при неудаче включения через чужой UP-дистрибьютор).

## 1. Основа

- Маршруты приложения (настоящие Svelte-маршруты без макетов):
  - `/settings/app/notify` — `web/src/routes/settings/app/notify/+page.svelte` (компоненты `FormLayout`, `SettingsRow`, `Switch`, `Hint`, `Button`, `PushInstallBlock` — все существующие);
  - `/settings/app` — `web/src/routes/settings/app/+page.svelte` (`FormLayout`, `SettingsRow`, `Switch`, `Chip`, `Hint` и др. без изменений вёрстки);
  - переход с баннера улицы — `web/src/lib/layouts/StreetLayout.svelte` (вёрстка баннера не менялась).
- Коммит основы (исходник `baseline/`): `cf6d23c252764d6a9154847def137e23be0da2a8` (`origin/main` на момент начала работы 30.12). Кадры основы — `baseline/*.png` (неизменны с первой съёмки), метрики — `baseline/metrics-baseline.json`.
- Решения владельца:
  - **C260 — вариант А с текстом про Google** (15:22): единый экран настройки при выключенных уведомлениях + откат Switch в OFF + сохранённый текст про Google; первый кадр «Приложения» не ждёт сетевой `/notify_prefs`, при сбое сети нет молчаливого отката/записи серверных настроек.
  - **C262** (дословно 30.12): «При удалении выбранного доставщика уведомления выключаются, а дальше путь так, будто уведомления и не были настроены» — отдельного принудительного баннера «Нужно приложение Wynd Push» сразу после удаления нет; баннер улицы остаётся штатным «Уведомления выключены», а при нажатии «Включить» и ответе моста `reason === 'distributor'` выполняется `goto('/settings/app/notify')` на этот единый путь настройки.

## 2. Изменение (точный список отличий кода от `cf6d23c2`)

1. `web/src/routes/settings/app/notify/+page.svelte`:
   - Ветка ON (`{#if notificationsOn || pushServerUnsetNotice}`) не менялась по составу и порядку: существующие три подсказки вынесены дословно (тексты, ссылки, класс `Hint class="mt-8"`) в `{#snippet pushFailureHints()}` и рендерятся на прежнем месте внутри `{#if distributorPresent}`.
   - После ON-ветки стоят две ветки для выключенных уведомлений:
     - `{:else if pushReadFailed}` — только существующая строка `pushError` («Не удалось прочитать настройку уведомлений.»), без кнопок установки и без текста «не установлено» (мы не знаем, установлен ли доставщик, при сбое чтения моста);
     - `{:else}` — **единый путь настройки OFF**: существующий дословный текст про сервисы Google со ссылками «Wynd Push» и «списка доставщиков UnifiedPush» + (если непусто) `pushError` + (если `pushMissing`) существующая `missingHint` + существующий блок кнопок «Установить Wynd Push» / «Использовать встроенные», строка «Или выберите другого доставщика из списка.» и `PushInstallBlock` (при активной установке). Старая отдельная строка «Приложение для доставки уведомлений на телефоне не установлено.» из этого блока убрана как дублирующая.
   - Добавлен флаг `pushReadFailed` в `loadPushStatus()` (`false` при успехе, `true` + `pushMissing = false` + `pushError = 'Не удалось прочитать настройку уведомлений.'` в `catch`).
   - Откат ползунка: добавлено `let switchChecked = $state(false)` и `$effect(() => { if (!pushBusy) switchChecked = distributorPresent ? pushEnabled : builtin !== null && builtin.mode !== 'off'; })`, `Switch` подключён через `bind:checked={switchChecked}`. Пока идёт операция моста (`pushBusy`), локальный клик не перезаписывается; по завершении операции ползунок приводится к фактическому состоянию (после `reason: 'distributor'` возвращается в OFF). Сам компонент `$ui/forms/Switch.svelte` не изменён.
2. `web/src/routes/settings/app/+page.svelte`:
   - `loadAccountPrefs()` убран из `Promise.allSettled` до `firstFrame = true`; после `firstFrame = true` вызывается `void loadAccountPrefs()`.
   - `baseline` и `ready` выставляются только после успешного ответа `fetchAccountNotifyPrefs`; пустой `catch` оставляет локальные значения и держит `ready = false`, поэтому `persistPrefs()` не пишет локальные умолчания поверх серверных.
3. `web/src/lib/layouts/StreetLayout.svelte`:
   - В `handlePushAction()` после `setAndroidPushEnabled(true)` при `result.reason === 'distributor'` вызывается `goto('/settings/app/notify'); return;` (до прежнего `pushHint`).

Новых текстов нет — использованы только дословные строки, уже согласованные владельцем (текст про Google, кнопки, подпись про список, `pushError`, `missingHint`). Новых `$ui`-компонентов, цветов, отступов и шрифтов не добавлено. Вёрстка баннера улицы и ветки включённых уведомлений не тронута.

## 3. Рендер и команда

- Инструмент: `vite dev` реального `web/` + headless Edge (`C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`) по CDP `Page.captureScreenshot` (скрипт `scripts/render-c260-c262-push.mjs`).
- Окно: **390 × 844 CSS px**, **DPR = 2** (PNG 780 × 1688 px), мобильный режим (`mobile: true`), **светлая тема** (`prefers-color-scheme: light`, выбор темы приложения «Как в системе»).
- Сессия засевается через `src/lib/idb/db.ts` (`putSession`), мост `window.__wyndPush` и сеть `/api/v1` + `/notify_prefs` подменены через `Page.addScriptToEvaluateOnNewDocument`, сценарий передаётся через `localStorage.c260c262Scenario`.
- Команды (из корня worktree, после `npm ci` в `web/`):
  - `node scripts/render-c260-c262-push.mjs --out docs/testing/c260-c262-push-frames-2026-12-30 --mode baseline`
  - `node scripts/render-c260-c262-push.mjs --out docs/testing/c260-c262-push-frames-2026-12-30 --mode after`

## 4. Сценарии, изображения и SHA-256

Все кадры `after/` относятся к `cf6d23c2` плюс рабочий diff из раздела 2. Старые PNG `after/` первой редакции перезаписаны снимками второй редакции (первая редакция сохранена в git коммитом `0bb58fbf`).

### 4.1 N1 — сбой чтения моста при загрузке (OFF)

- `baseline/notify-n1-bridge-error.png` — SHA-256 `fd7a37c5fd8aa85d588f8eed66a5e22e5c207429f6666c4227a2397ef46ee128`: тумблер OFF, ложный блок «Приложение для доставки уведомлений на телефоне не установлено.» с кнопками установки.
- `after/notify-n1-bridge-error.png` — SHA-256 `a230c284e73260199dc9ead8bbb4d72f1147058b4e07f3695db14d8100a2dbfa` (не изменился с первой редакции): тумблер OFF, одна строка «Не удалось прочитать настройку уведомлений.», кнопок установки нет (`hasInstallButton = false`, `hasReadError = true`).

![Уведомления N1 — исходный кадр: при ошибке моста показан блок «приложение не установлено»](baseline/notify-n1-bridge-error.png)

![Уведомления N1 — новый кадр: строка ошибки чтения без ложного блока установки](after/notify-n1-bridge-error.png)

### 4.2 N2 — стоит чужой UP-дистрибьютор (ntfy), включение возвращает `reason: 'distributor'` (после реального клика)

- `baseline/notify-n2-distributor-failed-after-tap.png` — SHA-256 `956f6a7a0b30b3529299075b33ff8035e58c811bb4ad3c4c4925828c256d4add`: тумблер визуально ON (старый `$bindable`), подсказки нет.
- `after/notify-n2-distributor-failed-after-tap.png` — SHA-256 `f6750b3d36c66d9b26a99e9f7d3bc551dd1d86869517f8cdaf4cd42622c08649`: **тумблер OFF** (`switchChecked = 'false'` — откат исправлен), ниже текст про Google со ссылками, кнопки «Установить Wynd Push» / «Использовать встроенные» и строка про список. Совпадает побайтово с `after/notify-n5-normal-off-control.png` (обычный OFF с Wynd Push без подписки) — SHA-256 тот же `f6750b3d…`.

![Уведомления N2 — исходный кадр после неудачного включения: тумблер ON и нет подсказки](baseline/notify-n2-distributor-failed-after-tap.png)

![Уведомления N2 — новый кадр после неудачного включения: тумблер откатился в OFF, текст про Google и кнопки пути настройки](after/notify-n2-distributor-failed-after-tap.png)

### 4.3 N3 — в мосте push включён, но подписки нет (`missing` без клика, OFF)

- `baseline/notify-n3-subscription-missing.png` — SHA-256 `2d90f1436073e8d81dccc2c42137300a49b388287f25033c420d1420a927fb9b`: одиночный тумблер OFF без подсказки.
- `after/notify-n3-subscription-missing.png` — SHA-256 `938ecdc61658be66664a3ccb489606b9c36c72d99ac5036d8d9518ecd3e1f82e`: тумблер OFF, текст про Google, под ним `missingHint` («В Wynd Push нет подписки на уведомления для этого телефона. Включите переключатель, чтобы создать её.») и те же кнопки пути настройки.

![Уведомления N3 — исходный кадр: тумблер OFF без подсказки об отсутствии подписки](baseline/notify-n3-subscription-missing.png)

![Уведомления N3 — новый кадр: текст про Google, подсказка об отсутствии подписки и кнопки пути настройки](after/notify-n3-subscription-missing.png)

### 4.4 N4 и N5 — полное отсутствие дистрибьюторов и обычный OFF: тот же единый путь

- `baseline/notify-n4-no-distributor-control.png` — SHA-256 `fd7a37c5fd8aa85d588f8eed66a5e22e5c207429f6666c4227a2397ef46ee128` (OFF, строка «не установлено» и кнопки, текста про Google не было).
- `after/notify-n4-no-distributor-control.png` — SHA-256 `b95356422379b51933f342f3230f39210237e77e1fcf8f4eed53ef3bd154c41a`: тот же единый блок (Google-текст + кнопки + список), без строки «не установлено»; тумблер OFF и неактивен (`disabled`, прозрачность 0.5 — как и было при `!distributorPresent && !builtinOn`).
- Сравнение `after` N2 (после неудачи при стоящем ntfy) и `after` N4: **текст страницы идентичен** (`n2.text === n4.text`, проверено assert'ом в скрипте); пиксельное различие между ними **только в рамке тумблера** (x 668–747, y 122–168 px при DPR 2, 3281 пиксель — разная прозрачность `disabled` у Switch), всё ниже тумблера совпадает побайтово. `n4.text === n5.text` тоже выполняется.

![Контроль N4 — исходный кадр: нет дистрибьюторов, без текста про Google](baseline/notify-n4-no-distributor-control.png)

![Контроль N4 — новый кадр: единый путь настройки с текстом про Google и кнопками](after/notify-n4-no-distributor-control.png)

### 4.5 A1 — экран «Приложение» при медленном сетевом `/notify_prefs` (задержка 6 с; сервер отдаёт `posts: false`, `comments_mine: true`, `reactions: false`)

- `baseline/app-a1-slow-prefs-first-body.png` — SHA-256 `89e7762cd3ff2fda03608eb2b674d7e239c790167c12ff0d95cc265907b5c912`: тело появилось через **7318 мс**, **после** завершения `/notify_prefs` (`prefsDoneBeforeFirstBody = true`).
- `after/app-a1-slow-prefs-first-body.png` — SHA-256 `1f557683161996a3ea926933271d7264101ddbbf5ec664137d6150811045bfad` (не изменился с первой редакции): тело появилось через **1337 мс** при повторной съёмке (в первой съёмке было 933 мс — оба времени до 6-секундного ответа сети; `prefsDoneBeforeFirstBody = false`), на локальных умолчаниях («Новые записи» ON, «Комментарии к моим записям» ON, «Реакции» OFF).
- `after/app-a1-slow-prefs-after-network.png` — SHA-256 `89e7762cd3ff2fda03608eb2b674d7e239c790167c12ff0d95cc265907b5c912` — **побайтово совпадает** с устоявшимся кадром `baseline/app-a1-slow-prefs-after-network.png`: серверный ответ переключает только «Новые записи» в OFF, bbox различия с первым кадром — только область переключателя (x 668–747, y 400–447 px при DPR 2).

![Приложение A1 — исходный первый кадр: тело появилось только через 7318 мс после ответа сети](baseline/app-a1-slow-prefs-first-body.png)

![Приложение A1 — новый первый кадр до ответа сети: настройки по умолчанию](after/app-a1-slow-prefs-first-body.png)

![Приложение A1 — после ответа сети: переключено «Новые записи» на месте без сдвига строк](after/app-a1-slow-prefs-after-network.png)

### 4.6 A2 — сбой сетевого `/notify_prefs`

- `baseline/app-a2-fail-prefs-settled.png` и `after/app-a2-fail-prefs-settled.png` — одинаковый SHA-256 `1f557683161996a3ea926933271d7264101ddbbf5ec664137d6150811045bfad`. В `after` `ready` остаётся `false` при сбое сети, поэтому реактивный `$effect` на локальных умолчаниях не запишет их на сервер (`prefs-writes-a2 = 0`, в скрипте assert `a2PrefsWrites === 0` зелёный).

## 5. Полная таблица SHA-256

Файл `sha256.txt` рядом (`SHA256  относительный/путь`):

| Файл | SHA-256 |
|---|---|
| `baseline/app-a1-slow-prefs-after-network.png` | `89e7762cd3ff2fda03608eb2b674d7e239c790167c12ff0d95cc265907b5c912` |
| `baseline/app-a1-slow-prefs-first-body.png` | `89e7762cd3ff2fda03608eb2b674d7e239c790167c12ff0d95cc265907b5c912` |
| `baseline/app-a2-fail-prefs-settled.png` | `1f557683161996a3ea926933271d7264101ddbbf5ec664137d6150811045bfad` |
| `baseline/notify-n1-bridge-error.png` | `fd7a37c5fd8aa85d588f8eed66a5e22e5c207429f6666c4227a2397ef46ee128` |
| `baseline/notify-n2-before-tap.png` | `2d90f1436073e8d81dccc2c42137300a49b388287f25033c420d1420a927fb9b` |
| `baseline/notify-n2-distributor-failed-after-tap.png` | `956f6a7a0b30b3529299075b33ff8035e58c811bb4ad3c4c4925828c256d4add` |
| `baseline/notify-n3-subscription-missing.png` | `2d90f1436073e8d81dccc2c42137300a49b388287f25033c420d1420a927fb9b` |
| `baseline/notify-n4-no-distributor-control.png` | `fd7a37c5fd8aa85d588f8eed66a5e22e5c207429f6666c4227a2397ef46ee128` |
| `baseline/notify-n5-normal-off-control.png` | `2d90f1436073e8d81dccc2c42137300a49b388287f25033c420d1420a927fb9b` |
| `after/app-a1-slow-prefs-after-network.png` | `89e7762cd3ff2fda03608eb2b674d7e239c790167c12ff0d95cc265907b5c912` |
| `after/app-a1-slow-prefs-first-body.png` | `1f557683161996a3ea926933271d7264101ddbbf5ec664137d6150811045bfad` |
| `after/app-a2-fail-prefs-settled.png` | `1f557683161996a3ea926933271d7264101ddbbf5ec664137d6150811045bfad` |
| `after/notify-n1-bridge-error.png` | `a230c284e73260199dc9ead8bbb4d72f1147058b4e07f3695db14d8100a2dbfa` |
| `after/notify-n2-before-tap.png` | `f6750b3d36c66d9b26a99e9f7d3bc551dd1d86869517f8cdaf4cd42622c08649` |
| `after/notify-n2-distributor-failed-after-tap.png` | `f6750b3d36c66d9b26a99e9f7d3bc551dd1d86869517f8cdaf4cd42622c08649` |
| `after/notify-n3-subscription-missing.png` | `938ecdc61658be66664a3ccb489606b9c36c72d99ac5036d8d9518ecd3e1f82e` |
| `after/notify-n4-no-distributor-control.png` | `b95356422379b51933f342f3230f39210237e77e1fcf8f4eed53ef3bd154c41a` |
| `after/notify-n5-normal-off-control.png` | `f6750b3d36c66d9b26a99e9f7d3bc551dd1d86869517f8cdaf4cd42622c08649` |

## 6. Результат осмотра и автоматических проверок

- Все кадры `baseline/` и все показанные `after/` второй редакции просмотрены глазами.
- Автоматические проверки кода в worktree после правки второй редакции:
  - `npm run check:ui` — OK;
  - `npx eslint` по трём изменённым файлам — 0 замечаний; `prettier --write` применён;
  - `npm run check` (`svelte-check --fail-on-warnings`) — **0 errors, 0 warnings**;
  - `npx vitest run src/lib/push src/lib/settings src/lib/android` — **20 файлов, 127 тестов passed** (прогон первой редакции; правка второй редакции затрагивает разметку/состояние `+page.svelte`, покрыто `svelte-check`, `check:ui` и браузерными assert'ами рендер-скрипта).
- Браузерные assert'ы `scripts/render-c260-c262-push.mjs --mode after` (все зелёные, `RENDER_AFTER_OK`, `runtimeErrors = 0`):
  - N1: `hasReadError`, нет `hasFalseNotInstalled` и `hasInstallButton`;
  - N2: `switchChecked === 'false'`, `hasDistributorMissingHint`, `hasInstallButton`, нет `hasFalseNotInstalled`;
  - N3: `switchChecked === 'false'`, `hasMissingSubscriptionHint`, `hasInstallButton`;
  - N2 текст === N4 текст === N5 текст;
  - A1: `prefsDoneBeforeFirstBody === false`, `a1FirstMs = 1337 < 2500`;
  - A2: `a2PrefsWrites === 0`.

## 7. Границы проверки

1. Снято на vite dev в desktop Edge с мобильным viewport и синтетическими `window.__wyndPush`/`fetch` (стенд рендера, не живой телефон и не окно Wails). Живая проверка на OPPO выполняется после «Принимаем», вливания и сборки релиза/тестовой сборки.
2. Разница активности Switch на едином OFF-экране: при полном отсутствии дистрибьюторов (`distributorPresent === false`, встроенный OFF) Switch неактивен (существующий `disabled` и opacity 0.5), а при стоящем чужом UP-дистрибьюторе — активен, чтобы пользователь мог нажать его (при отказе моста он откатывается в OFF). Ниже тумблера блоки пиксельно совпадают.
3. Сценарий перехода с баннера улицы (`StreetLayout` → `goto('/settings/app/notify')`) проверен типами/стражами; его целевой экран — тот же самый маршрут `/settings/app/notify` в состояниях N2/N4 выше.

## 8. Ответ владельца

- Смысл: решения владельца получены — C262 (удалённый дистрибьютор → обычные выключенные уведомления и штатный путь настройки), C260 (вариант А с сохранением текста про Google и откатом Switch в OFF, ответ «Вариант А. Но текст про Google надо оставить…» 30.12 в 15:22). Этот ответ по смыслу получен до пересъёмки и служит основой второй редакции; приёмка конкретных визуальных кадров второй редакции фиксируется отдельно.
- Кадры второй редакции: показаны владельцу в чате 30.12.2026 со ссылкой на этот README. Явное «Принимаем» / «Принято» / «Да» по кадрам второй редакции **ещё не получено** — при получении дописать сюда дословно, дату/время и зафиксировать хеши утверждённых кадров в реестре основ `docs/visual/` (по §5.4 регламента).
