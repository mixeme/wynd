# Кадры C260 (вариант А, текст пояснения владельца) и C262: единый путь настройки и первый кадр «Приложения» — 2026-12-30

Запись проверки по регламенту `docs/regulations/ui-frames.md` §5 и §7. Статус: **ПРИНЯТО владельцем** — 30.12.2026 в 18:09 ответ «Принимаем» на показанные кадры (коммит `68d7159c`, текст и порядок блоков владельца 17:40). Принятие смысла и вёрстки зафиксировано одним явным «Принимаем»; хеши утверждённых кадров записаны в `docs/visual/android-ui-baselines.json`.

## История согласования в этой сессии

1. Первая редакция (коммит `0bb58fbf`) показана владельцу: подсказки выносились при OFF, кнопки только для `!distributorPresent`.
2. Владелец 30.12 в 15:12: «Чем отличаются эти состояния? Уведомления выключены. Доставщика нет. Как будто это два экрана одного и того же состояния.»
3. Владелец 30.12 в 15:22: «Вариант А. Но текст про Google надо оставить…». Вторая редакция (`00704a1d`): единый OFF-блок, откат Switch в OFF.
4. Владелец 30.12 в 16:44: «Надо переписать пояснение. У дважды ссылка на список доставщиков и ни слова про встроенные уведомления.» Третья редакция (`0d5489ab`) предложила два абзаца над кнопками.
5. Владелец 30.12 в 17:40 после просьбы «Дай текст. Я поправлю» прислал собственный текст и порядок (`[Кнопки]` посередине) с пометкой «+ ссылки»:

   ```
   В этой версии приложения нет пуш-уведомлений через сервисы Google. Для получения пуш-уведомлений необходимо поставить отдельную программу или использовать встроенный механизм доставки.

   [Кнопки]

   Для доставки уведомлений подойдёт Wynd Push или любое приложение из списка доставщиков UnifiedPush. Встроенные уведомления работают без отдельной программы — Wynd сам проверяет серверы.
   ```

   Этот текст и порядок вставлены **дословно** в код (ниже указано, какие слова под ссылками). Теперь нужна приёмка отрисованных кадров.

## 1. Основа

- Маршруты приложения (настоящие Svelte-маршруты без макетов):
  - `/settings/app/notify` — `web/src/routes/settings/app/notify/+page.svelte` (`FormLayout`, `SettingsRow`, `Switch`, `Hint`, `Button`, `PushInstallBlock` — все существующие);
  - `/settings/app` — `web/src/routes/settings/app/+page.svelte` (без изменений вёрстки);
  - переход с баннера улицы — `web/src/lib/layouts/StreetLayout.svelte` (вёрстка баннера не менялась).
- Коммит основы (`baseline/`): `cf6d23c252764d6a9154847def137e23be0da2a8`. Кадры основы — `baseline/*.png` (неизменны с первой съёмки), метрики — `baseline/metrics-baseline.json`.
- Решения владельца:
  - **C260 — вариант А с текстом владельца 17:40**: единый экран настройки при выключенных уведомлениях по схеме «абзац → кнопки → абзац со ссылками» + откат Switch в OFF; первый кадр «Приложения» не ждёт сетевой `/notify_prefs`, при сбое сети нет молчаливого отката/записи серверных настроек.
  - **C262** (дословно 30.12): «При удалении выбранного доставщика уведомления выключаются, а дальше путь так, будто уведомления и не были настроены» — баннер улицы остаётся штатным «Уведомления выключены», нажатие «Включить» при ответе моста `reason === 'distributor'` ведёт `goto('/settings/app/notify')`.

## 2. Изменение (точный список отличий кода от `cf6d23c2`)

1. `web/src/routes/settings/app/notify/+page.svelte`:
   - Ветка ON (`{#if notificationsOn || pushServerUnsetNotice}`) не менялась по составу и порядку: существующие три подсказки дословно вынесены в `{#snippet pushFailureHints()}` и рендерятся на прежнем месте внутри `{#if distributorPresent}`.
   - После ON-ветки:
     - `{:else if pushReadFailed}` — только существующая строка `pushError` («Не удалось прочитать настройку уведомлений.»), без кнопок и без текста «не установлено»;
     - `{:else}` — **единый путь настройки OFF** по тексту владельца 17:40:
       - Абзац 1 (`Hint class="mt-8"` до кнопок), дословно:
         «В этой версии приложения нет пуш-уведомлений через сервисы Google. Для получения пуш-уведомлений необходимо поставить отдельную программу или использовать встроенный механизм доставки.»
       - условно (только когда сработали): `{#if pushError}` и `{#if pushMissing}` (`missingHint`); в стандартных путях N2/N4/N5 они пусты и не выводятся;
       - `[Кнопки]` — существующая строка кнопок «Установить Wynd Push» / «Использовать встроенные» (та же разметка `div class="flex flex-top justify-center gap-10 mt-8"` и `Button class="compact"`);
       - Абзац 2 (`Hint class="mt-8"` после кнопок), дословно:
         «Для доставки уведомлений подойдёт Wynd Push или любое приложение из списка доставщиков UnifiedPush. Встроенные уведомления работают без отдельной программы — Wynd сам проверяет серверы.»
         **Ссылки («+ ссылки»)**: слова «Wynd Push» в начале второго абзаца — `<a class="under" href={PUSH_RELEASES_PAGE}>` (страница релизов Wynd Push); слова «списка доставщиков UnifiedPush» — `<a class="under" href="https://unifiedpush.org/users/distributors/">` (ровно одна ссылка на список на экране, `unifiedPushLinks === 1`).
       - `{#if installUiState !== 'install'}` — прежний `PushInstallBlock` (появляется только при скачивании/установке, в показанных кадрах его нет).
   - Убраны из OFF-блока прежние строки «Приложение для доставки уведомлений на телефоне не установлено.» и «Или выберите другого доставщика из списка.».
   - Флаг `pushReadFailed` в `loadPushStatus()` (`false` при успехе, `true` + `pushMissing = false` + `pushError` в `catch`).
   - Откат ползунка: `switchChecked` (`$state`) + `$effect` по `!pushBusy`, `Switch` через `bind:checked={switchChecked}` — после отказа моста ползунок возвращается в OFF. Сам `Switch.svelte` не изменён.
2. `web/src/routes/settings/app/+page.svelte`:
   - `loadAccountPrefs()` убран из `Promise.allSettled` до `firstFrame = true`, вызывается `void loadAccountPrefs()` после `firstFrame = true`.
   - `baseline` и `ready` выставляются только после успешного ответа `fetchAccountNotifyPrefs`; в `catch` `ready` остаётся `false` — `persistPrefs()` не пишет умолчания поверх сервера.
3. `web/src/lib/layouts/StreetLayout.svelte`:
   - В `handlePushAction()` при `result.reason === 'distributor'` вызывается `goto('/settings/app/notify'); return;`.

Новых `$ui`-компонентов, цветов, отступов и шрифтов нет (классы `mt-8` у `Hint` — стандартные для подсказок этого экрана). Вёрстка баннера улицы и ветки включённых уведомлений не тронута.

## 3. Рендер и команда

- Инструмент: `vite dev` реального `web/` + headless Edge по CDP `Page.captureScreenshot` (`scripts/render-c260-c262-push.mjs`).
- Окно: **390 × 844 CSS px**, **DPR = 2** (PNG 780 × 1688 px), `mobile: true`, **светлая тема** (`prefers-color-scheme: light`, тема приложения «Как в системе»).
- Мост `window.__wyndPush` и сеть `/api/v1` + `/notify_prefs` подменены через `Page.addScriptToEvaluateOnNewDocument`, сессия засеяна через `src/lib/idb/db.ts` (`putSession`), сценарий — через `localStorage.c260c262Scenario`.
- Команды (из корня worktree):
  - `node scripts/render-c260-c262-push.mjs --out docs/testing/c260-c262-push-frames-2026-12-30 --mode baseline`
  - `node scripts/render-c260-c262-push.mjs --out docs/testing/c260-c262-push-frames-2026-12-30 --mode after`

## 4. Сценарии, изображения и SHA-256

Все кадры `after/` относятся к `cf6d23c2` плюс рабочий diff из раздела 2. Предыдущие редакции `after/` сохранены в git коммитами `0bb58fbf`, `00704a1d`, `0d5489ab`.

### 4.1 N1 — сбой чтения моста при загрузке (OFF)

- `baseline/notify-n1-bridge-error.png` — `fd7a37c5fd8aa85d588f8eed66a5e22e5c207429f6666c4227a2397ef46ee128`: OFF, ложный блок «приложение не установлено» с кнопками.
- `after/notify-n1-bridge-error.png` — `a230c284e73260199dc9ead8bbb4d72f1147058b4e07f3695db14d8100a2dbfa` (неизменен с первой редакции): OFF, одна строка «Не удалось прочитать настройку уведомлений.», без кнопок и пояснения (`pushIntro = false`).

![Уведомления N1 — исходный кадр: при ошибке моста показан блок «приложение не установлено»](baseline/notify-n1-bridge-error.png)

![Уведомления N1 — новый кадр: строка ошибки чтения без ложного блока установки](after/notify-n1-bridge-error.png)

### 4.2 N2 — стоит чужой UP-дистрибьютор (ntfy), включение возвращает `reason: 'distributor'` (после реального клика)

- `baseline/notify-n2-distributor-failed-after-tap.png` — `956f6a7a0b30b3529299075b33ff8035e58c811bb4ad3c4c4925828c256d4add`: тумблер визуально ON (`$bindable`), подсказки нет.
- `after/notify-n2-distributor-failed-after-tap.png` — `03678941ec55516963404bfea6cd079c528371df922fe7bb1458ec24c4982973`: тумблер **OFF**, абзац 1 владельца → кнопки → абзац 2 владельца с двумя ссылками. Побайтово совпадает с `after/notify-n5-normal-off-control.png` и `after/notify-n2-before-tap.png` (SHA-256 `03678941…`).

![Уведомления N2 — исходный кадр после неудачного включения: тумблер ON и нет подсказки](baseline/notify-n2-distributor-failed-after-tap.png)

![Уведомления N2 — новый кадр с текстом владельца: абзац, кнопки, абзац со ссылками](after/notify-n2-distributor-failed-after-tap.png)

### 4.3 N3 — в мосте push включён, но подписки нет (`missing` без клика, OFF)

- `baseline/notify-n3-subscription-missing.png` — `2d90f1436073e8d81dccc2c42137300a49b388287f25033c420d1420a927fb9b`: одиночный тумблер OFF без подсказки.
- `after/notify-n3-subscription-missing.png` — `db0765130567a66e51eef6809b3717eb44086daebbd4b07d3d34d9d47b99144f`: тумблер OFF, абзац 1 владельца, существующая `missingHint` перед кнопками, затем кнопки и абзац 2 владельца (`unifiedPushLinks = 1`).

![Уведомления N3 — исходный кадр: тумблер OFF без подсказки об отсутствии подписки](baseline/notify-n3-subscription-missing.png)

![Уведомления N3 — новый кадр с текстом владельца и подсказкой о подписке](after/notify-n3-subscription-missing.png)

### 4.4 N4 и N5 — полное отсутствие дистрибьюторов и обычный OFF: тот же единый путь

- `baseline/notify-n4-no-distributor-control.png` — `fd7a37c5fd8aa85d588f8eed66a5e22e5c207429f6666c4227a2397ef46ee128` (OFF, «не установлено» и кнопки, без текста про Google).
- `after/notify-n4-no-distributor-control.png` — `c3fec212c24799f2f036221e4210e87af507df3bdf52dee705b731be3ed3a2d8`: тот же блок текста владельца; тумблер OFF неактивен (`disabled`, opacity 0.5).
- Различие `after` N2 и `after` N4: текст страницы идентичен (`n2.text === n4.text === n5.text` в assert), пиксельно различается только рамка тумблера (x 668–747, y 122–168 px при DPR 2, 3281 пиксель — opacity 0.5 против 1.0). Всё ниже тумблера совпадает побайтово.

![Контроль N4 — исходный кадр: нет дистрибьюторов, без текста про Google](baseline/notify-n4-no-distributor-control.png)

![Контроль N4 — новый кадр с текстом владельца](after/notify-n4-no-distributor-control.png)

### 4.5 A1 — экран «Приложение» при медленном сетевом `/notify_prefs` (задержка 6 с; сервер отдаёт `posts: false`, `comments_mine: true`, `reactions: false`)

- `baseline/app-a1-slow-prefs-first-body.png` — `89e7762cd3ff2fda03608eb2b674d7e239c790167c12ff0d95cc265907b5c912`: тело появилось через **7318 мс**, после `/notify_prefs` (`prefsDoneBeforeFirstBody = true`).
- `after/app-a1-slow-prefs-first-body.png` — `1f557683161996a3ea926933271d7264101ddbbf5ec664137d6150811045bfad` (неизменен): тело появилось через **912 мс** в последней съёмке (`prefsDoneBeforeFirstBody = false`), на локальных умолчаниях («Новые записи» ON).
- `after/app-a1-slow-prefs-after-network.png` — `89e7762cd3ff2fda03608eb2b674d7e239c790167c12ff0d95cc265907b5c912` — побайтово равен устоявшемуся кадру baseline: меняется только «Новые записи» в OFF без сдвига строк.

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
| `after/notify-n2-before-tap.png` | `03678941ec55516963404bfea6cd079c528371df922fe7bb1458ec24c4982973` |
| `after/notify-n2-distributor-failed-after-tap.png` | `03678941ec55516963404bfea6cd079c528371df922fe7bb1458ec24c4982973` |
| `after/notify-n3-subscription-missing.png` | `db0765130567a66e51eef6809b3717eb44086daebbd4b07d3d34d9d47b99144f` |
| `after/notify-n4-no-distributor-control.png` | `c3fec212c24799f2f036221e4210e87af507df3bdf52dee705b731be3ed3a2d8` |
| `after/notify-n5-normal-off-control.png` | `03678941ec55516963404bfea6cd079c528371df922fe7bb1458ec24c4982973` |

## 6. Результат осмотра и автоматических проверок

- Показанные `after/` редакции текста владельца просмотрены глазами (видно отсутствие пробела перед точкой после `UnifiedPush.` и две ссылки нужного вида).
- Проверки кода: `npm run check:ui` — OK; `npx eslint src/routes/settings/app/notify/+page.svelte` — 0 замечаний; `npm run check` (`svelte-check --fail-on-warnings`) — **0 errors, 0 warnings**; ранее `vitest` по push/settings/android — 127/127.
- Браузерные assert'ы рендер-скрипта (`RENDER_AFTER_OK`, `runtimeErrors = 0`):
  - N1: `hasReadError`, нет `hasFalseNotInstalled`, `hasInstallButton` и `pushIntro`;
  - N2: `switchChecked === 'false'`, `hasInstallButton`, `hasPushIntro`;
  - для N2, N3, N4, N5: `unifiedPushLinks === 1`, `hasBuiltinExplanation === true`, `hasOldListTail === false`;
  - тексты страниц N2 === N4 === N5; нижний абзац совпадает дословно (`Для доставки уведомлений подойдёт … — Wynd сам проверяет серверы.`); порядок в тексте `механизм доставки.` → `Установить Wynd Push` → `Для доставки уведомлений подойдёт Wynd Push` проверен assert'ом индексов;
  - A1: `prefsDoneBeforeFirstBody === false`, `a1FirstMs = 912 < 2500`; A2: `a2PrefsWrites === 0`.

## 7. Границы проверки

1. Снято на vite dev в desktop Edge с мобильным viewport и синтетическими `window.__wyndPush`/`fetch`. Живая проверка на OPPO — после «Принимаем», вливания и сборки релиза/тестовой сборки.
2. Разница активности Switch на едином OFF-экране: при полном отсутствии дистрибьюторов Switch неактивен (прежний `disabled` и opacity 0.5), при стоящем чужом UP-дистрибьюторе — активен; после неудачи включения откатывается в OFF. Всё ниже тумблера пиксельно совпадает.
3. При `pushMissing` (N3) перед кнопками дополнительно стоит уже согласованная строка `missingHint` — она часть прежнего поведения и сохранена по решению варианта А.

## 8. Ответ владельца

- Смысл: принят решениями владельца 30.12 — C262 (дословно «При удалении выбранного доставщика уведомления выключаются, а дальше путь так, будто уведомления и не были настроены»), C260 вариант А с сохранением текста про Google, откатом Switch в OFF и дословным текстом пояснения владельца от 17:40 (ссылки на «Wynd Push» → `PUSH_RELEASES_PAGE` и «списка доставщиков UnifiedPush» → `https://unifiedpush.org/users/distributors/`).
- Кадры и вёрстка: **приняты владельцем 30.12.2026 в 18:09** ответом **«Принимаем»** на показанные кадры `after/` коммита `68d7159c`.
- Утверждённые кадры и их SHA-256 (путь относительно `docs/testing/c260-c262-push-frames-2026-12-30/`):
  - `after/notify-n1-bridge-error.png` — `a230c284e73260199dc9ead8bbb4d72f1147058b4e07f3695db14d8100a2dbfa`
  - `after/notify-n2-before-tap.png` — `03678941ec55516963404bfea6cd079c528371df922fe7bb1458ec24c4982973`
  - `after/notify-n2-distributor-failed-after-tap.png` — `03678941ec55516963404bfea6cd079c528371df922fe7bb1458ec24c4982973`
  - `after/notify-n3-subscription-missing.png` — `db0765130567a66e51eef6809b3717eb44086daebbd4b07d3d34d9d47b99144f`
  - `after/notify-n4-no-distributor-control.png` — `c3fec212c24799f2f036221e4210e87af507df3bdf52dee705b731be3ed3a2d8`
  - `after/notify-n5-normal-off-control.png` — `03678941ec55516963404bfea6cd079c528371df922fe7bb1458ec24c4982973`
  - `after/app-a1-slow-prefs-first-body.png` — `1f557683161996a3ea926933271d7264101ddbbf5ec664137d6150811045bfad`
  - `after/app-a1-slow-prefs-after-network.png` — `89e7762cd3ff2fda03608eb2b674d7e239c790167c12ff0d95cc265907b5c912`
  - `after/app-a2-fail-prefs-settled.png` — `1f557683161996a3ea926933271d7264101ddbbf5ec664137d6150811045bfad`

Хеши также записаны в реестр основ `docs/visual/android-ui-baselines.json`. Дальше — вливание в `main` и живой повтор на OPPO (§48 «Без Wynd Push» и сбой чтения моста C260).
