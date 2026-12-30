# Кадры C260 (вариант А, с текстом про Google и объяснением встроенных) и C262: единый путь настройки и первый кадр «Приложения» — 2026-12-30

Запись проверки по регламенту `docs/regulations/ui-frames.md` §5 и §7. Статус: **третья редакция кадров (переписанное пояснение: одна ссылка на список и объяснение встроенных уведомлений) показана владельцу 30.12.2026, приёмка ожидается** (`«Принимаем»` ещё не получено). Код и кадры находятся в ветке `c260-c262-push` (worktree `dev/wynd-c260-c262-push`); в `main` не влиты.

## История согласования в этой сессии

1. Первая редакция (коммит `0bb58fbf`) показана владельцу: подсказки выносились при OFF, кнопки оставались только для `!distributorPresent`.
2. Владелец 30.12 в 15:12 на снимках N2 и N4: «Чем отличаются эти состояния? Уведомления выключены. Доставщика нет. Как будто это два экрана одного и того же состояния.»
3. Владелец 30.12 в 15:22: **«Вариант А. Но текст про Google надо оставить. Люди должны хотя бы примерно понимать, к чему все эти заморочки с уведомлениями, вместо того, чтобы уведомления просто включились, как это обычно происходит в других приложения.»** Сделана вторая редакция (коммит `00704a1d`): единый OFF-блок, откат Switch в OFF.
4. Владелец 30.12 в 16:44: **«Надо переписать пояснение. У дважды ссылка на список доставщиков и ни слова про встроенные уведомления.»** Сделана третья (текущая) редакция: единое пояснение из двух абзацев без дублирующей ссылки и с описанием встроенного канала (текст ниже).

## 1. Основа

- Маршруты приложения (настоящие Svelte-маршруты без макетов):
  - `/settings/app/notify` — `web/src/routes/settings/app/notify/+page.svelte` (`FormLayout`, `SettingsRow`, `Switch`, `Hint`, `Button`, `PushInstallBlock` — все существующие);
  - `/settings/app` — `web/src/routes/settings/app/+page.svelte` (без изменений вёрстки);
  - переход с баннера улицы — `web/src/lib/layouts/StreetLayout.svelte` (вёрстка баннера не менялась).
- Коммит основы (исходник `baseline/`): `cf6d23c252764d6a9154847def137e23be0da2a8`. Кадры основы — `baseline/*.png` (неизменны с первой съёмки), метрики — `baseline/metrics-baseline.json`.
- Решения владельца:
  - **C260 — вариант А с текстом про Google и переписанным пояснением**: единый экран настройки при выключенных уведомлениях + откат Switch в OFF + текст про Google и описание встроенного канала; первый кадр «Приложения» не ждёт сетевой `/notify_prefs`, при сбое сети нет молчаливого отката/записи серверных настроек.
  - **C262** (дословно 30.12): «При удалении выбранного доставщика уведомления выключаются, а дальше путь так, будто уведомления и не были настроены» — баннер улицы остаётся штатным «Уведомления выключены», нажатие «Включить» при ответе моста `reason === 'distributor'` ведёт `goto('/settings/app/notify')`.

## 2. Изменение (точный список отличий кода от `cf6d23c2`)

1. `web/src/routes/settings/app/notify/+page.svelte`:
   - Ветка ON (`{#if notificationsOn || pushServerUnsetNotice}`) сохраняет прежний состав и порядок: существующие три подсказки вынесены дословно в `{#snippet pushFailureHints()}` и рендерятся на прежнем месте внутри `{#if distributorPresent}`.
   - После ON-ветки:
     - `{:else if pushReadFailed}` — только существующая строка `pushError` («Не удалось прочитать настройку уведомлений.»), без кнопок установки и без текста «не установлено»;
     - `{:else}` — **единый путь настройки OFF**: два абзаца `Hint class="mt-8"` (текст ниже), затем (если непусто) `pushError` и (если `pushMissing`) `missingHint`, затем существующая строка кнопок «Установить Wynd Push» / «Использовать встроенные» и `PushInstallBlock` (при активной установке).
   - **Пояснение на едином OFF-пути (третья редакция)** — дословно:
     - Абзац 1 (ссылка «Wynd Push» на `PUSH_RELEASES_PAGE` и единственная ссылка «списка доставщиков UnifiedPush» на `https://unifiedpush.org/users/distributors/`):
       «В этой версии приложения нет пуш-уведомлений через сервисы Google — их доставляет отдельная программа. Подойдёт Wynd Push или любое приложение из списка доставщиков UnifiedPush.»
     - Абзац 2 (факты дословно соответствуют уже согласованным подсказкам режимов «Экономно»/«Мгновенно» на этом же экране):
       «Встроенные уведомления работают без отдельной программы — Wynd сам проверяет серверы: «Экономно» с задержкой до 15 минут и без постоянной строки в шторке, «Мгновенно» сразу, но с постоянной строкой в шторке и большим расходом батареи.»
   - Убраны: повторная строка «Или выберите другого доставщика из списка.» (дающая вторую ссылку на тот же список), хвост «: установите и включите переключатель ещё раз.» (теперь ниже прямые кнопки, а не требование снова жать переключатель) и старая строка «Приложение для доставки уведомлений на телефоне не установлено.» (дубль в едином блоке).
   - `pushReadFailed` в `loadPushStatus()` (`false` при успехе, `true` + `pushMissing = false` + `pushError` в `catch`).
   - Откат ползунка: `let switchChecked = $state(false)` + `$effect(() => { if (!pushBusy) switchChecked = distributorPresent ? pushEnabled : builtin !== null && builtin.mode !== 'off'; })`, `Switch` через `bind:checked={switchChecked}`. Компонент `$ui/forms/Switch.svelte` не изменён.
2. `web/src/routes/settings/app/+page.svelte`:
   - `loadAccountPrefs()` убран из `Promise.allSettled` до `firstFrame = true`, вызывается `void loadAccountPrefs()` после `firstFrame = true`.
   - `baseline` и `ready` выставляются только после успешного ответа `fetchAccountNotifyPrefs`; в `catch` `ready` остаётся `false` — `persistPrefs()` не пишет умолчания поверх сервера.
3. `web/src/lib/layouts/StreetLayout.svelte`:
   - В `handlePushAction()` при `result.reason === 'distributor'` вызывается `goto('/settings/app/notify'); return;`.

Новых `$ui`-компонентов, цветов, отступов и шрифтов не добавлено. Вёрстка баннера улицы и ветки включённых уведомлений не тронута.

## 3. Рендер и команда

- Инструмент: `vite dev` реального `web/` + headless Edge по CDP `Page.captureScreenshot` (`scripts/render-c260-c262-push.mjs`).
- Окно: **390 × 844 CSS px**, **DPR = 2** (PNG 780 × 1688 px), `mobile: true`, **светлая тема** (`prefers-color-scheme: light`, тема приложения «Как в системе»).
- Мост `window.__wyndPush` и сеть `/api/v1` + `/notify_prefs` подменены через `Page.addScriptToEvaluateOnNewDocument`, сессия засеяна через `src/lib/idb/db.ts` (`putSession`), сценарий — через `localStorage.c260c262Scenario`.
- Команды (из корня worktree):
  - `node scripts/render-c260-c262-push.mjs --out docs/testing/c260-c262-push-frames-2026-12-30 --mode baseline`
  - `node scripts/render-c260-c262-push.mjs --out docs/testing/c260-c262-push-frames-2026-12-30 --mode after`

## 4. Сценарии, изображения и SHA-256

Все кадры `after/` относятся к `cf6d23c2` плюс рабочий diff из раздела 2. Предыдущие редакции `after/` перезаписаны и сохранены в git коммитами `0bb58fbf` и `00704a1d`.

### 4.1 N1 — сбой чтения моста при загрузке (OFF)

- `baseline/notify-n1-bridge-error.png` — `fd7a37c5fd8aa85d588f8eed66a5e22e5c207429f6666c4227a2397ef46ee128`: OFF, ложный блок «приложение не установлено» с кнопками.
- `after/notify-n1-bridge-error.png` — `a230c284e73260199dc9ead8bbb4d72f1147058b4e07f3695db14d8100a2dbfa` (не изменился с первой редакции): OFF, одна строка «Не удалось прочитать настройку уведомлений.», без кнопок и без пояснения (`hasBuiltinExplanation = false`, `unifiedPushLinks = 0`).

![Уведомления N1 — исходный кадр: при ошибке моста показан блок «приложение не установлено»](baseline/notify-n1-bridge-error.png)

![Уведомления N1 — новый кадр: строка ошибки чтения без ложного блока установки](after/notify-n1-bridge-error.png)

### 4.2 N2 — стоит чужой UP-дистрибьютор (ntfy), включение возвращает `reason: 'distributor'` (после реального клика)

- `baseline/notify-n2-distributor-failed-after-tap.png` — `956f6a7a0b30b3529299075b33ff8035e58c811bb4ad3c4c4925828c256d4add`: тумблер визуально ON (`$bindable`), подсказки нет.
- `after/notify-n2-distributor-failed-after-tap.png` — `801b8444075769e9074195494fd213cd873fbe2e606e42b075cae43cb7b389d6`: тумблер **OFF**, оба новых абзаца пояснения, одна ссылка на список (`unifiedPushLinks = 1`, `hasBuiltinExplanation = true`), кнопки «Установить Wynd Push» и «Использовать встроенные» сразу под текстом. Побайтово совпадает с `after/notify-n5-normal-off-control.png` и с `after/notify-n2-before-tap.png` (SHA-256 одинаковый `801b8444…`).

![Уведомления N2 — исходный кадр после неудачного включения: тумблер ON и нет подсказки](baseline/notify-n2-distributor-failed-after-tap.png)

![Уведомления N2 — новый кадр: тумблер OFF, пояснение про Google и встроенные уведомления и кнопки](after/notify-n2-distributor-failed-after-tap.png)

### 4.3 N3 — в мосте push включён, но подписки нет (`missing` без клика, OFF)

- `baseline/notify-n3-subscription-missing.png` — `2d90f1436073e8d81dccc2c42137300a49b388287f25033c420d1420a927fb9b`: одиночный тумблер OFF без подсказки.
- `after/notify-n3-subscription-missing.png` — `8a9620b58d92873d6283eacfd3f8fbff07b01a4b2f7cf24732afd8710716650f`: тумблер OFF, оба абзаца пояснения, существующая `missingHint` и кнопки (`unifiedPushLinks = 1`).

![Уведомления N3 — исходный кадр: тумблер OFF без подсказки об отсутствии подписки](baseline/notify-n3-subscription-missing.png)

![Уведомления N3 — новый кадр: пояснение, подсказка об отсутствии подписки и кнопки](after/notify-n3-subscription-missing.png)

### 4.4 N4 и N5 — полное отсутствие дистрибьюторов и обычный OFF: тот же единый путь

- `baseline/notify-n4-no-distributor-control.png` — `fd7a37c5fd8aa85d588f8eed66a5e22e5c207429f6666c4227a2397ef46ee128` (OFF, «не установлено» и кнопки, без текста про Google).
- `after/notify-n4-no-distributor-control.png` — `b3cf70b639b35c639808da10eb99e58347b8f9248dba24ba2e747ac0d097b1d7`: тот же единый блок; тумблер OFF неактивен (`disabled`, opacity 0.5).
- Различие `after` N2 и `after` N4: текст страницы идентичен (`n2.text === n4.text === n5.text` в assert), пиксельно различается **только рамка тумблера** (x 668–747, y 122–168 px при DPR 2, 3281 пиксель — opacity 0.5 против 1.0). Всё ниже тумблера совпадает побайтово.

![Контроль N4 — исходный кадр: нет дистрибьюторов, без текста про Google](baseline/notify-n4-no-distributor-control.png)

![Контроль N4 — новый кадр: единое пояснение и кнопки](after/notify-n4-no-distributor-control.png)

### 4.5 A1 — экран «Приложение» при медленном сетевом `/notify_prefs` (задержка 6 с; сервер отдаёт `posts: false`, `comments_mine: true`, `reactions: false`)

- `baseline/app-a1-slow-prefs-first-body.png` — `89e7762cd3ff2fda03608eb2b674d7e239c790167c12ff0d95cc265907b5c912`: тело появилось через **7318 мс**, после `/notify_prefs` (`prefsDoneBeforeFirstBody = true`).
- `after/app-a1-slow-prefs-first-body.png` — `1f557683161996a3ea926933271d7264101ddbbf5ec664137d6150811045bfad` (неизменен): тело появилось через **1061 мс** в последней съёмке (933 и 1337 мс в предыдущих запусках — во всех случаях до 6-секундного ответа сети, `prefsDoneBeforeFirstBody = false`).
- `after/app-a1-slow-prefs-after-network.png` — `89e7762cd3ff2fda03608eb2b674d7e239c790167c12ff0d95cc265907b5c912` — побайтово равен устоявшемуся кадру baseline: меняется только «Новые записи» в OFF без сдвига строк (bbox различия — только переключатель x 668–747, y 400–447).

![Приложение A1 — исходный первый кадр: тело появилось через 7318 мс после ответа сети](baseline/app-a1-slow-prefs-first-body.png)

![Приложение A1 — новый первый кадр до ответа сети: настройки по умолчанию](after/app-a1-slow-prefs-first-body.png)

![Приложение A1 — после ответа сети: переключено только «Новые записи»](after/app-a1-slow-prefs-after-network.png)

### 4.6 A2 — сбой сетевого `/notify_prefs`

- `baseline/app-a2-fail-prefs-settled.png` и `after/app-a2-fail-prefs-settled.png` — одинаковый SHA-256 `1f557683161996a3ea926933271d7264101ddbbf5ec664137d6150811045bfad`. `ready` остаётся `false`, `prefs-writes-a2 = 0` (assert зелёный).

## 5. Полная таблица SHA-256

`sha256.txt` рядом (`SHA256  относительный/путь`):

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
| `after/notify-n2-before-tap.png` | `801b8444075769e9074195494fd213cd873fbe2e606e42b075cae43cb7b389d6` |
| `after/notify-n2-distributor-failed-after-tap.png` | `801b8444075769e9074195494fd213cd873fbe2e606e42b075cae43cb7b389d6` |
| `after/notify-n3-subscription-missing.png` | `8a9620b58d92873d6283eacfd3f8fbff07b01a4b2f7cf24732afd8710716650f` |
| `after/notify-n4-no-distributor-control.png` | `b3cf70b639b35c639808da10eb99e58347b8f9248dba24ba2e747ac0d097b1d7` |
| `after/notify-n5-normal-off-control.png` | `801b8444075769e9074195494fd213cd873fbe2e606e42b075cae43cb7b389d6` |

## 6. Результат осмотра и автоматических проверок

- Показанные `after/` третьей редакции просмотрены глазами.
- Проверки кода: `npm run check:ui` — OK; `npx eslint src/routes/settings/app/notify/+page.svelte` — 0 замечаний; `npm run check` (`svelte-check --fail-on-warnings`) — **0 errors, 0 warnings**; ранее `vitest` по push/settings/android — 127/127.
- Браузерные assert'ы рендер-скрипта (`RENDER_AFTER_OK`, `runtimeErrors = 0`):
  - N1: `hasReadError`, нет `hasFalseNotInstalled`, `hasInstallButton` и `hasBuiltinExplanation`;
  - N2: `switchChecked === 'false'`, `hasInstallButton`, `hasDistributorMissingHint`;
  - для N2, N3, N4, N5: `unifiedPushLinks === 1` (ссылка на список ровно одна), `hasBuiltinExplanation === true` (есть про встроенные), `hasOldListTail === false` (дубля строки списка нет);
  - тексты страниц N2 === N4 === N5;
  - A1: `prefsDoneBeforeFirstBody === false`, `a1FirstMs < 2500`; A2: `a2PrefsWrites === 0`.

## 7. Границы проверки

1. Снято на vite dev в desktop Edge с мобильным viewport и синтетическими `window.__wyndPush`/`fetch`. Живая проверка на OPPO — после «Принимаем», вливания и сборки релиза/тестовой сборки.
2. Разница активности Switch на едином OFF-экране: при полном отсутствии дистрибьюторов Switch неактивен (прежний `disabled` и opacity 0.5), при стоящем чужом UP-дистрибьюторе — активен; после неудачи включения откатывается в OFF. Всё ниже тумблера пиксельно совпадает.
3. Ветка ON и ветка включённых встроенных (`Экономно`/`Мгновенно` с их подсказками) не менялись — когда пользователь нажимает «Использовать встроенные», он получает штатные чипы режимов и их существующие подсказки.

## 8. Ответ владельца

- Смысл: решения владельца получены — C262 (удалённый дистрибьютор → обычные выключенные уведомления и штатный путь настройки), C260 (вариант А с текстом про Google и откатом Switch, уточнение 16:44 «Надо переписать пояснение. У дважды ссылка на список доставщиков и ни слова про встроенные уведомления» — переписанное пояснение показано в этом пакете и подлежит приёмке вместе с кадрами).
- Кадры и новый текст третьей редакции: показаны владельцу в чате 30.12.2026 со ссылкой на этот README. Явное «Принимаем» / «Принято» / «Да» по кадрам и новому тексту третьей редакции **ещё не получено** — при получении дописать сюда дословно, дату/время и зафиксировать хеши утверждённых кадров в реестре основ `docs/visual/` (по §5.4 регламента).
