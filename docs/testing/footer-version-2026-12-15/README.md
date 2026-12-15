# Версия оболочки в подвале «О приложении» — 15.12.2026

Задача: версия программы не видна в Android; решено добавить сегмент версии
оболочки в подвал `AboutFooter`, то же для Настольного. Формулировки утверждены
в чате 15.12: сегменты строчными — «приложение X» (В1) и «настольный X»;
версия интерфейса (`Wynd 0.75.0`) остаётся; браузер/PWA — байт-в-байт прежний
подвал.

## Основа

- `web/src/lib/components/data/AboutFooter.svelte` — подвал «Wynd x.y · AGPL-3.0
  · исходный код · лицензии» (план 47, 2.21; `docs/reference/ui-components.md`,
  строка про `AboutFooter`).
- Данные: Android — `androidUpdate.version` из моста (`UpdateController.status()`,
  `BuildConfig.APP_VERSION` из `android/version.properties`); Настольный —
  Wails-метод `App.Version()` (`cmd/wynd-desktop/main.go:717`,
  `internal/desktop/version.go`), веб-частью раньше не вызывался.

## Изменение (точный список)

1. `AboutFooter.svelte`: два условных сегмента после `Wynd {appVersion}` —
   `· приложение {androidUpdate.version}` и `· настольный {desktopVersion()}`.
   Без моста сегмента нет — текст прежний.
2. Новый `web/src/lib/desktop/version.svelte.ts`: `loadDesktopVersion()` читает
   `App.Version()` один раз, отказ молчит.
3. `web/src/lib/android/update.svelte.ts` `refresh()`: версия принимается при
   `protocol === 1` и без `capabilities.updates` (fdroid-сборка).
4. Тесты: `version.test.ts` (4), `update.test.ts` (+2: fdroid-версия,
   чужой протокол).
5. `scripts/render-footer-version.mjs` — съёмка кадров (остаётся для повторов).

Строка не нажимается, без шеврона; до ответа моста сегмента нет.

## Рендер

- Инструмент: настоящий рендер Svelte-исходников коммита `338c52e4`
  (ветка `footer-version`), vite dev (порт 5175 — 5173 занят чужим vite из
  `wynd-desktop-deferred`) + headless Edge (CDP).
- Команда: `node scripts/render-footer-version.mjs`; маршрут `/settings`
  (`?client=android|desktop` — подмена мостов до загрузки страницы, по одному
  мосту на кадр, как в реальности; скрипт ассертом проверяет отсутствие чужого
  сегмента).
- Размеры/масштаб/тема: Android 390×780 mobile, Настольный 1060×780;
  deviceScaleFactor 1; светлая и тёмная через `prefers-color-scheme`.
- Подменённые данные: Android — `version: '0.1.27'` (как у выпуска 0.1.27),
  Настольный — `Version() → '0.5.28'`; в кадрах Настольного также видна строка
  «Проверить обновления» (мост с `CheckSelfUpdate`), в Android-кадрах — своя
  строка из прежнего поведения.

## Изображения и хеши (sha256, первые 16)

| Кадр | Хеш |
| --- | --- |
| `android-settings-light.png` | `80ba1f247f48b25c` |
| `android-settings-dark.png` | `ffad6a271a6370e3` |
| `desktop-settings-light.png` | `4e5dbad9b3c398cf` |
| `desktop-settings-dark.png` | `151f7a56842ad6f1` |

## Осмотр и границы

- Осмотр кадров: шапка «Настройки», строки «Серверы / Приложение / Что нового
  в Wynd», строка обновления, подвал с новым сегментом — оформление и
  интервалы прежние; переносов нет; в тёмной теме цвета системные.
- Проверки: vitest desktop 10 файлов/59 тестов и android 13/59 — зелёные;
  `svelte-check` 0 ошибок 0 предупреждений.
- Границы: кадры с подменёнными мостами (настоящий Android-мост и окно
  Wails в headless-рендере недоступны); живой прогон на устройстве и в окне —
  после выпуска. DOM-проверка и тесты геометрию подвала не подтверждают —
  подтверждение только кадры выше.

## Ответ владельца

- Смысл (сегмент версии в подвале, строчными, оба клиента): утверждён в чате
  15.12 («B1», «строчные», «Сделать так же и для Настольного»).
- Вёрстка кадров: показана 15.12 — ждёт «Принимаем».
