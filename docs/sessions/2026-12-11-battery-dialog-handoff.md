# Передача сессии 12.12: батарея — диалог «Разрешить»

## Сделано

- **Android, PushBridge.openBatterySettings** (`546255e5`): ссылка «Разрешить работу в фоне» открывает системный диалог `ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` (кнопка «Разрешить»), а не список настроек батареи. Запасной путь — `ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS`, если прошивка не умеет диалог или отклоняет запрос (`ActivityNotFoundException`/`SecurityException`/`RuntimeException`). Флаг `batterySettingsOpen` + `batteryResult()` в `onActivityResult` и `onResume` MainActivity; по возврату шлётся `wynd:android-push`, веб перечитывает `batteryUnrestricted`.
- **AndroidManifest.xml**: добавлено `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` с `tools:ignore="BatteryLife"` (политика Google Play отложена: при публикации в Play выберем редакцию без этого разрешения).
- **Web**: тип `androidBuiltinBatterySettings` расширен полем `requested: 'dialog' | 'list' | 'already' | 'none'`; текст ссылки «Открыть настройки батареи» → «Разрешить работу в фоне».
- **Тесты**: `BatteryRequestPolicyTest` (границы: диалог с API 23, URI пакета). Gradle unit-тесты и `assembleStandardDebug` зелёные, lint (standardDebug) зелёный. svelte-check: 0 ошибок.
- **Живая проверка (OPPO CPH1931, Android 10, debug APK)**: компонент `com.android.settings.fuelgauge.RequestIgnoreBatteryOptimizations` принимает Intent с `data=package:mixeme.wynd.debug` и показывает диалог «Разрешить приложению запуск в фоновом режиме?» с кнопками «РАЗРЕШИТЬ»/«ОТКЛОНИТЬ»; после «Разрешить» запись `user,mixeme.wynd.debug` появляется в `dumpsys deviceidle whitelist`; откат через `whitelist -mixeme.wynd.debug` выполнен, состояние устройства восстановлено.
- **Документы**: план 76 (пункт батареи обновлён), CHANGELOG (раздел [Unreleased]).

## Открыто и дальше

1. Полный прогон через экран приложения ( DangerNote → ссылка → диалог → возврат → блок исчезает) требует состояния без доставщика (встроенный канал). На устройстве владельца Wynd Push включён, поэтому блок не показывается; проверить при следующем прогоне с выключенным доставщиком или на чистой установке.
2. Приёмка формулировки «Разрешить работу в фоне» владельцем (текст утверждается в чате без картинок по правилу wording-first-then-frames).
3. Публикация в Google Play — отдельная редакция без `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` (решение при публикации).
4. Живые проверки плана 76 (Doze, перезагрузка, смена сети, тап по уведомлению) — в реестре §55/§58.

## Решения

- Принято: вариант 1 — системный диалог «Разрешить» (`ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`) + разрешение в манифесте; политика Google Play не блокер (сборки вне Play).
- Отклонено: оставлять список настроек батареи как основной путь (не предлагать повторно); запасной список сохранён только на случай отказа прошивки.
- Текст ссылки изменён «Открыть настройки батареи» → «Разрешить работу в фоне» (согласовано с ожиданием владельца).

## Грабли

- ColorOS: `am start -a ... -d package:` из shell открывает экран «Экран и яркость» (не диалог); рабочий путь — `am start -n com.android.settings/.fuelgauge.RequestIgnoreBatteryOptimizations -d package:...`. `pm resolve-activity` подтвердил компонент.
- `dumpsys deviceidle whitelist` не содержит `mixeme.wynd.debug` до явного согласия; `whitelist +<pkg>` / `-<pkg>` позволяют восстановить состояние после проверки.
- `git cherry-pick` конфликтовал по плану 76 (основная копия ушла вперёд); разрешён через `--ours` с повторным редактированием плана.
- Основная копия содержит чужие изменённые PNG в `docs/testing/interface-source-artifacts-2026-12-11/` — не тронуты.

## Состояние дерева

HEAD — `546255e5` (main). Worktree `dev/wynd-battery-dialog` и ветка `battery-dialog` удалены. Untracked/modified в основной копии: 4 PNG в `docs/testing/interface-source-artifacts-2026-12-11/` (чужие, не тронуты). Временные `ui.xml`/`screen.png` удалены.
