# Живая проверка C264: восстановление `.wynd` в Android без дублированных заголовков — 2026-12-30

Протокол живой проверки исправления `ArchiveStore.intercept` на телефоне OPPO CPH1931. Все снимки из этого списка просмотрены глазами. Хеши файлов — `sha256.txt`.

## Устройство, сборка, архив и метод

- **Телефон:** OPPO CPH1931 (`aa8d50d0`), Android 10 / ColorOS 7, экран **720 × 1600** физ. px (360 CSS px, DPR 2), светлая тема. Снимки — настоящий `adb exec-out screencap -p` из момента, когда приложение на экране.
- **Сборка:** debug APK из ветки `fix-c264-archive-intercept` (базовый прогон — из `origin/main` `6d1815ef` до правки, контрольный — с правкой). Клиент вшитый в APK (`EmbeddedAssets`, страницы и маршрут `__wynd_archive/` отдаёт `shouldInterceptRequest` → `ArchiveStore.intercept`).
- **Изоляция от чужих прогонов:** проверка шла в отдельном временном пакете **`mixeme.wynd.c264.debug`** (`applicationId 'mixeme.wynd.c264'` в `build.gradle` только локально на время сборки, после прогона откачено) со своим локальным сервером на порту **7694** и `adb reverse tcp:7694`. Пакеты `mixeme.wynd` (prod владельца), `mixeme.wynd.debug` (живой прогон C260/C262) и `mixeme.wynd.push` на телефоне **не переустанавливались и не останавливались**. После прогона оба пакета `mixeme.wynd.c264.debug` и `mixeme.wynd.c264.debug.test` удалены с телефона (`adb uninstall`, оба `Success`), пробросы `tcp:9226`/`tcp:7694` сняты, локальный сервер остановлен.
- **Архив:** настоящий полный `.wynd`, собранный сервером по маршруту `full_archive` + `stream_link` — **25 249 917 байт** (~24,1 МиБ), круг «Круг проверки C264», 1 запись с файлом-вложением **24 МиБ** (несжимаемые случайные байты). На сервере задана квота круга по умолчанию 1 ГиБ (просьба места не нужна). SMTP на локальном сервере не поднимался: код входа тестового пользователя подставлялся хешем в `pending_codes` тестовой БД, вход в приложении выполнен штатной формой ввода почты и кода.
- **Как записывался выбранный архив:** через настоящий производственный метод **`ArchiveStore.remember(context, origin, [uri])`** с URI `file:///storage/emulated/0/Android/data/mixeme.wynd.c264.debug/files/c264-test.wynd` (системный SAF-пикер на этой прошивке без «USB debugging (Security settings)» не реагирует на программные касания). Запись вызывалась временной инструментацией с последующим принудительным `SharedPreferences.edit().commit()` на диск — `remember` внутри пишет через `apply()`, а `finish()` инструментации гасит процесс сразу, поэтому без принудительного сброса на диск запись терялась (проверено на первом заходе). Временная инструментация и правка `build.gradle` **не коммитились** и удалены до гейтов. **Во время живой проверки восстановления никаких JS-обёрток или подмен моста `__wyndArchive` на странице не ставилось.**

## Причина дефекта

`ArchiveStore.intercept` создавал `WebResourceResponse` с параметром `mimeType = "application/octet-stream"` **и одновременно** клал в карту `headers` заголовки `Content-Type: application/octet-stream` и `Content-Length: <length>`. Сам WebView при преобразовании `WebResourceResponse` в сетевой ответ тоже выставляет `Content-Type` из `mimeType` и `Content-Length` из потока данных. В результате браузер получает по два значения, склеенные через запятую.

## Базовый прогон (до правки, реальные замеры на устройстве)

Измерения — `baseline-before-fix.json`, снимок — `android-c264-00-before-fix.png`:

- `fetch` на URL, который вернул мост `op: 'open'`:
  - HTTP `200`, `ok: true`;
  - заголовок `content-type`: **`"application/octet-stream, application/octet-stream"`**;
  - заголовок `content-length`: **`"25249917, 25249917"`**;
  - `blob.size` = `25249917` (байты на этом `file://`-потоке дошли), но **`blob.type` = `"application/octet-stream, application/octet-stream"`** — невалидная MIME-строка со значениями через запятую. Веб-клиент передаёт её дальше в `new File([blob], name, { type: blob.type ... })`.
- В этом базовом повторе на `file://` URI и текущем WebView телефона `restoreArchive` сам файл до обзора довёл (`android-c264-00-before-fix.png`), но с теми же дублированными заголовками. При значениях потока/метода, где авто-длина WebView равна `0` (например `HEAD` или другой стрим провайдера), ручная длина `N` склеивается с ней в **`"0, N"`** — такой несовпадающий список `Content-Length` и приводил к сбою тела и вызову `ArchiveStore.forget` в ранее наблюденном прогоне C253 (`content-length: 0, 3221707947`). Правка устраняет источник обоих вариантов, а не только один из них.

## Что изменено

- `android/app/src/main/java/mixeme/wynd/ArchiveStore.java`: в `intercept` карта заголовков теперь берётся из `responseHeaders()` и содержит **только** `Cache-Control: no-store` и `X-Content-Type-Options: nosniff`. `Content-Type` задаётся исключительно параметром `mimeType` (`"application/octet-stream"`), ручной заголовок `Content-Length` убран (его ставит WebView по потоку). Предварительная проверка открываемости URI через `openAssetFileDescriptor` сохранена.
- `android/app/src/test/java/mixeme/wynd/ArchiveStoreTest.java`: добавлен unit-тест `archiveResponseHeadersLeaveContentTypeAndLengthToWebView` — проверяет отсутствие в карте ключей `Content-Type` и `Content-Length` (без учёта регистра) и правильные значения `Cache-Control` и `X-Content-Type-Options`.

## Результат после правки (живой прогон на устройстве)

Измерения и проверки — `live-results.json`:

1. **Заголовки `GET` через WebView:**
   - `status: 200`;
   - `content-type: "application/octet-stream"` — **ровно одно значение**;
   - `content-length: "25249917"` — **ровно одно значение, точная длина файла**;
   - `blob.size = 25249917`, `blob.type = "application/octet-stream"` — чистый валидный MIME.
2. **Запрос `HEAD`:**
   - `status: 200`, `content-type: "application/octet-stream"` (одно значение), `content-length: "0"` (одно значение — под фактическое пустое тело `HEAD`, без склеенного списка), тело ответа длины `0`.
3. **Полный перезапуск процесса и штатное восстановление (`restoreArchive`):**
   - После записи `remember` процесс погашен `am force-stop`, затем запущен заново `am start`. В prefs на диске `uri` был до старта (`prefsUriBeforeLaunch: true`).
   - Выполнена настоящая навигация на `/settings/servers/accept` без единой обёртки JS: страница сама вызвала `restoreArchive()` → `androidArchiveStatus()` → `androidArchiveFile()` → разбор `File` и открыла **экран обзора восстановленного архива** «Оживить круг»: «Круг проверки C264 · 1 запись · 1 участник · 24 МБ» с кнопкой «Оживить круг» (`android-c264-01-restored-review.png`).
   - Запись архива в `ArchiveStore` **не стёрлась** (`prefsUriAfterRestore: true`, `ArchiveStore.forget` не вызывался).
4. **Проверка валидности восстановленных байтов до конца:** клик «Оживить круг» на восстановленном файле запустил оживление, и задача дошла до карточки **«Готово — 1 запись, 1 имя, 24 МБ — сверено с файлом архива, ничего не потерялось.»** со строкой приглашений и «Открыть круг» (`android-c264-02-revive-done.png`). В БД сервера задача в статусе `done`, `result_posts = 1`, `result_verified = 1`, создан новый круг `01a2c840-e3ec-7a9e-93dc-0f8b08c3caaf` (всего в таблице `circles` два круга: исходный и оживлённый).

## Гейты перед влитием

На чистом `build.gradle` без временной инструментации прогнан весь набор Gradle-задач, который запускает CI в `.github/workflows/android.yaml`:

- `testStandardDebugUnitTest testFdroidDebugUnitTest lintStandardDebug lintFdroidDebug` — `BUILD SUCCESSFUL` (включая новый unit-тест `ArchiveStoreTest`).
- `lintStandardRelease lintFdroidRelease assembleStandardRelease assembleFdroidRelease` — `BUILD SUCCESSFUL`.

Веб-код и серверный Go-код правка не затрагивает.
