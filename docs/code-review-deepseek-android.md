# Ревью кода Wynd: Android (Deepseek)

**Срез:** `main@47ab035b`. Категория: «Wynd Android». Только чтение исходников `android/app/src/main`. Gradle не запускался, эмулятор/устройство не подключался.

## Находки

### P1. Тап по уведомлению встроенного канала не открывает запись

**Место:** `android/app/src/main/java/mixeme/wynd/WyndPushService.java:103-126` (`route`), `android/app/src/main/java/mixeme/wynd/NotifySystemNotifier.java:39-44` (сборка уведомления), `android/app/src/main/java/mixeme/wynd/PushRegistry.java:164-180` (`instance`).

`NotifySystemNotifier.show` шлёт уведомление с `instance = "builtin:" + origin + ":" + account`. При тапе `WyndPushService.route(...)` требует `registry.get(instance) != null`. `PushRegistry` индексирует подписки по `SHA-256(origin + "\n" + account)` — строка `"builtin:origin:account"` в реестре не найдена. Даже если бы нашлась, `id(value)` отсекает по `[A-Za-z0-9_-]{1,128}` — двоеточия не пропускает, возвращает `""`, и `route` тоже возвращает `null`.

**Последствие:** нажатие на уведомление builtin-канала открывает корень интерфейса (или ничего при другом источнике) — нарушает C126/C221 («уведомление принадлежит серверу+учётке, но маршрут тапа ломается»).

**Ожидаемое поведение:** тап открывает ленту круга с фокусом на записи (`server.url() + "circles/<circle>?post=<post>"`).

**Как проверить:** юнит-тест `route(intent с instance="builtin:https://srv/|acct", circle, post)` должен вернуть путь, сейчас возвращает `null`. В `WyndPushServiceTest` проверяется только чистая `path()` — интеграции `instance → route` нет.

**Уверенность:** высокая (подтверждено чтением кода).

## Что проверено и хорошо

- Манифест/разрешения: MINIMAL (INTERNET, CAMERA, RECORD_AUDIO, локация, POST_NOTIFICATIONS, FGS remoteMessaging); `android:exported="false"` там, где нужно; `selected-media` провайдер не экспортирован; READ_EXTERNAL_STORAGE только до SDK 30.
- targetSdk 36, minSdk 21; FOREGROUND_SERVICE_REMOTE_MESSAGING declarations.
- Атомарное хранение очереди/secrets: `AtomicFile` + `failWrite` на ошибку; rollback состояния при `save()` неудаче.
- Локализация и сжатие видео: бэкап оригинала до перезаписи, откат при `save()` неудаче, таймаут 30 мин, проверка `output.length() > 0`.
- Проверка URI назначения экспорта: `content://`, не own authority, не myUid, absence userinfo/fragment.
- Происхождение push: ключ подписки = сервер+учётная запись (не источник интерфейса), C126 соблюдён.
- Путь пуша: `id()` отсекает traversal `../`, query, лишние сегменты.
- Служебный старт: пробелы в authority stripping (C238), HTTPS вне loopback, один параметр `email`.
- Сетевой интерцепт: data:/about:/file:/content: не блокируются синтетическим 403 (C202); чужой http — block; чужой https — только mainFrame.

## Границы

- Только чтение; Gradle не запускался; эмулятор/устройство не подключался; реальный рендер не проверялся.
- Не переоткрыты: C229/C243, C244, C245, C246, C239, C210/C241*, план 87, пункты из `docs/code-review-2026-11-29.md` / `2026-12-02.md`.
- Не затрагивали: флейвор `fdroid`, ресурсы/стили/доступность (TalkBack, контраст), Compose-экраны (в android-модуле их нет — только WebView+XML).
