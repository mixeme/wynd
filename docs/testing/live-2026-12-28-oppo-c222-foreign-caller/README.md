# C222 и остаток §38 — тест ветки «уже активен», unit-тест PARTIAL и живой чужой UP-вызывающий (28.12.2026, вечер)

Закрывает карточку **C222** и чекбокс §38 **«Переключение с реальными UP-подписками»** (последний открытый шаг §38, включая остаток «повтор при `PARTIAL`»). Выполнялось по решению владельца 28.12 (вариант А). Релиз не выпускался: правки только в тестах форка `wynd-push`, влиты в `main` форка коммитом **`528c257c`** (на базе тега `72684d3a` = Push 0.1.14).

## 1. Что было до правки (проверено заново)

- **Живое состояние кода:** в `ServerConfirmActivity` (строка 101) `caller = callingPackage ?: referrerExtra?.host`, где `callingPackage` — системный `Activity.getCallingPackage()`. Ветка «Этот сервер уже используется» стоит за `else if (previous == address)` **после** `else if (caller != null)` (строка 117: «подписки вызывающего приложения могут стоять и на другом адресе»).
- **Причина падения `alreadyActiveAddressOffersCloseOnly`:** тест запускал экран через `ActivityScenario.launchActivityForResult(intent(...))` без `EXTRA_REFERRER` и в комментарии предполагал «без реферера вызывающий неизвестен». На реальном Android при таком запуске система заполняет `getCallingPackage()` (пакет вызывающего процесса), поэтому `caller != null` и код законно показывает текст ветки конкретного вызывающего (`server_confirm_activate_text_app`), а не `server_confirm_already_active`. Прод-код здесь верен — ошибочна была предпосылка теста.
- **Воспроизведение до правки на OPPO CPH1931 (Android 10):** прогон `connectedStandardDebugAndroidTest` для `ServerConfirmActivityTest` дал `Tests 7/7 completed, 1 failed` — ровно `alreadyActiveAddressOffersCloseOnly` с ошибкой сравнения текста (`server_confirm_already_active` не совпал), остальные 6/7 прошли.
- **Контроль ветки «нет вызывающего» в проде:** на подписанной Push 0.1.14 запуск через shell `am start -a mixeme.wynd.push.action.ACTIVATE_SERVER --es mixeme.wynd.push.extra.ADDRESS https://push.wynd.mixfed.ru` (без явного пакета, когда установлен только release Push) открыл экран с текстами «Этот сервер уже используется.» и «Закрыть». Значит ветка `caller == null` в коде рабочая, но попадать в неё тест должен реальным запуском без вызывающего.

## 2. Правки тестов в форке `wynd-push` (коммит `528c257c`, без правок прод-кода)

1. **`ServerConfirmActivityTest.alreadyActiveAddressOffersCloseOnly`:** вместо `ActivityScenario.launchActivityForResult` экран запускается через `InstrumentationRegistry.getInstrumentation().uiAutomation.executeShellCommand` командой `am start -n <targetPackage>/io.heckel.ntfy.servers.ServerConfirmActivity -a mixeme.wynd.push.action.ACTIVATE_SERVER --es mixeme.wynd.push.extra.ADDRESS https://push.example.net` (явный компонент обязателен: после установки debug-пакета на устройстве есть два пакета с одинаковым action). Старт из shell реально даёт `getCallingPackage() == null` и отсутствие реферера. Далее тест через Espresso проверяет заголовок, текст `server_confirm_already_active`, подпись кнопки `server_confirm_close`, нажимает «Закрыть» и ждёт через `ActivityLifecycleMonitorRegistry`, что `ServerConfirmActivity` больше не в `RESUMED`, и сверяет `servers().active()` неизменным.
2. **`ServerSwitcherTest.partialFailureThenRetryCompletesRemainingSubscriptions`** (новый unit-тест): две UP-подписки разных приложений (`token1`, `token2`) и одна ручная подписка на старом сервере; `failIds = mutableSetOf(2L)` ломает обновление второй строки.
   - Первая `activate` на новый адрес: `error == PARTIAL`, `active` остаётся старым, `updated=1`, `failed=1`, первая строка в БД переехала на новый адрес, вторая и ручная остались на старом, `onSubscriptionsChanged` не вызван (`changed=0`), `sendEndpoint` ушёл один раз (для успешно переведённой).
   - Сбой снят (`failing.clear()`), повтор `activate` на тот же новый адрес: `error == null`, `active` стал новым, `updated=1` (переведена только оставшаяся вторая строка, первая повторно не тронута), `failed=0`, `changed=1`, `sendEndpoint` вызван суммарно 2 раза ровно для `token1` и `token2`, ручная подписка неизменна, `lastNotificationId` сброшен.

## 3. Результаты тестов на OPPO и JVM

Сборка: `JAVA_HOME=D:\android-env\jdk\jdk-17.0.21.0.3`, `GRADLE_USER_HOME=D:\android-env\gradle-user-home`, `gradlew.bat -I D:/android-env/wynd-push-mirrors.init.gradle`, JDK 17, Gradle 9.2.1, офлайн-кэш + докачка недостающих метаданных по сети.

- **Unit-тесты** `testStandardDebugUnitTest` для `ServerSwitcherTest` и `SubscriptionSwitcherTest`: отчёты XML — `ServerSwitcherTest` `tests=6, failures=0, errors=0, skipped=0`; `SubscriptionSwitcherTest` `tests=9, failures=0, errors=0, skipped=0`.
- **Инструментальные тесты на OPPO CPH1931 (Android 10):** `connectedStandardDebugAndroidTest` (весь модуль androidTest, классы `ServerConfirmActivityTest` и `ServerListProviderContractTest`) — `BUILD SUCCESSFUL`. XML-отчёт (`TEST-CPH1931 - 10-_app-standard.xml`): `tests="16" failures="0" errors="0" skipped="0"`. Повтор с исправлением уже выполнялся и тоже дал 16/16 (0 skipped, 0 failed).
- После прогонов debug-пакеты `mixeme.wynd.push.debug` и `mixeme.wynd.push.debug.test` удалены с OPPO: в `pm list packages` остались только `mixeme.wynd.push` (подписанная 0.1.14, `versionName=0.1.14`) и `mixeme.wynd`.

## 4. Живой сценарий чужого UP-приложения против подписанной Push 0.1.14

Для проверки собрано временное приложение **Foreign Probe C222** (`applicationId=mixeme.foreignprobe`, minSdk 26, библиотека `org.unifiedpush.android:connector:3.3.5`, собственный сервис `ProbePushService extends PushService`), подписанное отдельным ключом (`DN=CN=Foreign Probe, OU=QA, O=Test`, SHA-256 сертификата `1fc6cd0f58e933b80c37781ca92562de30a0a38921e6f8f232bfbbffc0f51967` — не совпадает с сертификатом Wynd, пакет не входит в `TrustedCaller.WYND_PACKAGES`). Все вызовы `ACTIVATE_SERVER` делались штатным `startActivityForResult` из активности probe, поэтому система передаёт настоящий `getCallingPackage() = mixeme.foreignprobe`.

### 4.1 Регистрация своей UP-подписки

Probe штатно вызвал `UnifiedPush.saveDistributor(context, "mixeme.wynd.push")` и `UnifiedPush.register(context, "probeinst", ...)`. Push 0.1.14 создал подписку и вернул probe реальный endpoint `https://push.wynd.mixfed.ru/up7YSa6gd6ep9k?up=1`. В Push на главном экране «Приложения» теперь два приложения по одной подписке на `push.wynd.mixfed.ru` при сервере по умолчанию `push.wynd.mixfed.ru` — кадр [01-push-before-foreign-act.png](01-push-before-foreign-act.png). Провайдер `content://mixeme.wynd.push.servers/servers` читается probe без разрешений.

### 4.2 Подделанный реферер и «Отмена» — настройки не меняются

Probe отправил `ACTION_ACTIVATE` на `https://push.wynd2.mixfed.ru` с **подделанным** `Intent.EXTRA_REFERRER = android-app://mixeme.wynd.push` (попытка выдать себя за доверенный пакет).

- Экран `ServerConfirmActivity` открылся (`mCurrentFocus = mixeme.wynd.push/io.heckel.ntfy.servers.ServerConfirmActivity`) и **не закрылся сам** — доверие не выдано (при доверенном вызове сработал бы `applyTrusted` и мгновенное закрытие).
- Во время открытого экрана провайдер показывает без изменений: `https://push.wynd.mixfed.ru, active=1` и `https://push.wynd2.mixfed.ru, active=0`.
- На экране — вариант подтверждения для приложения вызывающего: адрес `https://push.wynd2.mixfed.ru` и текст «Уведомления этого приложения будут приходить через этот сервер. У остальных приложений сервер не изменится.», кнопки «Отмена» и «Использовать» — кадр [02-foreign-activate-prompt-spoofed-referrer.png](02-foreign-activate-prompt-spoofed-referrer.png). *(Заметка к копирайту: строка заголовка `server_confirm_activate_heading` в ресурсах буквально говорит «Wynd просит использовать сервер» — это общий текст ресурса, на решение доверия не влияет; на скриншоте видно, что на экране именно ветка `caller != null` для приложения.)*
- Нажата кнопка «Отмена»: экран закрыт, фокус вернулся в `mixeme.foreignprobe/.MainActivity`, в логе probe `CONFIRM_RESULT request=4242 resultCode=0 addr=null` (`RESULT_CANCELED`). Новых `NEW_ENDPOINT` нет, адрес подписки прежний, активный сервер провайдера прежний — кадр [03-after-cancel-nothing-changed.png](03-after-cancel-nothing-changed.png).

### 4.3 Подтверждение («Использовать») — переключается только подписка чужого приложения

Повторный `ACTION_ACTIVATE` на `https://push.wynd2.mixfed.ru` и нажатие «Использовать»:

- Возврат в probe с `CONFIRM_RESULT resultCode=-1` (`RESULT_OK`), `addr=https://push.wynd2.mixfed.ru`, и **новый** `NEW_ENDPOINT` для probe: `https://push.wynd2.mixfed.ru/upTKuimVy0qoSy?up=1` — кадр [04-probe-new-endpoint-after-confirm.png](04-probe-new-endpoint-after-confirm.png).
- Провайдер: сервером по умолчанию стал `push.wynd2.mixfed.ru` (`active=1`), `push.wynd.mixfed.ru` — `active=0` (соответствует коду `ServerConfirmActivity.activate` для `caller != null` и его документации: переводятся подписки вызывающего, адрес становится умолчанием для новых подключений).
- В Push («Приложения») — кадр [05-push-after-foreign-confirm-subscriptions.png](05-push-after-foreign-confirm-subscriptions.png):
  - **Foreign Probe C222:** `push.wynd2.mixfed.ru · 1 подписка` (подписка чужого приложения переключена на новый сервер, без дублей);
  - **Wynd:** `push.wynd.mixfed.ru · 1 подписка` (подписка Wynd **не изменилась** — по-прежнему на её прежнем сервере).

### 4.4 Очистка устройства после прогона

- В Push через UI («Приложения» → Foreign Probe C222 → «Удалить из Wynd Push» → «Удалить») подписка probe снята и её строка удалена (на главном экране Push в дереве больше нет `Foreign Probe`).
- Через «Сервер по умолчанию» → карточка `push.wynd.mixfed.ru` → «Сделать сервером по умолчанию» сервер по умолчанию возвращён на `push.wynd.mixfed.ru`. Провайдер: `push.wynd.mixfed.ru active=1`, `push.wynd2.mixfed.ru active=0` — кадр [06-restored-push-clean.png](06-restored-push-clean.png) (осталась ровно 1 подписка Wynd на `push.wynd.mixfed.ru`).
- `mixeme.foreignprobe` удалён с OPPO (`adb uninstall` → `Success`).
- На OPPO осталось как до прогона: Wynd 0.1.30 (1 вход `wynd.mixfed.ru`, 0 кругов, строка «Сервер уведомлений» `push.wynd.mixfed.ru`, «включено · Wynd Push»), подписанная Push 0.1.14 (умолчание `push.wynd.mixfed.ru`, 1 подписка Wynd).
- Временные исходники probe, ключ и worktree форка удалены после вливания коммита в `main` форка.

## 5. Вывод

- C222: прод-исправление контракта вызывающего работает и на OPPO; падающий тест был неверно настроен на `caller == null`, исправлен без изменения прод-кода, весь instrumentation-набор зелёный на реальном устройстве (16/16). Живой чужой UP-вызывающий (другой пакет и другая подпись, реальная UP-подписка) без нажатия/с «Отменой» ничего не меняет даже с подделанным реферером, а после «Использовать» переводит только свои подписки и получает новый endpoint, не затрагивая подписку Wynd. Карточка **C222 закрывается**.
- §38 «Переключение с реальными UP-подписками»: переключение с реальными UP-подписками, получение новых endpoint и сохранность чужих/ручных подписок подтверждены живьём (01.12 и повторно 28.12 с Foreign Probe), а остаток «повтор при `PARTIAL` доделывает остаток» подтверждён добавленным unit-тестом (по решению владельца). Пункт и §38 целиком закрываются.
