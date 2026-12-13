# Передача: Wynd Android — индекс категории

Категория «Wynd Android» (android). Append-only.

## 2026-12-10 — Android только вшитый интерфейс (план 83)

Влито в main (`067e5b90`): серверный режим страниц снят; `InterfaceCatalog` без `source`; экран «Сервер данных» вместо «Источника интерфейса»; сброс SW при смене сервера данных сохранён. Ворота зелёные (Android unit оба flavor, сборка web). Живой прогон на устройстве не выполнен — реестр §3.а (вшитый открывается, смена сервера данных, «Назад к вводу адреса», экрана источника нет).

## 2026-12-12 — батарея: диалог «Разрешить» (план 76)

Влито в main (`546255e5`): `PushBridge.openBatterySettings` открывает системный диалог `ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` («Разрешить»); запасной путь — список настроек; флаг `batterySettingsOpen` + `batteryResult()`; `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` в манифесте с `tools:ignore="BatteryLife"`; текст ссылки «Разрешить работу в фоне» (принят владельцем 12.12). Живая проверка на OPPO (debug APK): диалог показывается, whitelist обновляется.

Открыто: полный прогон через экран приложения (DangerNote → ссылка → диалог → возврат) — нужен блок без доставщика (встроенный канал) или чистая установка; при публикации в Play — редакция без `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` (решение при публикации).

Грабли: ColorOS `am start -a ... -d package:` открывает «Экран и яркость» — рабочий путь `am start -n com.android.settings/.fuelgauge.RequestIgnoreBatteryOptimizations -d package:...`; `dumpsys deviceidle whitelist` позволяет откатить состояние.

## Планы категории

См. `docs/plans/android/index.md`. Открытые: 50 (обёртка — проверки этапов 1–2, сквозной показ на realme 8, QR камерой, GPS, запасной FCM), 67 (F-Droid — подача MR после тега с fastlane-метаданными), 83 (только вшитый — живой прогон). A28 (пер-входовой сервер уведомлений) — отложено владельцем 07.12, не задача.
EOF