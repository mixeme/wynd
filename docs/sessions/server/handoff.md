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

## 2026-12-19 — карточка профиля участника (ветка `profile-card`)

**Категория:** Wynd Сервер. **Worktree:** `dev/wynd-profile-card`, ветка `profile-card`.

### Сделано

- **Сервер** (`ec4afe61`): схема 6 — `cover_blob_id` в `identity_names` (`0006_identity_cover.sql`);
  `chronicle.MemberProfile` (имя, `avatar_blob_id`, `cover_blob_id`, почта, `joined_at`,
  `post_count`, `last_post_at`, `is_self`) и `SetIdentityCover` (только своё лицо, пишет в
  последнюю неудалённую строку имени);
  `GET /api/v1/circles/{circle_id}/profile/{identity_id}`,
  `PUT /api/v1/circles/{circle_id}/profile/cover`; версия `0.77.0`, спеки openapi подняты;
  тест `TestIdentityProfile` (чужой/свой профиль, почта видна обоим, обложка только своя,
  счётчик записей и дата последней).
- **Клиент** (`ca1c69fe`): `ProfileCard` в `$ui/overlays` (Sheet + Lightbox для фото на весь экран
  + FilePicker/AvatarCrop для обложки), клик по аватару/имени автора в ленте через `PostByline`
  (`identityId`, `onprofile`), `fetchMemberProfile` в `$lib/circles/settings.ts`,
  классы кнопок в `ui-guard.mjs`, запись в каталоге `/dev/ui`, план пробела
  `docs/plans/profile-card.plan.md`, сцены кадров `/dev/smoke/e4-32` и `e4-33`.
- **Решения владельца (18.12):** почта в карточке видна **всем участникам круга** (отменяет
  сокрытие аудита 2026-09-22 для кругов); обложка — **личная в круге**, её ставит сам участник.
- **Кадры (приняты 19.12):** `docs/testing/profile-card-2026-12-18/profile-other.png` и
  `profile-self.png` — настоящий рендер (vite dev + Edge headless, 390×844, DPR 2, тема `ochre`).
  Замечания владельца по первой версии (карточка обрезана, аватар занимал строку) исправлены:
  аватар `size="md"` (34 px) слева, информация справа, почта под именем — кадры пересняты.
- Проверки: `go build ./internal/...`, `go test ./internal/api/ -run TestIdentityProfile`,
  `npm run check` (0 ошибок), `npm run check:ui` — зелёные.

### Открыто и дальше

1. Живой прогон в Настольном: клик по имени/фото в ленте, смена обложки своей карточки.
2. Проверка на Android (общий веб-клиент в WebView) — карточка и обложка.
3. Решить, нужна ли строка события в ленте при смене обложки (сейчас не пишется — не шумим).

### Решения

- Принято: почта видна всем участникам круга (слово владельца 18.12).
- Принято: обложка личная в круге (`identity_names.cover_blob_id`), не общая на сервере.
- Отклонено: инлайн-вёрстка карточки прямо на экране ленты (сторож требует компонент `$ui`).

### Грабли

- Снимок Edge headless без `--virtual-time-budget` даёт пустой кадр; адреса сцен — `e4-32`, `e4-33`
  (не собирать URL конкатенацией — получаются `e4-3other` и 404).
- `Avatar size="lg"` — 96 px с `margin: 16px auto 0`: в строке карточки он ломает компоновку,
  нужен `size="md"` и кнопка 34×34.

### Состояние дерева

`profile-card` — `ca1c69fe`; `main` — `8acae9da`; незакоммичено — нет; стенды/процессы — vite dev
остановлен.
