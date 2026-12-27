# OPPO CPH1931: холодный запуск после перезагрузки и C222 (27–28.12.2026)

Устройство: OPPO CPH1931 (Android 10), серийный номер `aa8d50d0`.
Версии: Wynd Android **0.1.30** (versionCode 1030), Wynd Push **0.1.14**.

## §33 и «Пустой экран при открытии приложения» — после перезагрузки

1. Телефон перезагружен (`adb reboot`); после перезагрузки ADB сначала не видел устройство, затем оно вернулось.
2. Три холодных запуска подряд (`am force-stop mixeme.wynd` → запуск, кадр через 2,5 с): каждый раз открыта улица «Ни одного круга» с баннером «Выберите сервер уведомлений», пустого экрана нет — [cold-1.png](cold-1.png), [cold-2.png](cold-2.png), [cold-3.png](cold-3.png).
3. Пункт «Пустой экран при открытии приложения» и §33 «Пустой экран холодного запуска Android» закрыты.

## C222 — instrumentation-тесты контракта на OPPO (частично)

Команда: `./gradlew.bat :app:connectedStandardDebugAndroidTest` в `D:\Local\Git\wynd-push`.

1. Первый прогон: 16 тестов. 9 тестов `ServerListProviderContractTest` прошли; 5 тестов `ServerConfirmActivityTest` упали с `androidx.test.espresso.NoActivityResumedException` — экран был погашен/заблокирован.
2. После разблокировки (`locksettings set-disabled true`, пробуждение экрана) прогнан только `ServerConfirmActivityTest`: **6 из 7 прошли**.
3. Падает `alreadyActiveAddressOffersCloseOnly`: после `servers().activate(address)` экран показывает обычный текст подтверждения «Уведомления этого приложения будут приходить через этот сервер. У остальных приложений сервер не изменится.» вместо ожидаемого «Этот сервер уже используется.» (`server_confirm_already_active`). Отчёт: `D:\Local\Git\wynd-push\app\build\outputs\androidTest-results\connected\debug\flavors\standard\TEST-CPH1931 - 10-_app-standard.xml`.
4. Повторный одиночный прогон того же теста не установился: `Failure [DELETE_FAILED_INTERNAL_ERROR]`.
5. **C222 остаётся открытым:** нужен разбор — ошибка тестовой обстановки/порядка или реальное поведение `ServerConfirmActivity` на Android 10.

## Границы

Во время прогона OPPO заняла параллельная сессия (`mixeme.wynd.debug` в фокусе, активные скрипты `between-lag` в `dev/between-perf`), поэтому проверки §59/§39 и остальные UI-пункты этой партии остановлены; устройство дальше не трогалось.

## Состояние после

OPPO: Wynd 0.1.30, Push 0.1.14; после instrumentation установлен отладочный `mixeme.wynd.debug` (не удалялся — чужой прогон); вход `wynd.mixfed.ru` сохранён, кругов нет.
