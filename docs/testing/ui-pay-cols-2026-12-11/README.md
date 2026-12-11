# Панель администратора: оплата — кадры после удаления дублирующего `<style>.cols` (11.12.2026)

## Основа
- Экраны: `src/routes/admin/pay/+page.svelte` («Оплата») и
  `src/routes/admin/pay/donate/+page.svelte` («Сбор») — коммит `80d7e85a`
  (предыдущий `fefdc88b` убрал блок из `admin/pay` и `admin/pay/donate`).
- Изменение: локальный `<style>.cols { display:flex; gap:44px } .cols > div { flex:1 }`
  удалён из обоих экранов; геометрия теперь берётся из глобального класса
  `.cols` в `src/lib/styles/ui.css:3441` (`display:flex; gap:40px; flex:1; min-width:0`)
  с адаптивным схлопыванием в столбик при ≤600px (`ui.css:4132`).
- `STYLE_BLOCK_SCREENS` в `web/scripts/ui-guard.mjs` обновлён:
  из списка вычеркнуты `src/routes/admin/pay/+page.svelte` и
  `src/routes/admin/pay/donate/+page.svelte`.

## Рендер
- Браузер: Microsoft Edge (headless `--headless=new`), CDP `Page.captureScreenshot`,
  1280×720, DPR 1, тёмная тема (`body.dark`).
- Источник: Vite dev `127.0.0.1:5178` (конфиг с прокси `/api` → `127.0.0.1:7677`),
  локальный сервер Wynd `127.0.0.1:7677` на изолированной базе
  `dev/shot-data`, вход в панель по паролю из `myenv/wynd/credentials.txt`.
- Снимок настоящий (Headless Chromium через CDP), не перерисовка.

## Изображения
| Кадр | Файл | Что видно |
|---|---|---|
| 1280×720, тёмная тема: «Оплата» — реквизиты и «Как это видит человек» | [admin-pay.png](admin-pay.png) | две колонки рядом, зазор 40px, `gap: 40px` |
| 1280×720, тёмная тема: «Сбор» — баннер и настройки | [admin-pay-donate.png](admin-pay-donate.png) | две колонки рядом, зазор 40px |

## Проверка computed style
- `admin/pay`: `.cols` — `display:flex`, `flex-direction:row`, `gap:40px`,
  колонки по 364px, блок 768px при viewport 1280.
- `admin/pay/donate`: то же.

## Не снято
- `src/routes/admin/pay/requests/[id]/+page.svelte` — требует существующей заявки на
  подписку; в свежей базе подписка выключена. Его блок `.cols` после правки
  использует тот же глобальный класс, локальный override `.cols` удалён
  (оставлены `.side` и `.actions`). Визуально идентичен двум кадрам выше
  по разметке `.cols`.

## Автопроверки
- `npm run check:ui` — OK (включая `checkStyleBlocks` и `checkLibraryClasses`).
- `npm run check` (svelte-check) — 0 ошибок, 1 предупреждение в
  `dev/smoke/android-startup` (не затронуто).
- `check-spacing` — OK.

## Ответ владельца (11.12.2026)
- Вёрстка принята: оба кадра (`admin-pay`, `admin-pay-donate`).
- Зазор 40px между колонками `.cols` принят — глобальный класс, без локального override.
- Третий экран (`requests/[id]`) не снят; его `.cols` использует тот же глобальный класс, принят по разметке.

## Отличие от исходника
- Зазор между колонками: 44px → 40px (глобальный `.cols`).
- Если 44px был намеренным, вернуть локальный override `gap: 44px` только на
  этих экранах (влияет на `admin/access`, `admin/people/[id]`, `AdminWideLayout`).
