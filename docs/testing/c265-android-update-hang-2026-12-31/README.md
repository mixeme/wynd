# C265. Зависание «Обновить до … / устанавливаем…» при потере ответа установщика — 31.12.2026

Статус: **код исправлен в ветке `android-update-hang`, идёт проверка (юнит-тесты, lint, живой прогон на OPPO).** В `main` не влито.

## 1. Сообщение владельца и снимок

- 31.12.2026 в 23:46 владелец прислал снимок от **23:29**: экран «Настройки» Android-приложения, строка **«Обновить до 0.1.33»** погашена, подпись **«устанавливаем…»**; подвал «Wynd 0.77.4 · приложение 0.1.31 · AGPL-3.0». Состояние держалось не менее ~17 минут. Разрешение 1080×2400, светлая тема.
- Телефон владельца к компьютеру по ADB не подключён (`adb devices -l` видит только OPPO CPH1931 `aa8d50d0`), беспроводного ADB-адреса в `myenv` нет — лог с того телефона не снимался, код на нем не менялся. Владельцу даны инструкция полного останова процесса Wynd и повтора установки с системным подтверждением.

## 2. Диагноз по коду (0.1.31 и 0.1.33 одинаковы)

- `web/src/lib/android/update.svelte.ts` показывает «устанавливаем…», пока в ответе нативного `status` стоит `installing: true` (`androidUpdateNote()` строка 118), а строка `SettingsNav.svelte` заблокирована для касаний (`onclick: undefined`, `opacity: 0.55`). `installing` приходит из синглтона `android/app/src/standard/java/mixeme/wynd/UpdateController.java`.
- В `UpdateController` флаг `installing = true` выставляется в `install()` и снимается только из `failure()` или `installationResult()` при `STATUS_SUCCESS` либо терминальном статусе. Окна по времени нет, при возврате в `resume()` фактическая установка пакета не проверяется.
- Нормальный путь после `session.commit` на Android — `STATUS_PENDING_USER_ACTION`: приложение обязано само запустить `Intent` из `EXTRA_INTENT` (системный диалог подтверждения). Если системное окно не открылось/ушло в фон, человек закрыл его кнопкой «назад», оболочка убила установщик или финальный broadcast потерян — `installing` навсегда остаётся `true` до смерти процесса (даже перезагрузка WebView не сбрасывает синглтон).
- Дополнительные хрупкие места: запуск `startActivity` для диалога шёл без `try/catch` (исключение в `onReceive` или `onResume`), а `installationResult` игнорирует колбэк с `wyndSessionId = -1`, пока `activeSessionId >= 0`.
- В `PushInstallController` (установка Wynd Push) тот же класс зависаний уже закрыт после §63: `resume()` запускает окно сверки `RECONCILE_MILLIS = 30_000` только после возврата из системного диалога, `status()` вызывает `reconcile()`, пакет ожидаемой версии приравнивается к успеху, по истечении окна без колбэка ставится `installing = false` и `error`, `activeSessionId` сохраняется для позднего `STATUS_SUCCESS`. В `UpdateController` этого переноса не было.

## 3. Состав правки (без смены текста и вёрстки интерфейса)

- `UpdatePolicy.java`: чистые функции `installedMatches(long installedCode, long expectedCode)` (`expectedCode > 0 && installedCode >= expectedCode`) и `reconcileExpired(long resumeAt, long now, long window)` (`resumeAt > 0` и неотрицательный интервал не меньше окна).
- `UpdateController.java`:
  - поле `resumeAt` и константа `RECONCILE_MILLIS = 30_000`;
  - `status()` вызывает `reconcile()` до формирования JSON;
  - `resume()` при возврате с установленным `installing` сразу вызывает `reconcile()` (если ожидаемый `versionCode` уже стоит на устройстве — `completeSuccess()`) и при продолжающейся установке ставит `resumeAt` (если он ещё не идёт). Не показанный интент `confirmation` сначала пытается открыться — пока диалог показывается, `resumeAt = 0` (таймаут при открытом диалоге не идёт);
  - `installationResult()` на `STATUS_PENDING_USER_ACTION` обнуляет `resumeAt` и оборачивает `startActivity` в `try/catch RuntimeException` с сохранением `confirmation`; ветка `STATUS_SUCCESS` вынесена в общий `completeSuccess()`, ветка отказа и `failure()` обнуляют `resumeAt` и сбрасывают `confirmation`;
  - по истечении 30 с после возврата из диалога без колбэка: `installing = false`, `resumeAt = 0`, `confirmation = null`, `state = "ready"` (проверенный APK и `release` остаются — повторный тап идёт в `install()` без перекачки), `error = "install"`. Веб уже показывает на `error === 'install'` прежний утверждённый текст **«Android не завершил установку обновления»**, а строка снова нажимается. `activeSessionId` при этом сохраняется, поэтому поздний `STATUS_SUCCESS` от системы всё равно переводит состояние в успех; новая попытка заменяет ID сессии и старые колбэки игнорирует.
- Новых текстов, цветов и компонентов интерфейса нет — кадры на приёмку вёрстки не требуются (`ui-frames.md` §1: видимых изменений вёрстки нет, используется прежний текст ошибки).
- Тесты: в `UpdatePolicyTest.java` добавлены случаи `installedMatches` и `reconcileExpired` (граница окна точная, `resumeAt = 0` никогда не истекает, отрицательный ход часов не схлопывает окно).

## 4. Проверки (результаты заполняются по мере прогона)

- Юнит-тесты и lint: запущены (`testStandardDebugUnitTest`, `lintStandardDebug`).
- Живой прогон на OPPO: планируется в изолированном debug-пакете с временным `applicationId` и `UPDATE_FIXTURE_ORIGIN` на локальный двойник GitHub Releases (тег `android-v0.1.34`, APK-кандидат подписан тем же debug-ключом).
