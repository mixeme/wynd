# Передача: Wynd Android — индекс категории

Категория «Wynd Android» (android). Append-only.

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

## Планы категории

См. `docs/plans/android/index.md`. Открытые: 50 (обёртка — проверки этапов 1–2, сквозной показ на realme 8, QR камерой, GPS, запасной FCM), 67 (F-Droid — подача MR после тега с fastlane-метаданными), 83 (только вшитый — живой прогон: вшитый/нет источника/«Назад к вводу адреса» пройдены 13.12, смена сервера данных не проверяема). A28 (пер-входовой сервер уведомлений) — отложено владельцем 07.12, не задача. C238 (адрес с пробелами/заглавными) — план 46.
EOF