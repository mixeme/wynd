# Отчёт ревью кода Wynd (GLM, 20.12.2026)

Ветка `main`, выпуск 0.77.0 идёт — ревью только на чтение, работы не вливали, worktree не создавали, коммитов в `main` не делали до этого отчёта. Отдельный документ GLM (параллельно с чужим отчётом в `docs/code-review-2026-12-20.md`; по слову владельца чужие документы не правятся).

Проверено: Go-сервер (`internal/api`, `internal/auth`, `internal/store`, `internal/chronicle`, `internal/archive`, `internal/push`, `cmd/wynd`), веб-фронтенд (`web/src`), Desktop/Мастерская/Подпись (`cmd/wynd-desktop`, `cmd/wynd-workshop`, `cmd/wynd-signer`, `internal/workshop`, `internal/desktop`), Android + Wynd Push (`android/app/`, репо `D:\Local\Git\wynd-push`), сборка/CI/docs (`scripts/`, `.github/workflows/`, `go.mod`, `package-lock.json`, `VERSION`).

## Подтверждено исправленным в main (не находки)

| Дефект | Где исправлено |
|---|---|
| C244 — веб-вход не нормализует адрес (пробелы/регистр) | `web/src/lib/auth/origin.ts:19` |
| C241* — шифротекст Push в списке уведомлений | `wynd-push SignalText.kt`, placeholder, тесты 11/11 |
| C243 — смена сервера Push не переключает старую подписку | `wynd-push SubscriptionSwitcher.kt` + fallback по `upAppId == caller` |
| C221 — уведомление открывает ленту без фокуса записи | `android/.../WyndPushService.java:113` (`?post=`) |
| C245 — прогресс скачивания APK не показывался | `UpdateTransport.java:85` (`progress.update(count, total)`) |
| C225 — баннер версии только при следующем возврате | `wynd-push MainActivity.kt` (слушатель `Update` prefs) |

Версии консистентны: сервер 0.77.0, клиенты 0.5.30/0.5.12/0.1.29, Подпись 0.6.5 (все 3 места), Push 0.1.12.

## Найденные находки

### Критические (2)

1. **Код входа и email пишутся в лог** — `internal/auth/auth.go:50`. `LogCodes.SendCode` пишет `auth code for <email>: <code>` в stdout/файл. Активен, когда `mailer == nil` (loopback без SMTP). Любой с доступом к логам может войти под чужой учётной записью.
2. **Токен bootstrap регистрации пишется в лог** — `cmd/wynd/main.go:200`. Одноразовый токен первичной настройки `.../admin/bootstrap?token=<token>` попадает в логи процесса.

### Высокие (6)

3. **Endpoint push без DNS** — `internal/push/endpoint.go:138-140`. Подписка принимается даже если DNS не резолвится — однобитный оракул сканирования сети.
4. **CORS без whitelist** — `internal/api/cors.go:30-35`. Отражает любой валидный Origin, не сверяя со списком доверенных доменов.
5. **C243 на стороне сервера** — `internal/push/push.go`. Смена `push_server` не инициирует переподписку существующих устройств; клиенты остаются на старом endpoint (исправлено только на клиенте).
6. **C244 на стороне сервера** — `internal/api/auth.go`. Нет нормализации адреса сервера при входе (исправлено только на клиенте).
7. **Частичные миграции не откатываются** — `internal/store/migrate.go:61-76`. База остаётся на промежуточной версии после сбоя без автоматического отката.
8. **Ошибки `TouchSession` проглатываются** — `internal/api/admin.go:309`, `internal/api/server.go:296-316`. Активная сессия может истечь по расписанию без уведомления.

### Средние (5)

9. **Нет лимита на `ExpectedSize` при загрузке** — `internal/api/blobs.go:34`. Можно создать сессию загрузки на огромный размер (DoS хранилища).
10. **Чтение `archive_cutoff_tz` вне транзакции** — `internal/chronicle/archive.go:62`. Гонка чтения-записи часового пояса отсечки архива.
11. **Нет тестов на откат транзакций** — `internal/store`, `internal/chronicle`. Пути с `defer tx.Rollback()` не покрыты тестами реального отката.
12. **`{...rest}` на корневом `div.post`** — `web/src/lib/components/data/PostCard.svelte:88-89`. Произвольные атрибуты могут попасть на корневой узел карточки записи.
13. **Гонка снимка/ответа в откликах** — `web/src/routes/circles/[id]/responses/+page.svelte:81-98`. Снимок может перезаписать свежий сетевой ответ (мерцание).

### Дополнительные находки (проверка хранилища и архива, после основного отчёта)

14. **Полный архив круга выгружает emails участников** — `internal/chronicle/fullarchive.go:58-60`. Экспорт, доступный только владельцу круга, включает таблицу `accounts(id, email)` всех когда-либо бывших членов круга. PII покидает границу круга в ZIP-дамп.
15. **Все чтения BEGIN IMMEDIATE** — `internal/store/sqlite.go:45-54`. Дамп полного архива блокирует запись инстанса на время дампа (до `busy_timeout=5s`).
16. **Путь к БД в DSN не экранирован** — `internal/store/sqlite.go:32-38`. Символы `?` и `%` в пути к `wynd.db` ломают `file:`-DSN.

### Низкие (6)

17. Логи ошибок почты — `internal/api/auth.go:185,191`. Конфиденциальный контекст в общий лог.
18. Пароль админа только по длине — `internal/auth/admin.go:62-69`. Нет требований к сложности.
19. Временные файлы переносов/архивов не удаляются при ошибке — `internal/api/move.go:518,698`, `internal/backup/backup.go`. Засор диска, потенциальная утечка данных.
20. Нет санитизации `OriginalFilename` — `internal/api/blobs.go:18`. Потенциальный path traversal при хранении медиа.
21. `innerHTML` в Icon.svelte — `web/src/lib/components/Icon.svelte:14`.
22. `{@html svg}` в QrCode.svelte — `web/src/lib/components/data/QrCode.svelte:42`.

### Desktop/Мастерская/Подпись (9)

23. **C210: drag&drop файла из Проводника не работает** — `cmd/wynd-desktop/`. Нет обработки `ondrop`/`ondragover` ни в Go, ни во фронтенде. Ждут Wails PR #6566.
24. **`limitedBuffer` без тестов на многочанковую запись** — `internal/workshop/ssh.go:462-499`. Хвост журнала сборки может склеиться без переноса строки.
25. **Откат называет корень осмотра, а не каталог прерванной установки** — `cmd/wynd-workshop/frontend/src/lib/rollback.ts:37-47` (C237/C130 частично).
26. **`c184.go` биндинги не зарегистрированы в `App`** — `cmd/wynd-workshop/c184.go`, `main.go:49-341`. `DefaultBackupFolder`/`OpenLink` отсутствуют в релизе.
27. **Пароль SSH в структуре `Access` в памяти процесса** — `internal/workshop/ssh.go:45`.
28. **`chown UID 100` жёстко задан** — `internal/workshop/install.go:42, 1377`.
29. **Логи отзыва Let's Encrypt без маскирования ключа** — `internal/workshop/install.go:1786-1818`.
30. **Тест версии Подписи не проверяет манифест** — `cmd/wynd-signer/buildinfo_test.go:16`.
31. **Фейковые пути с `\` в тестовых данных** — `cmd/wynd-workshop/frontend/src/gallery/fake.ts:343`.

### Сборка/CI/docs (1)

32. **AGENTS.md ссылается на несуществующий `scripts/check-workshop-servers.mjs`** — файла нет (реальный `docs/visual/check-workshop-servers.mjs`).

## План доработки

**Этап 1 — критические (до любого релиза):**
1. Убрать код и email из лога `LogCodes.SendCode` (`internal/auth/auth.go:50`).
2. Убрать токен bootstrap из `log.Printf` (`cmd/wynd/main.go:200`).
3. Добавить DNS-валидацию endpoint push (`internal/push/endpoint.go:138-140`).
4. Добавить whitelist доверенных Origin в CORS (`internal/api/cors.go`).

**Этап 2 — высокие (до следующего релиза):**
5. Серверная нормализация адреса входа (серверная половина C244) — `internal/api/auth.go`.
6. Триггер переподписки устройств при смене `push_server` (серверная половина C243) — `internal/push/push.go`.
7. Откат частично применённых миграций — `internal/store/migrate.go` (сохранить последнюю известную версию).
8. Не проглатывать ошибки `TouchSession` — логировать/повторять, продлевать TTL.
9. Убрать `accounts.email` из полного архива круга — `internal/chronicle/fullarchive.go:58-60`.

**Этап 3 — средние:**
10. Лимит `ExpectedSize` при создании сессии загрузки — `internal/api/blobs.go:34`.
11. Чтение `archive_cutoff_tz` внутри транзакции — `internal/chronicle/archive.go:62`.
12. Тесты на откат транзакций — `internal/store`, `internal/chronicle`.
13. Явный список разрешённых атрибутов вместо `{...rest}` — `web/src/lib/components/data/PostCard.svelte:88`.
14. Порядок применения снимка/ответа в откликах — `web/src/routes/circles/[id]/responses/+page.svelte:81-98`.
15. Read-only снимки (архив, `FullSize`) — через отложенную транзакцию (`DEFERRED`), не блокирующую запись инстанса — `internal/store/sqlite.go:45-54`, `internal/chronicle/fullarchive.go:66`.

**Этап 4 — низкие и остальное:**
16-22. Санитизация имён файлов, сложность пароля админа, очистка временных файлов, тест манифеста Подписи, фиксация `c184.go` биндингов, маскирование ключей сертификатов, убрать `innerHTML`/`{@html}`, поправить путь в AGENTS.md.
23-31. Окна/Мастерская/Подпись: C210 drag&drop (зависит от Wails PR #6566, план 87), тесты `limitedBuffer`, откат каталога, биндинги `c184.go`, пароль SSH в памяти, `chown UID 100`, маскирование ключей Let's Encrypt, тест манифеста Подписи, фейковые пути в тестовых данных.

**Мониторинг вне плана:** C229/C243 живой повтор с двумя входами заблокирован стендом wynd2 (SMTP — блокер владельца).

## Ограничения ревью

Только чтение, без коммитов в `main` до этого отчёта, без worktree (релиз идёт — не мешали). Визуальная проверка UI не проводилась (кадры не утверждались, реальный рендер не снимался). Статические секреты в коде не найдены (доступы только в `myenv`, корректно по AGENTS.md).

## См. также

Параллельный отчёт (чужой, не правил): `docs/code-review-2026-12-20.md` (P1/P2/P3 по серверу, вебу, Android, Push). Свой предыдущий отчёт: `docs/review-mimo-2026-12-20.md`.
