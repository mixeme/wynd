# Передача: Wynd Сервер — индекс категории

Категория «Wynd Сервер» (server). Append-only, одна запись на сессию, новые — в конец.

## 2026-12-12 — выпуск 0.74.0 (сервер)

Влито в main: сервер 0.74.0 на обоих стендах (wynd.mixfed.ru, wynd2.mixfed.ru), healthy, schema 4. Тег `v0.74.0`. Ворота `scripts\test.bat` зелёные. Протокол: `docs/testing/release-0.74.0-2026-12-12.md`.

Открыто: подпись черновиков (desktop-v0.5.26, android-v0.1.26, workshop-v0.5.9, push-v0.1.10) — за владельцем («Wynd Подпись»); живые прогоны по реестру.

## Планы категории

См. `docs/plans/server/index.md`. Открытые: 43 (расхождения документов и кода — A3 отложена владельцем), 71 (снятие отработавших миграций — В-2/В-3/А-1 после проверки наших устройств), 79 (Wynd на Raspberry Pi дома за Apache — ждёт RPi 4 и домашний Apache). План 70 (README/OPERATOR.md) — ждёт прочтения владельца. Сквозные планы 46 (технический долг) и 68 (продуктовые задачи) живут в корне `docs/plans/`.

Грабли среды: Gitea push со второй попытки; rebase параллельных коммитов; CRLF при коммите.

## 2026-12-14 — инвентаризация хвостов и живые прогоны на OPPO

**Категория:** Wynd Сервер. **Worktree:** нет (сессия чтения/инвентаризации, работа в main).

### Что сделано

- **Инвентаризация открытых планов категории:** планы 43 (A3 отложена), 70 (ждёт прочтения владельца с 24.11), 71 (В-2/В-3/А-1 после проверки устройств), 79 (блокирован RPi 4). Технический долг плана 46: C210 ждёт upstream Wails PR #6566; живые прогоны §45/§55/§58/§59/§60/§8a открыты.
- **C239 заведён** (план 46): у круга нет фотографии — долг плана 82, выявлен живым прогоном 14.12. `PatchCircleInput` не содержит поле фото; `circle.renamed` несёт только текст; `FeedEventCard` показывает инициал/цвет. Решение владельца не получено.
- **C240 заведён** (план 46): кнопка «Получить код» на мгновение активна при недоступном сервере. Причина: `onMount` вызывает `void checkServer()` без await, промежуточное состояние `disabled={!instance}` не синхронизировано. Кадры: `docs/testing/button-check-flicker-2026-12-14/` (33 плотных кадра + 27 обычных).
- **§8a цвет строки состояния пройден на OPPO CPH1931** (Android 10, Wynd 0.1.26): три кадра подтверждают корректную смену цвета (светлая улица → тёмно-коричневый круг → светлая улица при возврате). Кадры: `docs/testing/status-bar-timing-2026-12-14/`. **Ограничение:** OPPO вшивает UI из 0.74.0, фикс `294080b7` вошёл в 0.74.1 — этим прогоном проверен старый интерфейс. Для проверки самого фикса нужен realme или планшет с 0.74.1+.
- **Vivaldi на OPPO непригоден для §45:** Vivaldi 8.3 требует minSdk=32 (Android 12+), OPPO на Android 10 — чёрный экран. §45 C206 остаётся открытым до планшета SM-T725 или realme.
- **Живые прогоны §58/§55/§59/§60 заблокированы** на OPPO: нет ключей endpoint'а для тестового пуша через admin API (`push_no_subscriptions`); чтение приватных данных приложения невозможно без root на Android 10. Нужен настоящий пуш от второго участника или устройство с доступом к данным.

### Открыто

- **C239** — решение владельца: добавить фото круга или зафиксировать отсутствие.
- **C240** — исправить мигание кнопки «Получить код».
- **§45 C206** — живой прогон на планшете SM-T725 или realme (Vivaldi).
- **§55 C220/C221, §58 C231, §59/§60 C229** — живые прогоны с настоящим пушем.
- **§8a** — повтор на устройстве с 0.74.1+ (realme/планшет) для проверки самого фикса `294080b7`.
- **План 70** — напомнить владельцу о README/OPERATOR.md (ждёт прочтения с 24.11).
- **План 71 В-2/В-3/А-1** — проверка на устройствах.
- **C210** — ждёт upstream Wails PR #6566.

### Состояние дерева

HEAD — `bd411734` (main). Изменения: `docs/plans/46-open-questions-and-debt.plan.md` (C239, C240), `docs/testing/status-bar-timing-2026-12-14/` (3 кадра §8a), `docs/testing/button-check-flicker-2026-12-14/` (60 кадров видео). AGENTS.md откатан (чужие изменения). Коммит и push — впереди.

### Грабли

- Vivaldi minSdk=32 > Android 10 OPPO — несовместимость обнаружена только при попытке запуска.
- `screenrecord` недоступен на ColorOS (§8a видео не снять).
- Admin push test API возвращает `push_no_subscriptions` — у админского аккаунта нет push-подписки; для теста нужен endpoint конкретного устройства.
- Кириллица в Bash-выводе искажается (CP866 mojibake) — тексты читать через Read.

## 2026-12-14 (продолжение) — C240 исправлен, C239 реализован (полный путь)

**Категория:** Wynd Сервер. **Worktree:** `dev/wynd-c239-c240`, ветка `c239-c240-fix`.

### Что сделано

- **C240 исправлен**: на обоих экранах входа (`/` и `/join`) кнопка «Получить код» зависит от `canSendCode` (сервер ответил по делу, не «unavailable» и не «outdated»), guard дублирован в `onSubmit` (Enter). Причина оказалась сильнее заявленной: при кеше сервера (C100) `instance` заполнен снимком, и кнопка стояла тёмной постоянно под плашкой «Сервер не отвечает». Тест `web/src/lib/auth/login-unavailable.svelte.test.ts`. Кадры real render (до/после/онлайн): `docs/testing/button-check-flicker-2026-12-14/`.
- **C239 реализован — решение владельца «полный путь»**: миграция `0005_circle_avatar.sql` (схема 5, `circles.avatar_blob_id`); `PatchCircleInput.AvatarBlobID` (nil=не трогать, `""`=убрать) одной транзакцией, события `circle.avatar_set`/`circle.avatar_cleared` со сводками «Фотография круга обновлена/убрана» (перепись при стирании имён — `erase.go`); блобы: `circles` в `referencingTables` (`internal/blob/refs.go`), круговая ветка в `CanAccessBlob` (текущий читатель круга), `circleBlobIDsTx` включает фото (удаление круга/архив/перенос); `ReviveSchemaVersions` +5; API: `avatar_blob_id` в PATCH `/circles/{id}` (валидация владения блоба), `circle_avatar_blob_id` в detail-ответе. Веб: `CircleContext.circlePhotoBlobId/Url`, настройка круга — Avatar + «сменить фото»/«убрать фото» (AvatarCrop, uploadBlob — как на экране лица), карточки `circle.avatar_set`/`circle.avatar_cleared` в ленте (кикеры, фото круга). Кадры real render: `docs/testing/circle-avatar-2026-12-14/` (settings, feed).
- **Проверки:** `go test ./internal/chronicle/ ./internal/blob/ ./internal/api/` — зелёные (новый `TestPatchCircleAvatar`); vitest 187 файлов / 1033 теста; svelte-check 0 ошибок 0 предупреждений; check:ui OK. Сервер собран и запущен локально (schema 5), сквозной сценарий: bootstrap → open registration → круг «Семья» → upload → PATCH avatar → detail с `circle_avatar_blob_id` → кадры.

### Открыто

- **C239** — кадры `docs/testing/circle-avatar-2026-12-14/` ждут «Принимаем»; после приёмки влить `c239-c240-fix` в main и убрать worktree/ветку. Шапка круга и список кругов фото пока не показывают — отдельное решение владельца.
- **§45 C206** — живой прогон на планшете SM-T725 или realme (Vivaldi).
- **§55 C220/C221, §58 C231, §59/§60 C229** — живые прогоны с настоящим пушем.
- **§8a** — повтор на устройстве с 0.74.1+ (realme/планшет) для проверки самого фикса `294080b7`.
- **План 70** — напомнить владельцу о README/OPERATOR.md (ждёт прочтения с 24.11).
- **План 71 В-2/В-3/А-1** — проверка на устройствах.
- **C210** — ждёт upstream Wails PR #6566.

### Грабли

- `ReviveSchemaVersions` (`internal/chronicle/revive.go`) нужно расширять при каждой новой схеме БД: иначе оживление и перенос отвергают архив свежего сервера с `archive_invalid` (поймал `TestReviveCountsArchiveTextAgainstQuota`).
- Правя `summary.go`, не перезаписать существующие функции: `summaryCircleColorChanged` был случайно заменён новыми — восстановлен.
- Кириллица в Bash-выводе искажается (CP866 mojibake) — тексты читать через Read; для HTTP-вызовов с русскими телами использовать python (`sys.stdout.reconfigure(encoding='utf-8')`), curl с `-d` из Git Bash ломает UTF-8.
EOF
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
