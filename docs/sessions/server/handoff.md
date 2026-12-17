# Передача: Wynd Сервер — индекс категории

Категория «Wynd Сервер» (server). Append-only, одна запись на сессию, новые — в конец.

## Планы категории

См. `docs/plans/server/index.md`. Открытые: 43 (расхождения документов и кода — A3 отложена владельцем), 71 (снятие отработавших миграций — В-2/В-3/А-1 после проверки наших устройств), 79 (Wynd на Raspberry Pi дома за Apache — ждёт RPi 4 и домашний Apache). План 70 (README/OPERATOR.md) — ждёт прочтения владельца. Сквозные планы 46 (технический долг) и 68 (продуктовые задачи) живут в корне `docs/plans/`.

Грабли среды: Gitea push со второй попытки; rebase параллельных коммитов; CRLF при коммите.

## 2026-12-15 — фото круга везде (улочка и шапка)

**Категория:** Wynd Сервер. **Worktree:** `dev/wynd-circle-photo-everywhere`, ветка `circle-photo-everywhere`.

### Что сделано

- **Фото круга теперь показывается везде**, если стоит (иначе инициал, как раньше): на улочке (строка круга — `.sq` с фото) и в шапке круга (мини-аватар 24px рядом с названием). Реализовано по решению владельца 15.12.
- Сервер: `CircleSummary.AvatarBlobID` + `handleListCircles` отдаёт `circle_avatar_blob_id`.
- Веб: `CircleListItem.circle_avatar_blob_id`, `StreetCircle.avatarBlobId/avatarUrl` (URL резолвится в `buildStreet` через `getMediaUrl`), `CircleRow` принимает `avatarSrc`, `.sq > img` стили, `CircleBar`/`CircleLayout` — `circleAvatarSrc` (из `ctx.circlePhotoUrl`).
- Проверки: `go build`/`go test ./internal/chronicle/` зелёные; svelte-check 0 новых ошибок (4 pre-existing в `invite/[token]` и `join/[token]` — stale `$types`, есть на main); check:ui OK; vitest 186 файлов/1032 теста (1 flaky `appUpdate.test.ts` проходит в одиночку — не связано с изменениями). Кадры real render: `docs/testing/circle-photo-everywhere/` (street, circle-header).

### Открыто

- **circle-photo-everywhere** — ПРИНЯТО владельцем 15.12 («Принимаем»), влито в main; worktree и ветка убраны.
- **C239** — закрыт полностью (фото в настройках, ленте, улочке, шапке).
- **§45 C206**, **§55/§58/§59/§60**, **§8a** — живые прогоны.
- **План 70**, **план 71**, **C210** — как ранее.
