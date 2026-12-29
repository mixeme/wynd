# C257: вшитый клиент не отдаёт серверный HTML при активном/старом service worker (29.12.2026)

## Что чинили (решение владельца 29.12 — вариант А: чинить сейчас, влить без выпуска)

Дефект C257: в вшитом Android-клиенте заглушка service worker `EmbeddedAssets.NOOP_WORKER` сама вызывала `e.respondWith(fetch(e.request))`. Для маршрутов без расширения (`/settings/app` и т. п.) `EmbeddedAssets.servesIndex` требовал `request.isForMainFrame()`, а в перехватчике service worker это `false` — маршрут уходил в сеть за HTML сервера вместо `index.html` из APK (обход модели плана 83). Разбор исходного дефекта — в [протоколе §56](../live-2026-12-28-s56-first-frame/README.md) (раздел про побочную находку).

## Правка (невидимая логика транспорта WebView, вёрстка не менялась)

Коммит `62df0445` в ветке `c257-embedded-sw` (два изменённых main-файла + тесты):
- `EmbeddedAssets.NOOP_WORKER` — воркер **без обработчика `fetch`**: только `install` (`self.skipWaiting()`) и `activate` (удаление всех старых кэшей `CacheStorage` и `self.registration.unregister()`). Без `fetch`-обработчика браузер не отдаёт воркеру запросы — они идут обычным путём в `WebViewClient.shouldInterceptRequest`, где `isForMainFrame()` истинно. Самоотмена регистрации снимает уже зарегистрированный на устройстве прежний воркер.
- Вторая линия защиты (на случай запроса из уже активного старого воркера, пока новая заглушка не активировалась): `EmbeddedAssets.intercept` вызывает `servesIndex(asset, request.isForMainFrame(), isDocumentAccept(request.getRequestHeaders()))` — маршрут без расширения с заголовком `Accept: text/html` получает `index.html` из APK и через `ServiceWorkerClientCompat`. Запросы `fetch`/XHR с `application/json` или универсальным `Accept` и пути с расширением/серверные `/api` по-прежнему не подменяются (`isServerPath`).
- `MainActivity.java` — только поясняющий комментарий в `ServiceWorkerClientCompat` (сам вызов `e.intercept(request)` уже был общим).

## Автоматические проверки (фактические)

- `testStandardDebugUnitTest`: **150 тестов, 0 failures, 0 errors, 0 skipped**; из них `EmbeddedAssetsTest` — **11/11** (обновлены проверки воркера, добавлены `serviceWorkerHtmlNavigationAlsoFallsBackToIndex` и `documentAcceptHeaderIsCaseInsensitiveAndStrict`).
- `lintStandardDebug`: зелёный, BUILD SUCCESSFUL.
- `assembleStandardDebug`: зелёный. APK вшил `index.html` с локальным CSS `0.CKeEULUc.css` и 2 font-preload Golos Text.

## Живая проверка на OPPO CPH1931 (Android 10, 720 × 1600, масштаб 1)

Пакет `mixeme.wynd.debug` ставился рядом с подписанным `mixeme.wynd` 0.1.30 (его данные не менялись). Вход штатным UI-входом в существующую учётную запись `wynd@dev.mixdep.ru` на `wynd.mixfed.ru` по коду из письма (без включения push на debug).

Прогон `verify_c257_cdp.py` — **без CDP `Fetch`-подмены HTML**, штатный путь WebView и `EmbeddedAssets`, с очисткой HTTP-кэша перед проверками. Две независимые сессии холодного старта (PID `29323` и `29619`), в каждой 5 шагов: стартовая улица, затем `Page.navigate` на `https://wynd.mixfed.ru/settings/app`, затем `Page.reload(ignoreCache=true)` на том же маршруте, затем `Page.navigate` на `https://wynd.mixfed.ru/settings/app/notify` и на `https://wynd.mixfed.ru/settings`.

**Итог: 10 из 10 проверок маршрутов прошли (все 10 снимков/шагов обеих сессий PASS, плюс оба стартовых шага тоже PASS):**
- `performance.getEntriesByType('navigation')[0].transferSize` = **300** в каждом из 10 шагов навигации/перезагрузки (ответ перехвачен локально из APK; при уходе в сеть ранее было ~8947 байт);
- первый `<link rel="stylesheet">` — локальный `/_app/immutable/assets/0.CKeEULUc.css` из этого APK, font-preload — **2** (`GolosText` из `app.html` этой сборки);
- в logcat для каждой из этих навигаций и перезагрузки есть `main frame embedded intercept=true url=...` (`settings/app` дважды в каждой сессии — прямая навигация и `reload`, плюс `settings/app/notify` и `settings`); полный срез логов — `logcat-wyndandroid.txt`;
- service worker на страницах **не остаётся активным**: `navigator.serviceWorker.controller` = `false`, число регистраций `getRegistrations()` = **0** во всех 10 точках замера — заглушка активировалась, почистила кэши и отменила собственную регистрацию.

Сырые JSON-замеры всех шагов обеих сессий — `cdp-results.json`. Ниже кадры второй сессии (первые кадры с теми же именами шагов перезаписаны второй сессией скриптом съёмки — значения и JSON сохранены для всех 10 шагов). Размеры 720 × 1600, тема «Как в системе» (светлая), масштаб 1. Проверены визуально: отрисован настоящий вшитый интерфейс, вёрстка прежняя.

| Файл | SHA-256 |
|---|---|
| `settings-app-nav.png` | `6a21cb930e1cb0bf950ed7399bf3d04ac178b3c1223fbd6baf03231ae429d43f` |
| `settings-app-notify-nav.png` | `ffc68ae7574578088da9014db26f1e48550591d961924522ce55b3dcafd8fa3c` |
| `settings-app-reload.png` | `a8d40b2d3afdbe5b75994b3137dfd93557ecda24985698f9d3dec77983e9a238` |
| `settings-nav.png` | `a4cc35c7bdc5b1e7096f70e008dc49a466346d825c98cf146c0c33d434509e44` |

## Очистка после прогона

- `mixeme.wynd.debug` удалён с OPPO (`Success`); по `pm list packages` остались только `mixeme.wynd` и `mixeme.wynd.push`. Пробросы портов `adb forward` сняты.
- Сессия debug-входа на `wynd.mixfed.ru` (`Wynd Android`, создана `2026-12-29T07:24:59Z`) отозвана через API (`DELETE /api/v1/sessions/{id}` → HTTP 200), временная скриптовая сессия отозвана последней (HTTP 200). Push-подписки на debug не создавались.

## Закрытие

Пункт C257 **не закрывается** по правилу общего выпуска: код в `main` (без выпуска), а закрытие — живой повтор на подписанном выпущенном APK после общего выпуска всех продуктов (переход маршрутов/перезагрузка на `/settings/app` отдаются из APK, старый воркер снят). Статус строки в `tasks.md` перенесён в «ждёт выпуска».
