# Передача сессии 02.12: Android 0.1.17 — настройка Push через Wynd Push

## Сделано

- **Диагноз по жалобе «Настройка Push через Wynd Push не работает»** (0.1.17,
  OPPO CPH1931, Android 10). На снимках: после выбора `Wynd Push` в листе
  UnifiedPush тумблер включён, но «Сервер уведомлений — Не выбран», тема в
  доставщике не создаётся, подписки на сервере нет. Живой разбор через adb:
  `PushBridge.servers()` опрашивал **первый установленный** пакет
  (`mixeme.wynd.push`, release), а не выбранный доставщик; `startServerConfirmation`
  открывал подтверждение тоже в первом пакете; адрес из `push_server` при
  отсутствии активного сервера сам не активировался; пауза 30 с задерживала
  повтор `register` после подтверждения.
- **Исправлено в main** (Android `PushBridge`, `PushRegistry`; web
  `$lib/android/push.ts`, `$lib/push/select.ts`, `settings/app/+page.svelte`):
  - ответ `servers` получил `selected`, провайдер читается только у
    выбранного доставщика (`UnifiedPush.getSavedDistributor`);
  - `startServerConfirmation` открывает подтверждение только у выбранного
    доставщика;
  - экран после включения перечитывает состояние доставщика и варианты
    адресов; при первом включении без активного сервера сам открывает
    `ACTIVATE_SERVER` для `push_server` (`pushServerToActivate`);
  - `serverResult` сбрасывает паузу `requestedAt` и повторяет регистрацию
    сразу.
- **Тесты:** `web/src/lib/push/select.test.ts` — 5 (выбран/не выбран,
  активный/нет, пустой адрес); `PushRegistryTest.serverConfirmationRetriesRegistrationImmediately`;
  полный Vitest — 171 файл / 851 тест, `svelte-check` 0/0, `check:ui` — чисто;
  Android JVM `testStandardDebugUnitTest` — BUILD SUCCESSFUL.
- **Живой прогон (OPPO CPH1931, debug-сборки из main):** установлен
  `mixeme.wynd.push.debug` (чистое состояние, активного сервера нет) и
  `mixeme.wynd.debug` с исправлением; вход на wynd2 (`wynd@dev.mixdep.ru`,
  код из почты по IMAP). Сценарий: выключить → включить уведомления → выбрать
  «Wynd Push (debug)» → автовыбор открыл подтверждение
  `https://push.wynd2.mixfed.ru` **в debug-доставщике** → «Использовать» →
  тема `upgFNEsXF3rYJU`, подписка на сервере (12:38 UTC). До этого без фикса
  автовыбор не срабатывал, а подтверждение открывалось в release-пакете.
- **Состояние рабочего телефона восстановлено:** release-доставщик возвращён
  на `push.wynd.mixfed.ru` (после случайного переключения на `push.wynd2`),
  release-приложение 0.1.17 включено и подписано заново (`up9PWiHFLfzV9S`,
  12:52 UTC), старая ntfy.sh-подписка от 28.11 сохранена. Тестовые
  `mixeme.wynd.debug` и `mixeme.wynd.push.debug` удалены; тестовая подписка
  `upgFNE…` удалена из БД стенда (DELETE при выключении не дошёл — запись
  убрана как артефакт прогона).

## Открыто и дальше

1. **Выпуск Android 0.1.18** с этим исправлением (версия в
   `android/version.properties`, fastlane-changelog, «Что нового», сборка,
   подпись владельцем) и повтор на **подписанной** сборке: первое включение
   Wynd Push без активного сервера → автоподтверждение → подписка на сервере.
   Реестр — §39.
2. **C203, пункт 1 (UI):** когда выбран чужой доставщик (ntfy), строка и
   подсказка всё ещё говорят про Wynd Push. Нужен нейтральный текст или
   скрытие строки; это новое оформление — кадр и решение владельца
   (`docs/plans/46-open-questions-and-debt.plan.md`, C203).
3. **Доставка через рабочий адрес** (реальная запись в круг) — нужен второй
   участник; админский тест push уже проходил 02.12
   (`docs/testing/step8-push-delivery-2026-12-02/README.md`).
4. **Проверить на релизной 0.1.17**, что после наших действий push доходит:
   подписка `up9PWi…` есть, но живая запись не проверялась.

## Решения

- Читать и подтверждать **выбранного** доставщика, а не первый установленный:
  иначе release-пакет перехватывает подтверждение debug-доставщика и
  переключает чужой сервер.
- Автовыбор адреса делать только когда выбран Wynd Push, `push_server`
  известен и активного сервера нет; при чужом доставщике — не вмешиваться.
- Тексты и видимость строки при чужом доставщике **не менять** без кадра и
  решения владельца (C203).
- Тестовые сборки ставить только как `mixeme.wynd.debug` /
  `mixeme.wynd.push.debug`; рабочий `mixeme.wynd.push` не переключать.

## Грабли

- `adb shell pm clear mixeme.wynd.debug` на OPPO запрещён
  (`CLEAR_APP_USER_DATA`); чистить данные отладочной сборки через
  `run-as ... rm -rf cache code_cache files shared_prefs app_webview databases`.
- При установленных release и debug доставщиках лист UnifiedPush показывает
  два «Wynd Push»; debug подписан «Wynd Push (debug)», но порядок меняется —
  проверять по `logcat`: `Found distributor with package name ...`.
- Экран OPPO засыпает во время adb-серии; тапы «не работают», пока не
  отправлен `KEYCODE_WAKEUP`. UIAutomator-координаты строк листа — по
  `bounds` кнопки, а не текста.
- Вход в отладочную сборку — только по коду из почты; ящик
  `wynd@dev.mixdep.ru` читается по IMAP (`myenv/wynd/credentials.txt`), код
  в письме «Код входа в Wynd».
- При выключении уведомлений в 0.1.17 DELETE подписки может не дойти
  (`Promise.allSettled` глотает); проверять БД стенда и убирать тестовую
  запись вручную.
- `scripts/build-android.ps1 -Tasks a,b` не принимает список через запятую —
  вызывать дважды.
- `git push origin main` в Gitea может ответить «Failed to authenticate user»
  с первой попытки; повтор проходит (02.12: `d099761f..4dc60544`). SSH к
  Gitea (порт 22) недоступен — только HTTPS.

## Состояние дерева

HEAD — `4dc60544`; main в Gitea и GitHub-зеркале. Наши правки закоммичены
(`4dc60544`), незакоммиченных изменений по нашим путям нет. Незакоммиченные
чужие артефакты — `tmp-*`, `poll-test.png`, `.zcode/` (не в коммит), `tmp-diag/`
удалён. Стенд wynd2 (`45.144.64.241`) — release 0.64.1, push-сервер
`push.wynd2.mixfed.ru`; телефон OPPO CPH1931 подключён по adb, release 0.1.17,
доставщик `mixeme.wynd.push` активен на `push.wynd.mixfed.ru`.
