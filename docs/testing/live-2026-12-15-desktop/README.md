# Живой прогон Настольного 0.5.27 (план 80: Alt+Left, правый щелчок, Ctrl+A, DayPicker) — 15.12.2026

Окно `dist\wynd-desktop.exe` из ветки `desktop-deferred` (влит `server-ui-feel`:
миграция date-полей на DayPicker, Alt+Left, ContextMenu). Временная правка
`platform_windows.go` — CDP-порт 9333 (откачивается после прогона). Сервер —
локальный `wynd.exe` на `127.0.0.1:7676` (`%TEMP%\cpe-run`), режим регистрации
открыт, круг «Семья» (2 записи), сессия owner@example.com инжектирована в
IndexedDB окна через CDP. Ввод — CDP `Input.dispatchMouseEvent`/
`dispatchKeyEvent` (синтетический), кадры — `Page.captureScreenshot`
(настоящий рендер окна). Меню браузера в кадр не попадает — нативные меню
WebView2 вне страницы.

## 1. Alt+Left → «Назад» (план 80, решение 6 — новый код)

- Открыт круг «Семья» (`/circles/{id}`), кадр [10-altleft-in-circle](10-altleft-in-circle.png).
- Alt+Left (`rawKeyDown`, modifiers=1): путь стал `/circles`, правая панель —
  «Выберите круг», строка круга осталась [11-altleft-back](11-altleft-back.png).
- Замечание среды: `dispatchKeyEvent` без `modifiers` теряет `altKey`
  (`alt:false` в логе) — только `rawKeyDown` с `modifiers:1` даёт настоящий
  Alt+Left. Первый «тихий» прогон (09-after-altleft) был ложно-отрицательным
  из-за этого; кадр удалён.

## 2. Правый щелчок (шаг 1в, повтор 14.12 на новом коде)

- Строка круга: меню приложения «Закрепить» открылось
  [01-rightclick-row](01-rightclick-row.png).
- FAB плюс: «Новый круг»/«Новая группа»/«Присоединиться»
  [02-rightclick-fab](02-rightclick-fab.png).
- Пустое место: меню приложения нет [03-rightclick-empty](03-rightclick-empty.png).
- DOM-проверка подавления (dispatchEvent): заголовок круга `prevented=true`,
  карточка записи `prevented=true`, поле ввода `prevented=false` (системное
  меню правки остаётся — решение 4), тело `prevented=true`.
- Ограничение: `Input.dispatchMouseEvent` (button=right) порождает событие
  `contextmenu` в странице, но `defaultPrevented` на нём читается `false` до
  фазы bubbling — фактическое подавление подтверждено DOM-диспетчем и кадрами
  (нативное меню WebView2 не открывается ни на одном элементе).

## 3. Ctrl+A (шаг 4, повтор)

- В круге Ctrl+A выделил текст записей, дат и служебных строк — 180 символов,
  цвет `--selection` (#af583938) [12-ctrla-selection](12-ctrla-selection.png).
- Шапка/кнопки в выделение не попали (user-select: none работает).

## 4. DayPicker на живых экранах (шаг 5а — новый код, миграция 14.12)

- `/quota/cleanup`: кнопка «Архивировать всё до» открывает пикер
  [14-daypicker-open](14-daypicker-open.png); выбор 20 декабря закрыл пикер,
  поле показывает «20.12.2026», график перерисовался («Освободится 1,6 КБ.
  В круге останется 0 записей из 2») [15-daypicker-picked](15-daypicker-picked.png).
- `/quota/deadlines?cutoff=2026-12-20`: поля отсечки и срока — пикеры;
  пикер «Скачать до» открылся на январе 2027, день 15 выделен,
  «Сегодня» погашена (min=завтра) [16-deadlines](16-deadlines.png),
  [17-daypicker-deadline](17-daypicker-deadline.png).

## 5. ПК-браузер Edge (уточнение 08.12 — единый опыт на ПК)

Edge 159 headless, CDP 9334, окно 1200 × 800, `fine pointer` = true. Сессия
инжектирована в IndexedDB (тот же приём, что в окне). Стенд пересоздан:
`wynd.exe`, круг «Семья», 2 записи, группа «Коллеги» с этим кругом.

- Строка круга: меню «Закрепить» открылось, `prevented=true`
  [edge-row](edge-row.png).
- FAB плюс: «Новый круг / Новая группа / Присоединиться», `prevented=true`
  [edge-fab](edge-fab.png).
- Заголовок группы «Коллеги»: «Переименовать / Удалить группу»,
  `prevented=true` [edge-group](edge-group.png).
- Пустое место: `prevented=false` — остаётся меню браузера (по замыслу:
  в браузере подавление только на трёх элементах).

**Вход в Edge больше не упирается в rate limit**: сессия инжектируется в
IndexedDB напрямую (`sessions`, keyPath `origin`), код входа не нужен.

## Не проверено

- **Smoke `/dev/ctx-menu` в окне — 404**: dev-страницы гасятся в production
  (`routes/dev/+layout.ts`). Компонент `ContextMenu` ещё не встроен в боевые
  экраны; его живой прогон — после встраивания.
- **Chrome** — не проверялся (Edge подтвердил поведение; код общий,
  `finePointer()` — `matchMedia`).

## Вывод

План 80: шаг 1в (окно и ПК-браузер Edge) — пройден; Alt+Left — пройден;
Ctrl+A — пройден повторно; шаг 5а (DayPicker) — пройден на живых экранах.
Остаются: Chrome (по желанию), smoke ContextMenu (после встраивания), 3г
(кадры загрузки), snap layouts (C241).
