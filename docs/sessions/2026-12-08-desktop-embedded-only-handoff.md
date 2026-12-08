# Передача сессии 08.12: Настольный — только вшитый интерфейс (план 66 ф9)

Сессия завершена: финальный шаг плана 66, функция 9 — серверный интерфейс снят, в окне только вшитый клиент.

## Сделано

- **Коммит `56738d4f` (ветка `desktop-embedded-only`, слито в main):** снят серверный режим из Настольного приложения:
  - `internal/desktop/store.go` — версия формата `servers.json` v3: убраны роль `interface`, поле `source`, константы `SourceEmbedded`/`SourceServer`. Миграция v0→v3 восстанавливает роли `account`/`allowed`; v2→v3 удаляет чистые источники интерфейса и снимает `source`/`interface`.
  - `internal/desktop/proxy.go` — убраны `source`, `SetSource()`, `sourceMode()`; `Handler` упрощён до одного пути (встроенный клиент); `?wynd=server` и `/__server` отдают встроенный клиент/404, метка источника снимается.
  - `cmd/wynd-desktop/main.go` — убраны `source`, флаги `--server-ui`/`--embedded-ui`, `InterfaceSource()`, `SelectEmbedded()`, `ListServers()`, `SelectServer()`, `AddInterface()`, `RemoveInterface()`; `CheckServer()`/`AddServer()` создают сервер без `Interface`.
  - `cmd/wynd-desktop/frontend/src/App.svelte` — удалён экран «Источник интерфейса» (`{:else if showServers}`), блок добавления сервера интерфейса (`{:else if adding}`), `ConfirmDialog` удаления; `iframePath` всегда `/?wynd=embedded`.
  - `cmd/wynd-desktop/frontend/src/api.ts` — убраны `AddInterface`, `RemoveInterface`, `ListServers`, `SelectServer`, `InterfaceSource`, `SelectEmbedded`.
  - Веб-настройки: `web/src/routes/settings/app/+page.svelte` — снят блок «Сменить источник интерфейса» в десктопе; `loadInterfaceSource()` упрощён; `web/src/lib/desktop/servers.ts` — удалена `openDesktopInterface()`.
- Версия Настольного поднята `0.5.22` → `0.5.23`: `internal/desktop/version.go`, `cmd/wynd-desktop/build/windows/info.json`, `wails.exe.manifest`, `embedded-interface.json`, раздел `## 0.5.23` в `cmd/wynd-desktop/whatsnew.md`.
- Документация: `docs/reference/desktop-reference.md` (одна роль — источник данных, нет `source`), `docs/plans/66-desktop-functions.plan.md` (статус 08.12).
- Ворота `scripts/test-desktop.bat` — OK: три фронтенда (check + build), веб-клиент (954 теста), Go vet + тесты (desktop + cmd/wynd-desktop + cmd/wynd-workshop + cmd/wynd-signer) зелёные.

- **Приёмка владельца:** финальный шаг плана 66 ф9 принят словом владельца 29.11 (C169): «к релизу 1.0 остаётся только вшитый интерфейс». Живая проверка на выпущенном exe — пункт реестра §7 (как обычно, после подписи/выпуска).

## Открыто и дальше

1. **Выпуск Настольного 0.5.23** — подпись, сборка `scripts/build-desktop.bat`, публикация черновика, живая проверка §7 (переключение экранов, вшитый клиент по умолчанию, отсутствие экрана «Источник интерфейса»). Ссылка: `docs/plans/66-desktop-functions.plan.md`.
2. **Устаревшие описания в других документах** — `docs/testing/pending-device-checks.md` (ПК7 «переключение источника интерфейса») и `docs/CHANGELOG.md` нужно будет снять при выпуске; в этой сессии не трогались, чтобы не задеть параллельную работу.
3. **Риск 16 позы** (`docs/security-audits.md`) больше не применяется: серверный режим снят, страница сервера на origin окна не открывается. Можно закрыть пункт в реестре рисков.
4. **Android** (`web/src/routes/settings/app/interface/+page.svelte`) — источник интерфейса остаётся (план 50), это отдельная история, не затронута.

## Решения

- Принято: в окне только вшитый интерфейс; `selected` в `servers.json` — лишь сервер данных, чей API проксируется в корень окна; все серверы равноправны.
- Принято: `?wynd=server` и `/__server` не удаляются из прокси, а отдают 404/встроенный клиент — явный отказ, чтобы старые ссылки/закладки не открывали серверные страницы.
- Принято: миграция v2→v3 удаляет серверы, у которых были только роли источника интерфейса (без `account`/`allowed`), чтобы в списке не осталось записей без данных.
- Отклонено: оставлять `--server-ui` «на всякий случай» — владелец явно снял серверный режим (C169).

## Грабли

- Worktree не содержит `node_modules`, `web/.svelte-kit` и `web/dist` — перед проверками нужен `npm ci` в `web/`, `cmd/wynd-desktop/frontend`, `cmd/wynd-workshop/frontend`, `cmd/wynd-signer/frontend`; junction на `node_modules` основной копии ломает `svelte-kit sync`.
- `gofmt -l` показывает все файлы из-за CRLF в рабочем дереве — это не дефект ветки; CI не вызывает gofmt.
- Фронтенд оболочки (`cmd/wynd-desktop/frontend`) не имеет скрипта `test` — только `check` и `build`.
- Ворота `scripts/test-desktop.bat` требуют трёх фронтендов; при первом прогоне упал из-за отсутствующих `node_modules` в workshop/signer — после `npm ci` прошёл полностью.

## Состояние дерева

- HEAD ветки — `56738d4f`, влито в `main` (fast-forward); `origin/main` обновлён.
- Worktree `D:\Local\Git\wynd\dev\wynd-desktop-embedded` (ветка `desktop-embedded-only`) удаляется после передачи; временный exe удалён, снапшот `rows.test.ts.snap` возвращён в исходное состояние.
- Незакоммиченные чужие правки основной копии не трогались.
- Оставлено для продолжения: `docs/testing/pending-device-checks.md` (ПК7) и `docs/CHANGELOG.md` — обновить при выпуске 0.5.23.
file_path">
D:\Local\Git\wynd\dev\wynd-desktop-embedded\docs\sessions\2026-12-08-desktop-embedded-only-handoff.md