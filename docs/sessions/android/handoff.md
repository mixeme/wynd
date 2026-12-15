# Передача: Wynd Android — индекс категории

Категория «Wynd Android» (android). Append-only.

## 2026-12-16 — аватары 1024px @ 0.85, обновление ленты/шапки после смены фото круга

Ветка `avatar-unify-1024` (worktree `dev/wynd-avatar-unify`): два коммита:

1. `37c47cff` — fix: лента и шапка после смены фото круга (C239). `onCropDone`/`clearPhoto` в настройках круга вызывали `circle.refresh()` → `loadMeta` → `loadCirclePhotoUrl`, так шапка (`CircleBar`/`CircleLayout`) и лента (`FeedEventCard` событие `circle.avatar_set`) подхватывают новое фото сразу при возврате в круг (путь `/circles/[id]` не меняется, макет не перемонтируется).
2. `6825555b` — avatar: unify to 1024px @ 0.85 quality. `AVATAR_OUTPUT_PX` 512→1024 (`web/src/lib/media/crop.ts`); аудио-обложка quality 0.8→0.85 (`web/src/lib/media/audioTags.ts`); тесты `crop.test.ts` и доку `docs/reference/client-reference.md` обновлены; CHANGELOG `Unreleased` пополнен.

Ворота: `npm ci && npm run check && npm run lint && npm run test` — зелёные (web/media тесты 79/79, сборка OK). Android unit тесты не троганы (код общий web/desktop/android — `media/crop.ts` используется в PWA/desktop/android).

## 2026-12-14 — видео с дефектом анимации восстановлено (продолжение)

Видео владельца из прерванной сессии найдено в кэше ZCode (`video-cache/sess_d7ff4e4f`): двойная экспозиция на переходе «Хронология ↔ Обсуждение» на OPPO (0.1.26, вшитый 0.74.0). Кадры — `docs/testing/anim-discussion-transition-2026-12-14/`. Проверка тегов: правка 12.12 (`575783a0`, merge `8b21290c`) слита после тега `v0.74.0` — в android-v0.1.26 её нет (в тегах только `v0.74.1`/`desktop-v0.5.27`), на выпущенной сборке дефект ожидаем. Правка системная (класс-level CSS для всех узких переходов), новый дефект не заводился; запись в плане 86 п.2, живой повтор — §8a после следующего выпуска Android. Второе видео (мигание «Получить код») — C240, заведено параллельной сессией.

## 2026-12-14 — C238 исправлен (нормализация адреса сервера)

Ветка `android-c238` (worktree `dev/wynd-android-c238`): `28b862a6` — `ServerOrigin.parse` снимает внутренние пробелы и приводит адрес к нижнему регистру до `URI`; `StartupTarget.parse` убирает пробелы только в authority (`stripAuthoritySpaces`) — путь, токен приглашения и почта остаются как набраны, токен с пробелом внутри отклоняется, а не чинится; `bff164a4` — плашка стартового экрана считает host по той же нормализации (иначе `new URL` с пробелами в authority даёт пустой host). Тесты: `ServerOriginTest.stripsInnerSpacesAndLowersCaseFromTypedAddress`, `StartupTargetTest.stripsAuthoritySpacesBeforeParsing`. Ворота: Android unit оба flavor (`standard`, `fdroid`) зелёные, `svelte-check` 0/0, vitest `startup.test.ts`/`links.test.ts` 26/26. Свежая копия без `node_modules` — `prepareStartupSync` падал на `@sveltejs/kit`; лечится `npm ci` в `web/`.

Открыто: живой повтор на realme (SwiftKey, «Wynd. Mixfed. Ru» → проверка и вход) после выпуска APK; план 46 C238 — ждёт выпуска. План 83 §3.а: смена сервера данных не проверяема (один сервер), старые `interface-servers.json` с `source` не проверялись. Сессия realme сброшена ошибочным тапом — вход восстанавливает владелец.

## 2026-12-14 — живой прогон плана 83 §3.а на realme (частично)

Протокол: `docs/testing/live-2026-12-13-realme/README.md` (категория device-checks). realme RMX3085, Wynd 0.1.26, вшитый 0.74.0: вшитый открывается, экрана источника нет, «Назад к вводу адреса» работает; смена сервера данных не проверяема (один сервер). Найден дефект C238 (адрес с пробелами/заглавными не нормализуется, план 46). Прогон прерван ошибочным тапом — сессия realme сброшена, вход восстанавливает владелец (код на почту). Открытый вопрос плана (старые `interface-servers.json` с `source`) на прогоне не проверялся.

## 2026-12-10 — Android только вшитый интерфейс (план 83)

Влито в main (`067e5b90`): серверный режим страниц снят; `InterfaceCatalog` без `source`; экран «Сервер данных» вместо «Источника интерфейса»; сброс SW при смене сервера данных сохранён. Ворота зелёные (Android unit оба flavor, сборка web). Живой прогон на устройстве не выполнен — реестр §3.а (вшитый открывается, смена сервера данных, «Назад к вводу адреса», экрана источника нет).

## 2026-12-12 — батарея: диалог «Разрешить» (план 76)

Влито в main (`546255e5`): `PushBridge.openBatterySettings` открывает системный диалог `ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` («Разрешить»); запасной путь — список настроек; флаг `batterySettingsOpen` + `batteryResult()`; `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` в манифесте с `tools:ignore="BatteryLife"`; текст ссылки «Разрешить работу в фоне» (принят владельцем 12.12). Живая проверка на OPPO (debug APK): диалог показывается, whitelist обновляется.

Открыто: полный прогон через экран приложения (DangerNote → ссылка → диалог → возврат) — нужен блок без доставщика (встроенный канал) или чистая установка; при публикации в Play — редакция без `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` (решение при публикации).

Грабли: ColorOS `am start -a ... -d package:` открывает «Экран и яркость» — рабочий путь `am start -n com.android.settings/.fuelgauge.RequestIgnoreBatteryOptimizations -d package:...`; `dumpsys deviceidle whitelist` позволяет откатить состояние.

## 2026-12-15 — версия приложения в подвале «О приложении»

Влито в main (коммиты `338c52e4`, `b56638ac`, `ce08371b`, ветка `footer-version`).

Дефект владельца: в Android нигде не видна версия программы. Причина — `UpdateController.status()` отдаёт `version: BuildConfig.APP_VERSION` (`android/version.properties`, сейчас 0.1.27), веб-стор `androidUpdate.version` заполнялся, но ни один экран его не читал; подвал `AboutFooter` печатал только версию интерфейса (`VERSION`, 0.75.0).

Сделано: в подвале после `Wynd 0.75.0` — сегмент «приложение 0.1.27»; у Настольного тем же словом — «приложение 0.5.28». В браузере/PWA подвал прежний. `refresh()` в `update.svelte.ts` принимает версию при `protocol === 1` и без `capabilities.updates`, чтобы fdroid-сборка тоже показывала номер.

Формулировки приняты 15.12 (строчными, «приложение» у обоих клиентов); кадры приняты 15.12 («Принимаем») — `docs/testing/footer-version-2026-12-15/`.

Открыто: живой прогон на устройстве после выпуска — подвал «Настроек» с номером; номер виден со сборкой 0.1.28 и позже.

## Планы категории

См. `docs/plans/android/index.md`. Открытые: 50 (обёртка — проверки этапов 1–2, сквозной показ на realme 8, QR камерой, GPS, запасной FCM), 67 (F-Droid — подача MR после тега с fastlane-метаданными), 83 (только вшитый — живой прогон: вшитый/нет источника/«Назад к вводу адреса» пройдены 13.12, смена сервера данных не проверяема). A28 (пер-входовой сервер уведомлений) — отложено владельцем 07.12, не задача. C238 (адрес с пробелами/заглавными) — план 46.
EOF