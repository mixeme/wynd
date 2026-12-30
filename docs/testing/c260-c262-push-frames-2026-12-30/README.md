# Кадры C260 (вариант А) и C262: ошибки моста и дистрибьютора, первый кадр «Приложения» — 2026-12-30

Запись проверки по регламенту `docs/regulations/ui-frames.md` §5 и §7. Статус: **кадры показаны владельцу 30.12.2026, приёмка ожидается** (`«Принимаем»` ещё не получено). Код и кадры находятся в ветке `c260-c262-push` (worktree `dev/wynd-c260-c262-push`); в `main` не влиты.

## 1. Основа

- Маршруты приложения (настоящие Svelte-маршруты без макетов):
  - `/settings/app/notify` — `web/src/routes/settings/app/notify/+page.svelte` (компоненты `FormLayout`, `SettingsRow`, `Switch`, `Hint`, `Button`, `PushInstallBlock` — все существующие);
  - `/settings/app` — `web/src/routes/settings/app/+page.svelte` (`FormLayout`, `SettingsRow`, `Switch`, `Chip`, `Hint` и др. без изменений вёрстки);
  - переход с баннера улицы — `web/src/lib/layouts/StreetLayout.svelte` (вёрстка баннера не менялась).
- Коммит основы (исходник `baseline/`): `cf6d23c252764d6a9154847def137e23be0da2a8` (`origin/main` на момент начала работы 30.12). Кадры основы — `baseline/*.png`, метрики — `baseline/metrics-baseline.json`.
- Решения владельца, по которым сделан вариант:
  - **C260 — вариант А** (ответ владельца 30.12 «Вопрос 2. А»):
    1. показывать уже существующие подсказки `pushError` («Не удалось прочитать настройку уведомлений.»), `pushDistributorMissing` (текст про сервисы Google со ссылками на Wynd Push и список UnifiedPush) и `missingHint` («В … нет подписки…») также при выключенном тумблере;
    2. при ошибке чтения моста не показывать ложный блок «Приложение для доставки уведомлений на телефоне не установлено» с кнопками установки;
    3. на экране «Приложение» первый кадр не ждёт сетевой `/notify_prefs`, а при сбое сети нет молчаливого отката серверных настроек на умолчания с записью их на сервер.
  - **C262** (дословное решение владельца 30.12): «При удалении выбранного доставщика уведомления выключаются, а дальше путь так, будто уведомления и не были настроены» — отдельного принудительного баннера «Нужно приложение Wynd Push» сразу после удаления нет; баннер улицы остаётся штатным «Уведомления выключены» (`disabled`), а при нажатии «Включить», когда мост возвращает `reason === 'distributor'`, выполняется переход `goto('/settings/app/notify')` на экран «Уведомления», где видна подсказка с путём дальше.

## 2. Изменение (точный список отличий кода)

1. `web/src/routes/settings/app/notify/+page.svelte`:
   - Три существующих блока подсказок вынесены дословно (тексты, ссылки, класс `Hint class="mt-8"` и порядок `pushDistributorMissing` → `pushError` → `pushMissing` неизменны) в `{#snippet pushFailureHints()}`.
   - Внутри прежней ветки `{#if notificationsOn || pushServerUnsetNotice}` → `{#if distributorPresent}` стоит `{@render pushFailureHints()}` — там, где они уже были.
   - Добавлен `{#if !(notificationsOn || pushServerUnsetNotice)}{@render pushFailureHints()}{/if}` после внешней ветки — те же подсказки видны при выключенном тумблере (и под блоком установки, если оба условия сработали, как раньше для ветки OFF). Двойного вывода нет.
   - Добавлен флаг `pushReadFailed`: в `loadPushStatus()` ставится `false` при успешном ответе моста и `true` (вместе с `pushMissing = false` и `pushError = 'Не удалось прочитать настройку уведомлений.'`) в `catch`. Ветка блока установки заменена с `{:else if !distributorPresent}` на `{:else if !distributorPresent && !pushReadFailed}`.
2. `web/src/routes/settings/app/+page.svelte`:
   - `loadAccountPrefs()` убран из `Promise.allSettled` до `firstFrame = true`; после `firstFrame = true` вызывается `void loadAccountPrefs()` — как уже гласил комментарий функции («после первого кадра: они меняют только положения переключателей, не высоту»).
   - Внутри `loadAccountPrefs()` `baseline` и `ready` выставляются в `true` только после успешного ответа `fetchAccountNotifyPrefs`; пустой `catch` оставляет локальные значения и держит `ready = false`, поэтому `persistPrefs()` (`if (!ready || !baseline) return;`) не запишет локальные умолчания поверх серверных настроек.
3. `web/src/lib/layouts/StreetLayout.svelte`:
   - В `handlePushAction()` после `setAndroidPushEnabled(true)` при `result.reason === 'distributor'` вызывается `goto('/settings/app/notify'); return;` (до прежней ветки `result.enabled && result.sync?.anyRegistered` и установки `pushHint`).

Чего правка **не касается**: новых текстов, новых `$ui`-компонентов, новых цветов, отступов, шрифтов, шапок и строк экранов не добавлено. Вёрстка баннера улицы не тронута.

## 3. Рендер и команда

- Инструмент: `vite dev` реального `web/` + headless Edge (`C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`) по CDP `Page.captureScreenshot` (скрипт `scripts/render-c260-c262-push.mjs`).
- Окно: **390 × 844 CSS px**, **DPR = 2** (PNG 780 × 1688 px), мобильный режим (`mobile: true`), **светлая тема** (`prefers-color-scheme: light`, выбор темы приложения «Как в системе»).
- Сессия засевается через штатный модуль `src/lib/idb/db.ts` (`putSession`), мост `window.__wyndPush` и сеть `/api/v1` + `/notify_prefs` подменены в init-скрипте страницы (`Page.addScriptToEvaluateOnNewDocument`), сценарий передаётся через `localStorage.c260c262Scenario`.
- Команды (из корня worktree, после `npm ci` в `web/`):
  - `node scripts/render-c260-c262-push.mjs --out docs/testing/c260-c262-push-frames-2026-12-30 --mode baseline`
  - `node scripts/render-c260-c262-push.mjs --out docs/testing/c260-c262-push-frames-2026-12-30 --mode after`

## 4. Сценарии, изображения и SHA-256

Связь: все кадры `after/` относятся к коммиту основы `cf6d23c2` плюс рабочий diff из раздела 2 (коммит ветки фиксируется в `git log` ветки `c260-c262-push`).

### 4.1 N1 — сбой чтения моста при загрузке (OFF)

- `baseline/notify-n1-bridge-error.png` — SHA-256 `fd7a37c5fd8aa85d588f8eed66a5e22e5c207429f6666c4227a2397ef46ee128`: тумблер OFF, ложный текст «Приложение для доставки уведомлений на телефоне не установлено.» с кнопками «Установить Wynd Push» / «Использовать встроенные» (`hasFalseNotInstalled = true`, `hasReadError = false`).
- `after/notify-n1-bridge-error.png` — SHA-256 `a230c284e73260199dc9ead8bbb4d72f1147058b4e07f3695db14d8100a2dbfa`: тумблер OFF, одна существующая строка «Не удалось прочитать настройку уведомлений.» под строкой, ложного блока нет (`hasFalseNotInstalled = false`, `hasReadError = true`).

![Уведомления N1 — исходный кадр: при ошибке моста показан блок «приложение не установлено»](baseline/notify-n1-bridge-error.png)

![Уведомления N1 — новый кадр: строка ошибки чтения без ложного блока установки](after/notify-n1-bridge-error.png)

### 4.2 N2 — чужой UP-дистрибьютор стоит, включение возвращает `reason: 'distributor'` (после реального клика)

- `baseline/notify-n2-distributor-failed-after-tap.png` — SHA-256 `956f6a7a0b30b3529299075b33ff8035e58c811bb4ad3c4c4925828c256d4add`: подсказки под строкой нет.
- `after/notify-n2-distributor-failed-after-tap.png` — SHA-256 `9c9eef26ecac19fc17b2b6219b2e2b1fbb76d43303c8e9e1ff766123781ef525`: под строкой существующая подсказка про сервисы Google со ссылками «Wynd Push» и «списка доставщиков UnifiedPush» (`hasDistributorMissingHint = true`). Кадр до клика `notify-n2-before-tap.png` идентичен в обоих прогонах (`2d90f1436073e8d81dccc2c42137300a49b388287f25033c420d1420a927fb9b`).
- Особенность Switch на этом сценарии — см. «Границы» п. 2.

![Уведомления N2 — исходный кадр после неудачного включения: подсказки нет](baseline/notify-n2-distributor-failed-after-tap.png)

![Уведомления N2 — новый кадр после неудачного включения: видна подсказка про доставщик со ссылками](after/notify-n2-distributor-failed-after-tap.png)

### 4.3 N3 — в мосте push включён, но подписки нет (`missing` без клика, OFF)

- `baseline/notify-n3-subscription-missing.png` — SHA-256 `2d90f1436073e8d81dccc2c42137300a49b388287f25033c420d1420a927fb9b`: одиночный тумблер OFF без подсказки.
- `after/notify-n3-subscription-missing.png` — SHA-256 `5ac60e5e655ad536b83881985ceb499cd1355295aa8f2a86198b0837d9569b5e`: тумблер OFF и под ним существующая `missingHint` «В Wynd Push нет подписки на уведомления для этого телефона. Включите переключатель, чтобы создать её.» (`hasMissingSubscriptionHint = true`).

![Уведомления N3 — исходный кадр: тумблер OFF без подсказки об отсутствии подписки](baseline/notify-n3-subscription-missing.png)

![Уведомления N3 — новый кадр: под тумблером OFF подсказка об отсутствии подписки](after/notify-n3-subscription-missing.png)

### 4.4 Контрольные неизменённые пути на «Уведомлениях»

- `notify-n4-no-distributor-control.png` (нет UP-дистрибьюторов вовсе — блок установки): `baseline/` SHA-256 `fd7a37c5fd8aa85d588f8eed66a5e22e5c207429f6666c4227a2397ef46ee128`, `after/` SHA-256 `fd7a37c5fd8aa85d588f8eed66a5e22e5c207429f6666c4227a2397ef46ee128`. Пиксельный diff: **max = 0, различающихся пикселей = 0 из 780×1688**.
- `notify-n5-normal-off-control.png` (обычный OFF с дистрибьютором без ошибок): `baseline/` SHA-256 `2d90f1436073e8d81dccc2c42137300a49b388287f25033c420d1420a927fb9b`, `after/` SHA-256 `2d90f1436073e8d81dccc2c42137300a49b388287f25033c420d1420a927fb9b`. Пиксельный diff: **max = 0, различающихся пикселей = 0 из 780×1688**.

![Контроль N4 — исходный кадр: нет дистрибьюторов, блок установки](baseline/notify-n4-no-distributor-control.png)

![Контроль N4 — новый кадр: идентичен исходному](after/notify-n4-no-distributor-control.png)

### 4.5 A1 — экран «Приложение» при медленном сетевом `/notify_prefs` (задержка 6 с; сервер отдаёт `posts: false`, `comments_mine: true`, `reactions: false`)

- `baseline/app-a1-slow-prefs-first-body.png` — SHA-256 `89e7762cd3ff2fda03608eb2b674d7e239c790167c12ff0d95cc265907b5c912`: тело экрана появилось через **7318 мс**, **после** завершения `/notify_prefs` (`prefsDoneBeforeFirstBody = true`), сразу с «Новые записи» OFF.
- `after/app-a1-slow-prefs-first-body.png` — SHA-256 `1f557683161996a3ea926933271d7264101ddbbf5ec664137d6150811045bfad`: тело экрана появилось через **933 мс**, **до** ответа `/notify_prefs` (`prefsDoneBeforeFirstBody = false`), на локальных умолчаниях («Новые записи» ON, «Комментарии к моим записям» ON, «Реакции» OFF).
- `after/app-a1-slow-prefs-after-network.png` — SHA-256 `89e7762cd3ff2fda03608eb2b674d7e239c790167c12ff0d95cc265907b5c912` — **побайтово совпадает** с устоявшимся кадром `baseline/app-a1-slow-prefs-after-network.png` (SHA-256 тот же): серверный ответ переключает «Новые записи» в OFF без какого-либо сдвига остального экрана (bbox различия между первым кадром и после сети — только область переключателя «Новые записи»: x 668–747, y 400–447 px при DPR 2).

![Приложение A1 — исходный первый кадр: тело появилось только через 7318 мс после ответа сети](baseline/app-a1-slow-prefs-first-body.png)

![Приложение A1 — новый первый кадр через 933 мс: настройки по умолчанию до ответа сети](after/app-a1-slow-prefs-first-body.png)

![Приложение A1 — после ответа сети: переключено «Новые записи» на месте без сдвига строк](after/app-a1-slow-prefs-after-network.png)

### 4.6 A2 — сбой сетевого `/notify_prefs`

- `baseline/app-a2-fail-prefs-settled.png` и `after/app-a2-fail-prefs-settled.png` имеют одинаковый SHA-256 `1f557683161996a3ea926933271d7264101ddbbf5ec664137d6150811045bfad` (локальные значения без сдвига вёрстки). Нестандартная запросов запись `prefs-writes-a2` (PUT/POST на `/notify_prefs`) — **0** в `after` (и 0 в окне 1,5 с у `baseline`, где `ready` при откате на умолчания выставлялся в `finally`, но локальные значения уже совпадали с `baseline`). Главное отличие в `after` — `ready` остаётся `false`, поэтому последующие реактивные срабатывания `$effect` на умолчаниях не откроют запись поверх сервера.

## 5. Полная таблица SHA-256

Файл `sha256.txt` лежит рядом (`SHA256  относительный/путь`):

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
| `after/notify-n2-before-tap.png` | `2d90f1436073e8d81dccc2c42137300a49b388287f25033c420d1420a927fb9b` |
| `after/notify-n2-distributor-failed-after-tap.png` | `9c9eef26ecac19fc17b2b6219b2e2b1fbb76d43303c8e9e1ff766123781ef525` |
| `after/notify-n3-subscription-missing.png` | `5ac60e5e655ad536b83881985ceb499cd1355295aa8f2a86198b0837d9569b5e` |
| `after/notify-n4-no-distributor-control.png` | `fd7a37c5fd8aa85d588f8eed66a5e22e5c207429f6666c4227a2397ef46ee128` |
| `after/notify-n5-normal-off-control.png` | `2d90f1436073e8d81dccc2c42137300a49b388287f25033c420d1420a927fb9b` |

## 6. Результат осмотра и автоматических проверок

- Все кадры `baseline/` и все показанные `after/` просмотрены глазами (через инструмент чтения изображений).
- Автоматические проверки кода в worktree:
  - `npm run check:ui` — OK (все стражи зелёные);
  - `npx eslint` по трём изменённым файлам — 0 замечаний; `npx prettier --check` — чисто;
  - `npm run check` (`svelte-check --fail-on-warnings`) — **0 errors, 0 warnings**;
  - `npx vitest run src/lib/push src/lib/settings src/lib/android` — **20 файлов, 127 тестов passed** (vitest-pool сообщал `Timeout terminating forks worker` после завершения части тестов, код возврата 0).

## 7. Границы проверки

1. Снято на vite dev в desktop Edge с мобильным viewport и синтетическими `window.__wyndPush`/`fetch` (стенд рендера, не живой телефон и не окно Wails). Живая проверка на OPPO (реальный мост `PushBridge`, переход с баннера улицы, поведение при удалении дистрибьютора) выполняется после вливания и сборки релиза/тестовой сборки.
2. На сценарии N2 кадр сделан сразу после программного `.click()` по `Switch`. Компонент `Switch` хранит локальное `$bindable` `checked` и при клике переключает его в `true`; когда мост возвращает `enabled: false, reason: 'distributor'`, родительский `notificationsOn` остаётся `false`, поэтому после реального клика визуальный ползунок на этой съёмке показан включённым (и в `baseline`, и в `after` одинаково — отличие только в появившейся подсказке). При следующем перечитывании статуса моста позиция Switch синхронизируется с `status.enabled`. Переделка внутреннего состояния `Switch` в задачу C260/C262 не входила и показана владельцу отдельно как известный нюанс кадра.
3. Сценарий перехода с баннера улицы (`StreetLayout` → `goto('/settings/app/notify')`) проверен на уровне кода/типов (`svelte-check`, `eslint`); его визуальный экран — тот же самый маршрут `/settings/app/notify` в состояниях N2/N3/N4 выше.

## 8. Ответ владельца

- Смысл: решения владельца 30.12 получены (C262 — «при удалении выбранного доставщика уведомления выключаются, а дальше путь так, будто уведомления и не были настроены»; C260 — вариант А).
- Кадры: показаны владельцу в чате 30.12.2026 со ссылкой на этот README. Явное «Принимаем» / «Принято» / «Да» по кадрам **ещё не получено** — при получении дописать сюда дословно, дату/время и зафиксировать хеши утверждённых кадров в реестре основ (в `docs/visual/` единообразно, по §5.4 регламента).
