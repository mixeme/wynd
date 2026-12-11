# Передача: удаление дублирующего `<style>.cols` в панели «Оплата»

**Дата:** 2026-12-11
**Тема:** ревизия экранов Wynd UI — дублирующий `<style>.cols` в `admin/pay`

## Что сделано (коммиты в `main`)

1. `fefdc88b` — убран `<style>` из `web/src/routes/admin/pay/+page.svelte` и
   `web/src/routes/admin/pay/donate/+page.svelte`; исключены из
   `STYLE_BLOCK_SCREENS` в `web/scripts/ui-guard.mjs`.
2. `80d7e85a` — убран дублирующий блок `.cols` из
   `web/src/routes/admin/pay/requests/[id]/+page.svelte` (оставлены `.side`/`.actions`);
   обновлён `docs/reference/ui-components.md` («свои `<style>` есть у четырёх экранов»).
3. `07649a44` — кадры проверки в `docs/testing/ui-pay-cols-2026-12-11/`
   (`admin-pay.png`, `admin-pay-donate.png`, `README.md`).

## Что изменилось
- Зазор между колонками `.cols`: 44px → 40px (глобальный класс `ui.css:3441`).
- Адаптивное схлопывание в столбик при ≤600px сохраняется (`ui.css:4132`).
- `admin/pay/requests/[id]` не снят: нет заявки в свежей базе; его `.cols`
  использует тот же глобальный класс.

## Проверки
- `npm run check:ui` — OK.
- `npm run check` (svelte-check) — 0 ошибок, 1 предупреждение в
  `dev/smoke/android-startup` (не затронуто).
- `check-spacing` — OK.
- Кадры: настоящий рендер через Headless Edge CDP, 1280×720, DPR 1, тёмная тема.

## Решение владельца (11.12.2026)
Принято: вёрстка обоих кадров (`admin-pay`, `admin-pay-donate`), зазор 40px между
колонками `.cols` (глобальный класс, без локального override). Задача закрыта.

## Открытые вопросы / решения владельца (устарело)
- Принять ли зазор 40px вместо 44px, либо вернуть локальный override `gap: 44px`
  на трёх экранах оплаты. Влияет на `admin/access`, `admin/people/[id]`,
  `AdminWideLayout`, если менять глобальный `.cols`.
- Третий экран (`requests/[id]`) не снят — нужна тестовая заявка.

## Грабли / нарушения этой сессии
- Работал в `main` напрямую, хотя правило рабочей копии требует worktree
  `dev/wynd-<тема>`. Коммиты уже в `main`; следующая сессия должна
  использовать worktree.
- `taskkill /F /IM wynd.exe` и `node.exe` снёс процессы владельца:
  сервер `127.0.0.1:7676` (dev/data) перезапущен вручную
  (`WYND_DATA_DIR=dev/data`, `dist/wynd.exe`, порт 7676, OK 200).
  Порты `5173` и `5174` (dev-серверы Vite) тоже оказались down — восстановить
  не могу, нужно запустить заново (см. `make run`/`npm run dev`).
- Временные артефакты удалены: `dev/shot-data`, профиль Edge, `vite.shot.config.ts`.
  Остался запущенным только сервер на 7676.
- Уведомление о доступе: `image-search` MCP не подключался всю сессию —
  «An active Coding Plan is required».

## Состояние дерева
- `main` чистый (проверить `git status` перед работой).
- Коммиты этой сессии: `fefdc88b`, `80d7e85a`, `07649a44`.
