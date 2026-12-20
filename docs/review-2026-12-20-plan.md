# План доработки по ревью 20.12.2026

Источник находок: `docs/review-2026-12-20.md`. Порядок: критические → высокие → средние → низкие. Release не мешать — фиксы отдельными коммитами, вливание после выпуска или по решению владельца.

## Этап 1 — критические (до любого релиза)

1. Убрать код и email из лога `LogCodes.SendCode` (`internal/auth/auth.go:50`) — заменить на заглушку без секретов или удалить fallback логирование.
2. Убрать токен bootstrap из `log.Printf` (`cmd/wynd/main.go:200`) — логировать только факт наличия/отсутствия токена, без значения.
3. Добавить DNS-валидацию endpoint push (`internal/push/endpoint.go:138-140`) — возвращать ошибку, если имя не резолвится.
4. Добавить whitelist доверенных Origin в CORS (`internal/api/cors.go`).

## Этап 2 — высокие (до следующего релиза)

5. Серверная нормализация адреса входа (серверная половина C244) — `internal/api/auth.go`.
6. Триггер переподписки устройств при смене `push_server` (серверная половина C243) — `internal/push/push.go`.
7. Откат частично применённых миграций — `internal/store/migrate.go` (сохранить последнюю connues версию).
8. Не проглатывать ошибки `TouchSession` — логировать/повторять, продлевать TTL (`internal/api/admin.go:309`, `internal/api/server.go:296-316`).

## Этап 3 — средние (следующие спринты)

9. Лимит `ExpectedSize` при создании сессии загрузки — `internal/api/blobs.go:34`.
10. Чтение `archive_cutoff_tz` внутри транзакции — `internal/chronicle/archive.go:62`.
11. Тесты на откат транзакций — `internal/store`, `internal/chronicle`.
12. Явный список разрешённых атрибутов вместо `{...rest}` — `web/src/lib/components/data/PostCard.svelte:88`.
13. Порядок применения снимка/ответа в откликах — `web/src/routes/circles/[id]/responses/+page.svelte:81-98`.

## Этап 4 — низкие и остальное

14. Санитизация имён файлов при загрузке медиа — `internal/api/blobs.go:18`.
15. Требования к сложности пароля админа — `internal/auth/admin.go:62-69`.
16. Очистка временных файлов переносов/архивов при ошибке — `internal/api/move.go:518,698`, `internal/backup/backup.go`.
17. Убрать логирование конфиденциального контекста ошибок почты — `internal/api/auth.go:185,191`.
18. Убрать `innerHTML`/`{@html}` паттерны — `web/src/lib/components/Icon.svelte:14`, `web/src/lib/components/data/QrCode.svelte:42`.
19. Реализовать OLE-цель drag&drop после выхода Wails PR #6566 (или патч в форк) — `cmd/wynd-desktop/`.
20. Тесты для `Rollback`, `move_stage`, прерванной установки, C70-отката — `internal/workshop/`.
21. Доработать `shownRoot` для прерванной установки (C237/C130) — `cmd/wynd-workshop/frontend/src/lib/rollback.ts:37-47`.
22. Зарегистрировать `DefaultBackupFolder`/`OpenLink` в `cmd/wynd-workshop/main.go`.
23. Расширить `TestSignerBuildInfoVersion` проверкой манифеста — `cmd/wynd-signer/buildinfo_test.go:16`.
24. Маскирование ключей сертификатов в логах отзыва Let's Encrypt — `internal/workshop/install.go:1786-1818`.
25. Поправить путь в AGENTS.md (`scripts/check-workshop-servers.mjs` → `docs/visual/check-workshop-servers.mjs`).
26. Убрать фейковые пути с `\` в тестовых данных — `cmd/wynd-workshop/frontend/src/gallery/fake.ts:343`.

## Мониторинг вне плана

- C210 (drag&drop Настольного) — зависит от Wails PR #6566, следить за апстримом в плане 87.
- C229/C243 живой повтор с двумя входами — заблокирован стендом wynd2 (SMTP/bootstrap владельца).

## Коммит

Отчёт и план коммитить отдельно от чужих правок: `git commit -- docs/review-2026-12-20.md docs/review-2026-12-20-plan.md`.
