# Живая проверка C186: камера и микрофон только по жесту, геолокация переспрашивает — 31.12.2026

Карточка: C186 (аудит 29.11, `android-2`) в `docs/plans/debt.plans.md`. Сценария в `pending-device-checks.md` раньше не было — сформулирован и закрыт как **§68**. Поручение владельца: 31.12 «Бери».

## Среда, версии и исходные данные

- **Устройство:** OPPO CPH1931, серийник ADB `aa8d50d0`, Android 10 (ColorOS 7), экран 720×1600 физ. px (DPR 2), светлая тема. Системное местоположение до прогона выключено (`location_mode = 0`), `stay_on_while_plugged_in = 0`.
- **Важная связь с выпуском:** `git diff android-v0.1.33 origin/main` по `android/app/src/main/java/` и `AndroidManifest.xml` **пустой** — нативная Java-оболочка (и `MainActivity`, и `MediaChromeClient` с `InputClock` / `retain=false`) в `main` байт-в-байт совпадает с подписанным `android-v0.1.33`. Поэтому прогон на изолированном debug-пакете проверяет ровно выпущенный нативный код C186. Prod-пакет владельца (`mixeme.wynd`) и пакеты параллельных сессий не переустанавливались и их данные не менялись.
- **Клиент под тестом:** временный изолированный debug APK `mixeme.wynd.c186.debug` (`versionName 0.1.33-debug`, `versionCode 1033`, вшитый клиент из `main` коммита `071f8663`). `applicationId 'mixeme.wynd.c186'` задавался временной правкой `android/app/build.gradle` только на время сборки `assembleStandardDebug` (после сборки `git checkout -- android/app/build.gradle`, в коммиты не вошло), `-PwyndDevServerUrl=http://127.0.0.1:7697`. SHA-256 APK: `235b03e3a607c49f820acef39973fef9fe9950f15899c742ca0ac4463ce5a8e8`, размер 9 512 047 байт. Установка свежая (`adb install`), после прогона удалена (`adb uninstall`).
- **Стенд:** локальный loopback-сервер Wynd `0.78.0` (`GET /api/v1/instance` → `version: "0.78.0"`, `name: "C186 Local"`, `code_delivery: "log"`) на ПК `127.0.0.1:7697` со вшитым клиентом из того же коммита. На телефон — свой `adb reverse tcp:7697 tcp:7697`. Учётка — **тестовая** (создана штатным админ-инвайтом; из-за отсутствия SMTP известный код вставлен как `code_hash` в локальную SQLite, а сам вход в приложение выполнен штатной формой: почта → «Получить код» → ввод 6-значного кода → автооткрытие `/circles`). На улице 3 круга «C186 Круг 1»–«3». После прогона сервер остановлен, временная БД удалена.
- **Ввод и замеры:** свайпы, касания жеста, кнопки диалогов и системный выключатель места нажимались **настоящим** `adb shell input tap` (проверено `touchstart.isTrusted === true` — важно, потому что `MainActivity.dispatchTouchEvent` ставит `lastInputAt` только на `ACTION_DOWN` Activity, а синтетический тач через CDP мимо Activity идёт). Запросы `getUserMedia` и `getCurrentPosition` вызывались через CDP `Runtime.evaluate` на открытой улице `/circles` (`location.origin = http://127.0.0.1:7697`, `trusted()` и `server.contains` выполнены). Диалоги проверялись дампом `uiautomator` и снимками экрана, состояние разрешений — `dumpsys package`, активная камера — `dumpsys media.camera`. Снимки просмотрены глазами.

## Почему жест обязан быть настоящим

`MainActivity.lastInputAt` обновляется в `dispatchTouchEvent(ACTION_DOWN)` и `dispatchKeyEvent(ACTION_DOWN)` (`MainActivity.java:43–53`). `MediaChromeClient.recentInput()` считает окно **3000 мс** (`INPUT_WINDOW_MS`). В `onPermissionRequest` проверка `!recentInput()` стоит до `requestPermissions` и независимо от того, выдано ли разрешение ОС раньше; `completePermission()` вызывает `request.grant(VIDEO/AUDIO)` только для текущего `PermissionRequest` (WebView грант на запрос, не постоянный). В геолокации (`onGeolocationPermissionsShowPrompt`) при уже выданном системном разрешении ответ `callback.invoke(origin, true, false)` — **`retain = false`**.

## Результаты: камера и микрофон

| Шаг | Сценарий и условие | Ожидание | Факт | Снимок |
|---|---|---|---|---|
| M1 | Чистая установка, ОС права `CAMERA`/`RECORD_AUDIO` = `granted=false`, без касания >4,5 с, `getUserMedia({video:true, audio:true})` | Отказ, без системного диалога, права ОС не запрашиваются | `ok: false`, `name: NotAllowedError` («Permission denied») за **414 мс**, диалогов разрешений нет, права ОС остались `false` | `c186-m1-no-gesture-denied.png` |
| M2 | Настоящее касание `input tap` по пустому месту `.shell-body` → через **78 мс** вызван `getUserMedia` | Появление системного запроса, после «Разрешить» живые потоки | На экране два штатных окна `com.android.permissioncontroller` (камера и микрофон, кнопка `permission_allow_button` «РАЗРЕШИТЬ») — нажаты настоящим касанием. Поток получен: **1 видео + 1 аудио, оба `live`** («camera 1, facing front»). Права ОС стали `granted=true`. `dumpsys media.camera`: активный клиент `PID 21201`, `Client Package Name: mixeme.wynd.c186.debug`; после `track.stop()` — штатный `DISCONNECT` | системный диалог зафиксирован замером `uiautomator` и кликами по `permission_allow_button`; поток подтверждён `dumpsys` |
| M3 | Теперь права ОС уже `granted=true`, но последнее касание было **10 953 мс** назад — повторный `getUserMedia` без жеста | Главный дефект C186: отказ даже при разрешённой камере в ОС | `NotAllowedError` за **124 мс** | `c186-m3-after-grant-no-gesture-denied.png` |
| M3b | Строгий повтор M3 отдельно: права ОС `true`, без касания ≥6,5 с | Отказ, ни одного узла `permissioncontroller` на экране, нет активного клиента камеры | `NotAllowedError` за **407 мс**; проверка XML на `permissioncontroller` / `permission_allow_button` / `permission_message` — **`false`**; активный список клиентов камеры — **`[]`** | те же кадры улицы без диалогов |
| M4 | Снова настоящее касание → `getUserMedia` внутри окна 3 с | Выдача без повторного системного диалога (права ОС уже есть) | `ok: true` за **602 мс**, `audio:live` + `video:live`, активный клиент камеры в `dumpsys` появился и после `stop` закрылся | — |
| M4b | Настоящее касание, затем пауза **3,6 с** (за границей окна 3 с) → `getUserMedia` | Отказ: окно 3 с истекло | `touchTrusted: true`, `sinceTouchAtCallMs: 3770`, `NotAllowedError` за **168 мс** | — |

Вывод по камере/микрофону: дефект C186 устранён и в выпущенной оболочке работает — без свежего настоящего касания выдача не происходит даже после того, как системные разрешения уже даны, а после касания поток реально открывается и отпускается.

![Улица в изолированном APK после отклонённого запроса камеры/микрофона без жеста — никакого диалога](D:/Local/Git/wynd/docs/testing/live-2026-12-31-c186-permissions/c186-m1-no-gesture-denied.png)
![Улица в APK после отклонённого запроса без жеста при уже выданных правах ОС](D:/Local/Git/wynd/docs/testing/live-2026-12-31-c186-permissions/c186-m3-after-grant-no-gesture-denied.png)

## Результаты: геолокация (`retain=false`, «Не сейчас» и перезапуск)

Геолокация в `MediaChromeClient` по коду не привязана к `recentInput()` (жест ограничивает камеру/микрофон), поэтому запросы `getCurrentPosition` вызывались программно; проверялось именно поведение переспроса и незапоминания разрешения. Проверки G1–G4 шли при исходном `location_mode = 0` — наличие фикса координат им не требуется, проверялись ответы разрешения (`code`).

| Шаг | Сценарий | Факт |
|---|---|---|
| G1 | Первый запрос `getCurrentPosition` при `granted=false` | Показан свой диалог Wynd **«Место на карте»** с текстом «Карта откроется там, где вы сейчас. Доступ к месту нужен только для этого; приложение его не сохраняет.» и кнопками «НЕ СЕЙЧАС» (`android:id/button2`) / «РАЗРЕШИТЬ» (`button1`). Реальное касание «НЕ СЕЙЧАС» → отказ **`code = 1`** («User denied Geolocation»); разрешения ОС остались `granted=false` |
| G2 | Сразу второй `getCurrentPosition` в том же запуске | Мгновенный отказ **`code = 1` за 8 мс**, диалог «Место на карте» НЕ появляется (`wyndDialogShownAfter: false`), узлов `permissioncontroller` нет — действует правило «Не сейчас» до конца запуска (`locationDeclined`) |
| G3 | `am force-stop mixeme.wynd.c186.debug` и штатный перезапуск `MainActivity` | Приложение открыло `/circles` с той же сохранённой сессией. Новый `getCurrentPosition` → диалог **«Место на карте» снова появился** («следующий запуск приложения снова объяснит») |
| G4 | Касание «РАЗРЕШИТЬ» в диалоге Wynd → системный запрос места | Открылся системный диалог `com.google.android.permissioncontroller` «Разрешить приложению Wynd доступ к данным о местоположении устройства?» с кнопками «РАЗРЕШИТЬ ТОЛЬКО ВО ВРЕМЯ ИСПОЛЬЗОВАНИЯ ПРИЛОЖЕНИЯ» (`permission_allow_foreground_only_button`) и «ОТКЛОНИТЬ». Реальное касание первой кнопки → ОС `ACCESS_FINE_LOCATION = granted=true`, `ACCESS_COARSE_LOCATION = granted=true` |
| G5 | Повторные `getCurrentPosition` при уже выданном системном разрешении; включение системного места касанием переключателя в `LOCATION_SOURCE_SETTINGS` (проверено `location_mode = 3`) | Оба повторных запроса прошли **без повторного окна «Место на карте»** и без отказа (`code = 1` нет; при `location_mode = 0` ответ был `code = 3` «Timeout expired» — таймаут фикса при выключенном системном месте, а не отказ разрешения). При включённом месте `getCurrentPosition({enableHighAccuracy: false, timeout: 55000, maximumAge: 600000})` вернул **`ok: true` за 4 081 мс с реальными координатами телефона (точность 41,36 м)** — координаты дошли до страницы (в JSON/протоколе округлены до 3 знаков, чтобы не публиковать точный адрес) |
| Проверка `retain=false` | Не хранится ли выданное место в хранилище разрешений WebView | (1) В коде выдача идёт с `retain = false`; (2) `navigator.permissions.query({name: 'geolocation'})` после всех разрешений возвращает **`"prompt"`** (не `"granted"` — камера и микрофон аналогично `"prompt"`); (3) поиск `grep -rl 7697 app_webview/` нашёл origin только в Local Storage, Session Storage, QuotaManager, Service Worker и IndexedDB — **файла/записи разрешения геолокации в хранилище WebView нет** (при `retain=true` WebView сохранял бы origin в постоянном хранилище геолокации и пропускал бы обращение к `onGeolocationPermissionsShowPrompt` на следующих запросах) |

Системное местоположение телефона сразу после замеров возвращено в исходное состояние касанием того же переключателя на системном экране: `location_mode = 0`, `dumpsys location` → `Location mode: false`. (На время открытия системного экрана настроек ColorOS пересоздала activity нашего изолированного приложения — PID сменился со 21201 на 23264, к новому CDP подключились и штатно продолжили; разрешения и prefs при этом сохранились.)

![Диалог Wynd «Место на карте» перед первым системным запросом геолокации](D:/Local/Git/wynd/docs/testing/live-2026-12-31-c186-permissions/c186-g1-wynd-dialog.png)
![Повторный отказ в этом же запуске без диалога после «Не сейчас»](D:/Local/Git/wynd/docs/testing/live-2026-12-31-c186-permissions/c186-g2-repeat-same-run-no-dialog.png)
![Диалог «Место на карте» снова появился после полного перезапуска приложения](D:/Local/Git/wynd/docs/testing/live-2026-12-31-c186-permissions/c186-g3-wynd-dialog-after-restart.png)
![Системный запрос доступа к местоположению Android 10 после «Разрешить» в диалоге Wynd](D:/Local/Git/wynd/docs/testing/live-2026-12-31-c186-permissions/c186-g4-system-location-permission.png)
![Приложение после повторных запросов геолокации при выданном разрешении — без навязчивого диалога](D:/Local/Git/wynd/docs/testing/live-2026-12-31-c186-permissions/c186-g5-repeat-geo-after-grant.png)

## Границы проверки

- Проверялась изолированная сборка с вшитым клиентом из `main`, а не подписанный prod-пакет владельца (он намеренно не переустанавливался). При этом нативный Java-код оболочки в этой ветке идентичен `android-v0.1.33` (`git diff` пустой), а выдача разрешений WebView и `MediaChromeClient` — полностью нативная логика. На WebView изолированного debug-пакета и на подписанном 0.1.33 одна и та же платформа WebView устройства.
- Подписанный prod-пакет содержит те же классы `MainActivity` и `MediaChromeClient` (и `AndroidManifest.xml` с теми же объявленными разрешениями). Повтор на подписанном пакете возможен позже без смены кода и в закрытие C186 не блокирует по существу (карточка C186 не была привязана к ожиданию нового выпуска).
- Точные координаты в протоколе и JSON округлены до 3 знаков намеренно (приватность владельца телефона); факт получения координат и точность 41,36 м записаны.

## Уборка после прогона

- `mixeme.wynd.c186.debug` удалён (`adb uninstall`); пакеты `mixeme.wynd` (prod владельца), `mixeme.wynd.debug`, `mixeme.wynd.debug.test`, `mixeme.wynd.push` на месте.
- Свои `adb forward tcp:19241` и `adb reverse tcp:7697` сняты (`forward --list` и `reverse --list` пусты).
- `svc power stayon false` (`stay_on_while_plugged_in = 0`), системное местоположение выключено через UI (`location_mode = 0`), временные XML-дампы с телефона (`c186-*.xml`, `loc*.xml`) удалены (чужие XML других сессий не трогались).
- Локальный сервер 7697 остановлен (`LISTENING` нет), временный каталог `dev/c186-live` удалён после переноса снимков и JSON в этот протокол. Суммы файлов — в `sha256.txt`.

## Итог

Все шаги карточки C186 выполнены на устройстве: камера и микрофон без касания не выдаются (в том числе после первого разрешения и при просроченном окне 3 с), по настоящему касанию выдаются после штатного запроса и реально работают; геолокация переспрашивает (`retain=false`, отсутствие в хранилище WebView и `permissions.query = prompt`), «Не сейчас» держится до перезапуска, после перезапуска объяснение появляется снова. Код не менялся (дефект был исправлен ранее и уже выпущен) — `CHANGELOG.md` не менялся. Карточка C186 удалена из `debt.plans.md` и строка из `tasks.md`, сценарий добавлен в `pending-device-checks.md` §68 с галочкой `[x]` по `live-checks.md` §6 п. 8. Вёрстка не менялась — приёмка кадров не требуется.
