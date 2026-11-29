# Передача сессии 29.11: репозиторий и первая сборка доставщика Wynd Push

Сессия: владелец создал репозиторий доставщика, потребовал оформить
интерфейс в стиле Wynd и сказал «Приступай».

## Сделано

- **Репозиторий:** `wynd-push` — <https://gitea.mixdep.ru/mix/wynd-push>.
  В него импортирована история `ntfy-android` с закреплённого тега `v1.25.2`
  (коммит upstream `51730a0f`); Apache-2.0, NOTICE и история сохранены.
- **Коммиты форка** (отправлены в `main`):
  - `9d7a2b03` — «Wynd Push», applicationId `mixeme.wynd.push`, версия 0.1.0
    (versionCode 1), flavor `standard` без Firebase рядом с `play`, убран
    запечённый `ntfy.sh` (адрес вводится вручную или приходит от Wynd),
    README, NOTICE, CI-воркфлоу;
  - `b8c686c1` — тема Wynd: токены бумаги и чернил, Golos Text (TTF, OFL),
    светлая и тёмная темы, знак Wynd, красный значок непрочитанного;
  - `33a88ea9` — настоящие кадры темы.
- **Сборка:** `standardDebug` собран (`app-standard-debug.apk`, 14 МБ),
  установлен на OPPO CPH1931 (Android 10, 720 × 1600, ru-RU); unsigned
  `standardRelease` 0.1.0 собран (9,0 МБ, versionCode 1000), CI (`f90e15ba`) прогоняет тесты,
  lint, debug и unsigned release. Подпись, самообновление и Play — впереди.
  Внутренний namespace оставлен `io.heckel.ntfy`, чтобы не ломать слияния
  с upstream; activity запускается как
  `mixeme.wynd.push.debug/io.heckel.ntfy.ui.MainActivity`.
- **«Подпись» (коммит `4d15b363`):** продукт `push` в `internal/signing` —
  репозиторий `mixeme/wynd-push`, тег `push-v…`, файлы `wynd-push.apk` и
  `wynd-push-unsigned.apk`, пакет `mixeme.wynd.push`, `whatsnew.md`,
  `version.properties`, сертификат `android/wynd-push.cert.pem`, workflow
  `.github/workflows/android.yml`, alias `wynd-push`. Выпуски двух репозиториев
  читаются вместе; подпись идёт в репозиторий продукта. «Создать» на экране
  выпуска добавляет alias в существующий keystore. Тесты, svelte-check, сборка
  окна — чисто. Кадр строки — [reviews/wynd-push-signer-2026-11-29](../visual/reviews/wynd-push-signer-2026-11-29/README.md),
  ждёт «Принимаем»; данные выпуска в кадре — заглушка `gh`.
- **Кадры:** 7 настоящих снимков экрана — главный экран без подписок и со
  списком, подписка на тему, настройки; светлая и тёмная темы. Лежат в
  `wynd-push/docs/frames/2026-11-29-theme`, галерея —
  <http://127.0.0.1:8913/> (локальный сервер этой сессии). **Ждут «Принимаем»;
  вёрстка не утверждена.**
- **Документы:** в [плане 76](../plans/76-wynd-push.plan.md) обновлены шапка
  и шаг 5; эта передача.
- **Проверки:** `assembleStandardDebug` — успешно. `testStandardDebugUnitTest`
  — успешно, 17 тестов (адрес, известные серверы, переключение). `lintStandardDebug`
  — успешно (отчёт `app/build/reports/lint-results-standardDebug.html`).
- **Контракт без экранов (коммиты `b7e6268b`, `cf119a22`):**
  `ServerAddress` — https, публичный хост, без пути/запроса/учётных данных;
  `KnownServers` — известные адреса и активный, миграция из подписок, `ensure`
  при подписке; read-only `ServerListProvider`
  (`content://<applicationId>.servers/servers`, колонки `address`, `active`);
  `ServerSwitcher.activate` — смена активного сервера и перерегистрация всех
  UP-подписок (новый `up*`-топик, новый endpoint приложению, сброс
  `lastNotificationId`), сериализация с регистрацией через `UpSync.mutex`.
  Проверено на OPPO: запрос списка отдал `https://push.wynd2.mixfed.ru`,
  `content insert` отклонён, список не изменился. Осталось: экраны
  подтверждения и списка адресов (ждут кадров), instrumentation-тесты и живая
  смена сервера с чужим UP-приложением.

## Открыто и дальше

1. **Приёмка кадров темы** — ждёт владельца. После «Принимаем» считать тему
   утверждённой; до этого вёрстку не менять без нового кадра.
2. **Выпуск Wynd Push:** GitHub-зеркало `mixeme/wynd-push`, тег `push-v0.1.0`,
   черновик с `wynd-push-unsigned.apk`, `SHA256SUMS` и удостоверением сборки
   `.github/workflows/android.yml`; `version.properties` с `releaseReady=true`;
   сертификат `android/wynd-push.cert.pem` в теге; alias `wynd-push` в keystore.
   После этого «Подпись» подписывает и публикует; без этих файлов подпись
   невозможно проверить. Отдельная подпись уже поддержана (`4d15b363`).
3. **Самообновление `standard`:** проверка versionCode, подписи и хеша
   ассета, скачивание и установка через FileProvider. Начинать после ключа и
   первого выпуска: без них проверку не на чем прогнать. Кадры строки и экрана
   обновления — до UI.
4. **Шаг 6:** exported Activity подтверждения и экраны списка адресов; UI ещё
   не делался, ждёт кадров. Ядро уже в `b7e6268b` и `cf119a22`: проверка
   адреса, известные адреса, read-only provider, `activate` с перерегистрацией
   UP-подписок. Дальше — экраны, instrumentation-тесты и живая смена сервера
   с чужим UP-приложением.
5. **Шаг 7:** Android Wynd — передача `push_server` в доставщик и умный выбор;
   кадры изменённого экрана настроек.
6. **Шаг 8:** живая приёмка на OPPO/realme и выпуск Wynd Push 0.1.0.
7. **Серверный хвост §32** — только живые проверки: шаг установки из окна,
   установка без шага, добавление на существующий Wynd из окна (ядро уже
   прошло на wynd2), обновление/откат/удаление, настоящее уведомление Wynd
   через ntfy на телефоне. Код этапа 1 считается готовым
   (`c890cc80`, `b7dc61ce`, `955924d7`, `c3b151cf`, `e75c295e`; прогон —
   [протокол wynd2](../testing/wynd-push-wynd2-2026-11-29.md)).
   [Реестр §32](../testing/pending-device-checks.md#32-wynd-push-в-мастерской-план-76).

## Решения

- Принято 29.11: работы по доставщику ведутся в `wynd-push`; в основном
  репозитории — контракт и ссылки.
- Принято 29.11: интерфейс Wynd Push — в визуальном стиле Wynd как части
  экосистемы. Нативная тема форка (XML-views + Material, не Compose), токены
  из `web/src/lib/styles/tokens.css`, Golos Text, светлая и тёмная темы;
  бизнес-код upstream не переписывается, правки держатся в ресурсах.
- Закреплённый тег форка — `v1.25.2` (последний стабильный на 29.11).
- Акцент приложения — терракота; непрочитанное — красный (`#C0392B`);
  динамические цвета системы отключены, чтобы тема оставалась Wynd.
- Запечённого адреса нет: без default-сервера поле адреса показывается сразу,
  «Использовать другой сервер» включено, кнопка подписки требует валидный URL.
- Имя `wynd-push-android` не использовать; оно осталось только в исторических
  передачах (не переписывать).
- Прежние решения 26.11 без изменений: основа А (upstream ntfy + форк
  `ntfy-android`), общий UP-доставщик, список адресов с одним активным,
  установка сервера через Мастерскую, закрытый режим.

## Грабли

- **Gradle 9.2.1** не скачивается с `services.gradle.org` (таймаут). Дистрибутив
  взят с `mirrors.cloud.tencent.com/gradle/` и положен в
  `D:\android-env\gradle-user-home\wrapper\dists\gradle-9.2.1-bin\…`.
- **jitpack** отдаёт POM, но AAR PhotoView зависает. Локальный файловый
  репозиторий `D:\android-env\local-m2` + init-скрипт
  `D:\android-env\wynd-push-mirrors.init.gradle` (в репозиторий не входит).
  Сборка: `gradlew -I D:/android-env/wynd-push-mirrors.init.gradle …`.
- **AGP 9** не разрешает `Provider` в `sourceSets.main.res.srcDir`. Знак
  сгенерирован один раз и закоммичен как обычные ресурсы
  (`mipmap-*`, `drawable-nodpi`, `wynd_notification.xml`), без задачи сборки.
- **Git Bash** подменяет `/sdcard` на путь Windows; для `adb shell` и
  `uiautomator` использовать `MSYS_NO_PATHCONV=1`.
- **Устройства:** OPPO CPH1931 — серийник `aa8d50d0`, Android 10;
  планшет SM-T725 — `R52MC0DHDPP`, Android 11. Эмулятора нет.
- **Экран засыпает** во время сборки; перед съёмкой будить
  (`KEYCODE_WAKEUP`, `wm dismiss-keyguard`).
- **Баннеры** батареи и WebSocket закрываются не мгновенно; для чистых кадров
  в `MainPreferences.xml` выставлены `BatteryOptimizationsRemindTime` и
  `JsonStreamRemindTime` = `Long.MAX_VALUE` через `run-as`.
- **Тёмная тема** в приложении включается ключом `DarkMode` (int) в
  `MainPreferences.xml`; системный `cmd uimode night yes` на OPPO не сработал.
- **Публикация тестового сообщения:** `curl -d` даёт ошибку
  `attachments not allowed`; работает JSON-публикация
  `POST /` с `{"topic":…,"message":…}`. Кириллица в теле пришла искажённой —
  для кадров использовать ASCII или публиковать из UTF-8-клиента.
- **Сборка:** первый полный прогон ~9,5 мин, инкрементальный 1–3 мин.
- **Параллельные сессии** коммитят в `main` основного репозитория; коммитить
  только свои пути, дерево проверять перед коммитом.

## Состояние дерева

- Основной репозиторий: HEAD `ce72722c`; рабочее дерево чистое, кроме
  untracked `.zcode/`. В нём коммиты `4d15b363` (продукт push в «Подписи»),
  `4fd750ec` (кадр строки, план 76) и `ce72722c` (эта передача).
- `wynd-push`: чисто, HEAD `6c25254e`, `main` отправлен в Gitea; тег `v1.25.2`
  отправлен. В `main` также `9d7a2b03`, `b8c686c1`, `33a88ea9`, `b7e6268b`,
  `cf119a22`, `f90e15ba`, `6c25254e`.
- OPPO `aa8d50d0`: установлен `mixeme.wynd.push.debug` 0.1.0-debug (сборка до
  смены versionCode), тёмная тема, тестовая подписка
  `push.wynd2.mixfed.ru/upframetest8291`; на стенде wynd2 Push работает,
  срок хранения 12 ч.
- Локальные галереи: кадры темы — <http://127.0.0.1:8913/>; кадр строки
  «Подписи» — <http://127.0.0.1:8914/> (процессы этой сессии).
