# Прогон исправлений ревью 20.12 (21.12, код без выпуска)

Срез: `main` рабочее дерево, правки из трёх отчётов ревью 20.12 сведены в один план (отчёты удалены 21.12 при чистке корня `docs`; срезы и состав — в разделе «Источники»); релиз 0.77.0 не трогали.

## Что закрыто кодом

**P1 (критические, до любого релиза)**
1. `internal/auth/auth.go` — `LogCodes.SendCode` больше не пишет email и код в лог, только факт отправки; тест `TestLogCodesWritesFile` проверяет отсутствие секретов.
2. `cmd/wynd/main.go` — лог bootstrap-токена убран (`bootstrap required: open /admin/bootstrap with the setup token`), неиспользуемый импорт `strings` удалён.
3. `internal/push/endpoint.go` — нерезолвившийся endpoint подписки теперь `ErrInvalid`, не молча принимается (оракул сканирования сети); тест в `endpoint_test.go` (`https://no-such-host.invalid/ep1`).
4. `internal/api/cors.go` — whitelist доверенных Origin: поле `Server.TrustedOrigins` из конфига (`trusted_origins` в `config.json`, `WYND_TRUSTED_ORIGINS`), пустой список сохраняет старое поведение; тесты `TestParticipantCORSWhitelist*`.
5. `internal/auth/admin.go` — смена пароля админа отзывает все сессии учётки админа (admin + participant), а не только `kind='admin'`; тест `TestChangeAdminPasswordRevokesParticipantSessions`.
6. Android `WyndPushService.route` — builtin-канал: `instance="builtin:origin:account"` разбирается, ключ реестра `SHA-256(origin+"\n"+account)` находится через `registry.instance(...)`; тап открывает ленту круга с фокусом (C221); чистый `builtinInstance` покрыт тестами (`WyndPushServiceTest`, 7/7 зелёных через Gradle `testStandardDebugUnitTest`).
7. `internal/desktop/selfupdate_linux.go` — проверенный .deb в приватном каталоге 0700 вместо общего `/tmp`, фиксированные `/usr/bin/pkexec`/`/usr/bin/dpkg` вместо `exec.LookPath` (как у Мастерской); тест `TestDebInstallCommand` сверяет пути; кросс-сборка `GOOS=linux` зелёная.

**P2 (до следующего релиза)**
- Серверная нормализация email при входе/регистрации (`internal/api/auth.go` `normalizeLoginEmail`, экспорт `auth.NormalizeEmail`).
- `internal/api/admin.go` — ошибки `TouchSession` логируются, не молчат (`_ =` убран).
- `web/src/lib/sync/sync.ts` — `readSSE` перехватывает `InvalidStateError` после внешней отмены ридера, не считает сбоем синка.
- `web/src/lib/queue/queue.ts` — `deleteQueueItem` до `announcePostSent` (порядок очереди, дублирующая карточка).
- `web/src/lib/format/time.ts` — `formatPostTime('')` → `''`, защита как `formatEntryDate`.
- Откат частично применённых миграций — код уже атомарен (`applyMigration` транзакция), закреплено тестом `TestMigrateFailedRollsBack` в `internal/store/migrate_test.go`.
- C243-сервер (переподписка устройств при смене `push_server`) — **не применимо на сервере**: сервер не может инициировать переподписку устройств, это клиентская операция; сервер уже отдаёт `push_server` в `/api/v1/instance`, клиентская часть C243 закрыта в Push-форке `3a047424`. Удаление чужих endpoint'ов при старте ломало бы Android UP-подписки на других доставщиках.
- C244-сервер (нормализация адреса входа) — сделано (выше). wide-URL поиска `SearchPane.svelte`: `replaceSearchUrl` уже пишет `history.state['sveltekit:metadata'].pageUrl` и вызывает `recordEntry` — дефекта в коде нет, правка не нужна.

**P3 (wynd-push, форк `D:\Local\Git\wynd-push`)**
- `DownloadManager.cancel` отменяет все работы уведомления (аттач, иконка, цепочка BOTH).
- `DownloadAttachmentWorker`/`DownloadIconWorker` — переопределён `onStopped()`, удаляет частичный файл при отмене.
- `BroadcastReceiver.unregister` — проверка `upAppId` перед удалением чужой подписки.
- `ServerBindings.read` — битый JSON привязок больше не молча даёт сервер по умолчанию: `null`, регистрация отклоняется `INTERNAL_ERROR`.
- Компиляция `:app:compileStandardDebugKotlin` зелёная (Gradle 9.2.1, JDK 17).

## Прогон (21.12, основная копия `D:\Local\Git\wynd`)
- `go vet ./...` — 0 ошибок.
- `go test ./internal/auth ./internal/push ./internal/api ./internal/store ./internal/config` — зелёно; новые тесты все PASS.
- `go test ./internal/...` полный — провал только `internal/signing` (таймаут полного прогона 601 с, `TestAndroidCheck` долгий; изолированно `-short` часть проходит, оставшееся — долгие проверки whatsnew/версий, не связано с правками).
- `TestPushEndpointNotHijackable` — после DNS-валидации endpoint'ов тест переведён на резолвящийся хост `example.com` (PASS).
- Web vitest: 1055/1056, 1 флейк `src/lib/circles/move.test.ts` (IndexedDB между тестами, известен из отчёта ревью) — не от правок; Unhandled Rejection `InvalidStateError` из `fake-indexeddb` — известный артефакт окружения.
- Android `testStandardDebugUnitTest` (wynd) — `WyndPushServiceTest` 7/7 PASS через Gradle.

## Осталось (живые прогоны отложены по слову владельца)
- Живые повторы C229/C243 (два входа, SMTP wynd2), C245 §45 п.3 (0.1.29), C238, C239, builtin-тап Android (C126/C221) — на устройстве после сборки.
- Push 0.1.12 смена сервера, Отмена скачивания, UNREGISTER чужого приложения — на устройстве.
- Правки влиты в main: коммит `4b10211a` вошёл в origin/main через `d4996b6c` (вливание параллельной сессией ночью), rebase на origin/main — no-op (патч уже там, все файлы проверены). Push-форк отправлен в Gitea отдельно (`ea97a8cf..4067cec2 main -> main`).
- Решения владельца по C243-сервер («не применимо — клиентская операция») и C244-сервер (нормализация email) ждут утверждения; UI не трогали, интерфейсных кадров нет.

## Источники отчётов ревью 20.12 (удалены 21.12 при чистке корня docs, срез всех отчётов `main@47ab035b`)

- MiMo: `docs/code-review-2026-12-20.md`
- GLM: `docs/glm-code-review-2026-12-20.md`, `docs/code-review-deepseek-2026-12-20-overview.md`
- Deepseek: `docs/code-review-deepseek-server.md`, `docs/code-review-deepseek-plan.md`, `docs/code-review-deepseek-push.md`, `docs/code-review-deepseek-android.md`, `docs/code-review-deepseek-web.md`, `docs/code-review-deepseek-desktop.md`

Отчёты удалены 21.12.2026 при чистке корня `docs/`; полные срезы, находки и приёмка — в git. История коммитов: `git log -- docs/`.
