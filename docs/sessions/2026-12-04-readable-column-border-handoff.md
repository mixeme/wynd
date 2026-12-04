# Передача сессии 04.12: граница читаемой колонки в readable (C214)

## Сделано

- **C214 исправлен** (`b4f953b1`, ветка `readable-header`, в `main` fast-forward, пуш в Gitea `origin/main` со второй попытки):
  - `web/src/lib/styles/ui.css`: `html.desktop-window.desktop-readable .ph.app.split .split-main > .ph` получил `border-inline: 1px solid var(--line)` — боковые линии колонки в читаемом режиме.
  - Владелец выбрал вариант А (граница колонки) после показа обоих вариантов настоящим рендером; вариант Б (ужать шапку до ширины карточки) отклонён: справа шапка остаётся шире карточки на ширину полосы прокрутки.
- **Проверки:** `svelte-check` 0/0, `check:ui` OK (workshop-baseline, chrome-guard, viewport-guard, dialog-guard, first-frame-guard, check-spacing).
- **Рендер:** кадр снят из собранного этого дерева клиента (`npm run build`) и сервера (`go build ./cmd/wynd`) на стенде `127.0.0.1:7676`, данные копия `dev/data`, светлая тема, DPR 1, окно 1920×1040. Финальный кадр `04-final-c214.png` побитово равен кадру варианта А (`0a9808de…`).
- **Документы:** план 46 (карточка C214), реестр §51 (пункт «Граница читаемой колонки»), `docs/reference/ui-components.md`, `docs/CHANGELOG.md` (Unreleased), протокол — `docs/testing/desktop-readable-header-2026-12-04/README.md` (кадры 01–04 + SHA-256, замерам колонки/шапки/карточки).
- **Уборка:** worktree `dev/wynd-readable-header` и ветка `readable-header` удалены; временные скрипты съёмки удалены; левых процессов (wynd.exe, msedge) нет.

## Открыто и дальше

1. **Живой прогон §51** (реестр `docs/testing/pending-device-checks.md`, раздел 51): проверка на выпущенном Настольном 0.5.19 — maximized 1920, переключатель stretch/readable, reload, окно 1060, браузер/PWA/планшет по-прежнему 1060. Окно 0.5.19 ещё не подписано владельцем — живой прогон ждёт выпуска.
2. Память: обновить тему `desktop-width-c213.md` (см. ниже) и строку в `MEMORY.md` — уже отражает C214 и коммит `b4f953b1`.

## Решения

- Принято: вариант А — граница колонки (`border-inline: 1px solid var(--line)`).
- Отклонено: вариант Б — ужать шапку до ширины карточки (`.cbar { margin-inline: 14px }`).
- Отклонено ранее (C213): растягивать всё без ограничения как единственный режим — умолчание stretch с переключателем на читаемую колонку.

## Грабли

- Съёмка в headless Edge по CDP: мост `window.__wyndDesktop` не срабатывает, классы `desktop-window`/`desktop-readable` ставятся в скрипте вручную (в настоящем окне — app.html по мосту).
- `git push origin main` с первой попытки «Failed to authenticate user» — со второй проходит (Gitea-грабля).
- В тестовом профиле стенда много битых строк (наследие `dev/data`) — не относится к проверке вёрстки.

## Состояние дерева

- HEAD — `main` (`b4f953b1`), `origin/main` совпадает после пуша.
- Рабочие копии: все удалены, в `dev/` только чужие worktree (`dev/wynd-back-guards`, `dev/wynd-post-in-feed`) — не трогать.
- Uncommitted своих правок нет; untracked в корне — `.zcode/plans/`, `docs/testing/live-2026-12-04/`, `poll-test.png`, `tmp-icon-check/`, `tmp-push-014.apk`, `tmp-ui*.xml` — чужие/старые, не трогать.
- Запущенные стенды и процессы: нет.
