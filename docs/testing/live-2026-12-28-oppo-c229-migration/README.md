# OPPO CPH1931: C229 — чистая миграция старых установок и распределение старых подписок на подписанных APK (28.12.2026, 15:30–17:40 MSK)

Прогон выполнен после закрытия остальной изоляции C229 в `docs/testing/live-2026-12-28-oppo-multiserver/README.md`. Цель — последний остаток карточки C229: проверить на **подписанных** APK чистую миграцию установки, сделанной до привязки instance к UUID коннектора, и распределение старых подписок по входам.

Все действия на телефоне выполнены реальными командами ADB (`input tap`, `input text`, `input keyevent`, `am start`, `dumpsys`, `screencap`) с сохранёнными снимками экрана. Серверные состояния сверялись штатным HTTP API и чтением SQL к копиям `wynd.db` (вместе с `-wal`/`-shm` во временном каталоге `/tmp` хоста, с последующим удалением копий). Пароли, коды входа и полные URL endpoint в протокол не включены (endpoint маскируются хвостом темы из 6 символов, токены коннектора — первыми 8 символами).

**Устройство:** OPPO CPH1931 (`aa8d50d0`), Android 10, ColorOS, 720 × 1600.
**Серверы данных:** прод `wynd.mixfed.ru` и стенд `wynd2.mixfed.ru` — оба `0.77.3`, `push_server` прода — `https://push.wynd.mixfed.ru`, `push_server` стенда — `https://push.wynd2.mixfed.ru` (разные).
**Подписанные APK (скачаны из GitHub Releases `mixeme/wynd` и `mixeme/wynd-push`, теги проверены):**

| Пакет | Версия (`versionCode`) | Файл релиза | SHA-256 сертификата подписи | Схема Room БД Push |
|---|---|---|---|---|
| Wynd до обновления | 0.1.29 (`1029`) | `wynd-android.apk` тег `android-v0.1.29` | `fb9ebd852b88…097d5f8b` | — |
| Wynd после обновления | 0.1.30 (`1030`) | `wynd-android.apk` тег `android-v0.1.30` | `fb9ebd852b88…097d5f8b` | — |
| Push до обновления | 0.1.13 (`1013`) | `wynd-push.apk` тег `push-v0.1.13` | `aa357ff28d9c…4a638daf` | `version = 18` |
| Push после обновления | 0.1.14 (`1014`) | `wynd-push.apk` тег `push-v0.1.14` | `aa357ff28d9c…4a638daf` | `version = 18` |

Сертификаты старых и новых версий внутри каждого пакета совпадают (проверено `apksigner verify --print-certs`), поэтому понижение/обновление на месте штатно разрешено Android.

**Тестовые учётные записи и круги:** для обоих входов на телефоне использован тестовый ящик `wynd@dev.mixdep.ru` — своя учётная запись на проде (`account_id` начинается `01a25b2b`) и отдельная учётная запись на стенде `wynd2` (`01a28d34`). Через штатные серверные приглашения и IMAP-коды созданы два временных вторых участника (`wynd+migp@dev.mixdep.ru` на проде с временным доступом 2 дня через `PUT /admin/pay/accounts/{id}`, и `wynd+migw@dev.mixdep.ru` на стенде) и два тестовых круга: `QA28MigProd` на проде и `QA28MigW2` на `wynd2` — вторые участники вступили в них штатными `claim` + `join`. Все временные круги, аккаунты и скриптовые сессии удалены после прогона (раздел 6).

## 1. Построение чистой «старой установки» до правки миграции

Почему выбрана пара **Wynd 0.1.29 + Push 0.1.13**: обе вышли до коммитов сопоставления `instance` с токеном коннектора (`38096f2d` в Wynd и `ac0579d5` в Push, 26.12). По коду тегов:
- Wynd 0.1.29 при `UnifiedPush.register` передаёт `message = "Wynd"` (без `:instance`), а `PushBridge.bindServer` вызывает `bind` провайдера с `EXTRA_INSTANCE = instance` (64-символьный SHA-256 хеш входа).
- Push 0.1.13 сохраняет `bindResult(token, address)` под ключом этого хеша, но `BroadcastReceiver` ищет привязку по `forToken(connectorToken)` — случайному UUID коннектора 3.3.5. Ключи не совпадают, поэтому новая подписка создаётся на сервере по умолчанию доставщика (`DefaultBaseURL`), а не на `push_server` своего входа.
- Версия Room-схемы у Push 0.1.13 и 0.1.14 одинакова (`18`), перенос данных доставщика проходит без пересоздания БД.

Шаги на OPPO:
1. В исходном Wynd 0.1.30 выключены уведомления на телефоне (переключатель в «выкл.», строка сервера скрыта — [02-push-disabled-before-downgrade.png](02-push-disabled-before-downgrade.png)).
2. Пакеты `mixeme.wynd.push` и `mixeme.wynd` полностью удалены (`adb uninstall` → `Success`; `pm clear` на этой ColorOS запрещён для shell правом `CLEAR_APP_USER_DATA`) и начисто установлены подписанные `push-0.1.13.apk` и `wynd-0.1.29.apk` (`adb install` → `Success` у обоих). При установке Wynd через системный диалог «Google Play Защита — Проверить безопасность приложения?» выбиралось «Не проверять». После установки `dumpsys package` подтвердил `versionCode=1029` (`0.1.29`) и `versionCode=1013` (`0.1.13`).
3. Свежий Push 0.1.13 открыт: «Сервер не выбран», «Пока ни одно приложение не получает уведомления через Wynd Push» — [push-0113-clean-server-not-chosen.png](push-0113-clean-server-not-chosen.png).
4. В свежем Wynd 0.1.29 выполнен штатный вход по email-коду (`wynd@dev.mixdep.ru` на `wynd.mixfed.ru`, код получен по IMAP из письма с UID больше зафиксированного до запроса) — экран входа с баннером «Уведомления выключены» на [wynd-0129-first-login.png](wynd-0129-first-login.png).
5. На экране «Настройки → Приложение → Уведомления на этом телефоне» включён переключатель: при первом включении появился системный лист UnifiedPush с доставщиками `Wynd Push` и `ntfy`; отмечен «Больше не спрашивать» и выбран **Wynd Push**. Признак «Сервер не выбран» в доставщике закрылся штатным потоком: `ServerConfirmActivity` по `ACTION_ACTIVATE_SERVER` применил `push.wynd.mixfed.ru` и сразу закрылся (доверенный вызывающий), `NtfyUpBroadcastRecv` создал подписку с `connectorToken` `f19d13bc…` и темой с хвостом `…QysFLr` на `baseUrl=https://push.wynd.mixfed.ru` — кадр [wynd-0129-push-enabled.png](wynd-0129-push-enabled.png).
6. Через «Серверы → Войти на другой сервер» добавлен второй сервер `wynd2.mixfed.ru`, выполнен вход `wynd@dev.mixdep.ru` на нём (код из свежего письма IMAP). На «Серверах» показаны две карточки: `wynd.mixfed.ru` и `wynd2.mixfed.ru` — [wynd-0129-two-servers.png](wynd-0129-two-servers.png).

### Фактическое состояние старой установки (зафиксировано до обновления)

- В Push 0.1.13: «Сервер по умолчанию — push.wynd.mixfed.ru», карточка «Wynd — push.wynd.mixfed.ru · **2 подписки**» — [push-0113-two-subs-one-server.png](push-0113-two-subs-one-server.png). Служебное уведомление доставщика: «Подписан на две темы».
- **Обе** подписки (и входа А на проде, и входа Б на `wynd2`) встали на один сервер `push.wynd.mixfed.ru`:
  - в `push_subscriptions` **прода**: строка аккаунта `01a25b2b` на `push.wynd.mixfed.ru`, тема хвост `…QysFLr`, `created_at = 2026-12-28T13:35:25Z`; (также там уже была старая мёртвая строка этого аккаунта от `2026-12-16`, существовавшая до нашего прогона);
  - в `push_subscriptions` **стенда `wynd2`**: строка аккаунта `01a28d34` на хосте **`push.wynd.mixfed.ru`** (не `push.wynd2.mixfed.ru`), тема хвост `…v7lWj2`, `created_at = 2026-12-28T13:47:25Z`.
- Соответствие хешей входов и подписок проверено расчётом `instance = SHA256(origin + "\n" + account_id)` (как `PushRegistry.instance`): для входа А `hash_A` начинается `44ee0507d4cb`, для входа Б `hash_B` — `a2edc9f68af0` — ровно эти префиксы стоят в тегах их системных уведомлений.
- Контрольная доставка на старой паре до обновления: реальные записи (`POST /api/v1/circles/{id}/posts`, HTTP 201) от обоих вторых участников доставлены системными уведомлениями «QA28MigProd» и «QA28MigW2» — [old-pair-baseline-delivery-shade.png](old-pair-baseline-delivery-shade.png).

Это и есть реальный сценарий «неправильно распределённых старых подписок»: вход Б принадлежит серверу с `push_server = push.wynd2.mixfed.ru`, но его подписка на старой версии оказалась на `push.wynd.mixfed.ru`, таблицы `BoundWyndInstances` в доставщике нет.

## 2. Чистое обновление на месте до подписанных 0.1.30 + Push 0.1.14 (миграция)

1. Выполнено обновление **на месте без удаления и без `-d`**: `adb install -r push-0.1.14.apk` → `Success`, затем `adb install -r wynd-0.1.30.apk` → `Success` (ни `adb uninstall`, ни очистка данных не выполнялись). `dumpsys package` после установки: Wynd `versionCode=1030` (`versionName=0.1.30`), Push `versionCode=1014` (`versionName=0.1.14`).
2. Данные входов и подписок при обновлении сохранены: после `am force-stop mixeme.wynd` и холодного запуска Wynd 0.1.30 улица показала оба круга обоих серверов (`QA28MigProd` и `QA28MigW2` с записями вторых участников), оба входа остались в «Серверах 2 сервера», переключатель уведомлений остался включённым.
3. Синхронизация уведомлений (при старте и на экране «Уведомления на этом телефоне») выполнила привязку нового формата. Журнал доставщика `NtfyUpBroadcastRecv` (16:55:20 MSK):
   - `REGISTER received for app mixeme.wynd (connectorToken=f19d13bc-…)` → `Subscription with connectorToken f19d13bc-… exists. Sending endpoint https://push.wynd.mixfed.ru/up9MVWom…` (маска хвоста `…QysFLr`);
   - `REGISTER received for app mixeme.wynd (connectorToken=12378d23-…)` → `Subscription with connectorToken 12378d23-… exists. Sending endpoint https://push.wynd.mixfed.ru/upedw4…` (маска хвоста `…v7lWj2`).
   - Строк `Adding subscription` (создания новых) и `moves to` (переезда) при миграции **не было**: обе существующие подписки переиспользованы по прежним connectorToken UUID и прежним темам, обе старые endpoint сохранены.
4. Строка «Сервер уведомлений» в Wynd — `push.wynd.mixfed.ru`, «включено · Wynd Push» — [wynd-0130-after-migration-notify.png](wynd-0130-after-migration-notify.png). На главном экране Push 0.1.14 — «Сервер по умолчанию — push.wynd.mixfed.ru», «Wynd — push.wynd.mixfed.ru · **2 подписки**» — [push-0114-after-migration-two-subs.png](push-0114-after-migration-two-subs.png).
5. В серверных таблицах `push_subscriptions` после миграции остались ровно те же строки с прежними `created_at` (`…QysFLr` от `13:35:25Z` на проде и `…v7lWj2` от `13:47:25Z` на `wynd2`), новых строк за сегодня не появилось — дублей подписок нет.

**Почему миграция именно такая — сверка с выпущенным кодом тега `push-v0.1.14`:**
- `ServerBindings.bindInstance` при первой записи привязки (`old == null`) возвращает `InstanceBindResult(changed = false, mapped = false)` (`changed` маскируется условием `old?.token != null`). Мост (`PushBridge`) вызывает `ensure` с `needsRegistration = true` и `changedServer = null`: мост повторно шлёт `REGISTER` с `message = "Wynd:" + instance`, но **не сбрасывает** сохранённую локальную подписку.
- При приходе `REGISTER` `attachInstance` при `old?.token == null && currentAddress != null` записывает `token = connectorToken` и выставляет `effective = currentAddress` — комментарий в коде дословно: `Preserve an existing endpoint on migration`. Поэтому старый endpoint подписки сохраняется (подписка не теряется и не переезжает скачком), а таблица сопоставления `hash входа → UUID коннектора` заполняется.

## 3. Распределение мигрированной старой подписки по серверу её входа

Цель шага — проверить, что после миграции `hash входа` находит нужную подписку по UUID коннектора и переводится **только** эта подписка, а подписка второго входа не трогается. Переводим подписку входа Б (`wynd2`, до миграции сидевшую на `push.wynd.mixfed.ru`) на его собственный `push_server` `https://push.wynd2.mixfed.ru`.

1. Вызван штатный экран подтверждения доставщика с явным `INSTANCE` = `hash_B` и реферером `mixeme.wynd` (недоверенный вызов из shell с `EXTRA_REFERRER_NAME = android-app://mixeme.wynd`, поэтому показан настоящий экран подтверждения):
   - текст экрана «Подключение сервера»: «Wynd просит использовать сервер — https://push.wynd2.mixfed.ru — Уведомления этого приложения будут приходить через этот сервер. У остальных приложений сервер не изменится.», кнопки «Отмена» и «Использовать» — [redistribute-login-b-confirm.png](redistribute-login-b-confirm.png).
   - По коду `ServerConfirmActivity` (тег `push-v0.1.14`): `caller = referrer.host = "mixeme.wynd"`, `switchKnownOrFallback` вызывает `connectorToken("mixeme.wynd", hash_B)` и получает **UUID коннектора Б** (`12378d23…`) из построенной на шаге 2 миграционной таблицы, после чего `selectSwitchPredicate` выбирает только подписку с этим `upConnectorToken` (а не все подписки `mixeme.wynd`).
2. Нажата «Использовать» (17:07:18 MSK). Факт по `NtfyUpDistributor` / `NtfySubscriberService`:
   - `Sending NEW_ENDPOINT to mixeme.wynd (token=12378d23-…)` с новым адресом на `https://push.wynd2.mixfed.ru` (новая тема, хвост `…WYo1sY`);
   - старый topic Б `upedw4M4…` (`…v7lWj2`) на `push.wynd.mixfed.ru` удалён из активного набора соединений; соединения доставщика перестроены ровно на два раздельных: `push.wynd.mixfed.ru` с одним topic A (`…QysFLr`) и `push.wynd2.mixfed.ru` с одним topic Б (`…WYo1sY`).
3. Главный экран Push: «Сервер по умолчанию — push.wynd2.mixfed.ru» (выбранный адрес становится умолчанием для новых подключений — штатное поведение этапа переключения), «Wynd — push.wynd.mixfed.ru, push.wynd2.mixfed.ru · **2 подписки**» — [push-0114-after-redistribute-b.png](push-0114-after-redistribute-b.png).
4. Строка «Сервер уведомлений» интерфейса прода в Wynd осталась `push.wynd.mixfed.ru` — подписка входа А не переехала вслед за Б. После открытия Wynd на переднем плане клиент опубликовал новый endpoint на сервер входа, а прежний снял:
   - в `push_subscriptions` **прода** осталась прежняя строка входа А на `push.wynd.mixfed.ru`, тема `…QysFLr`, `created_at = 13:35:25Z` (не изменилась);
   - в `push_subscriptions` **стенда `wynd2`** прежняя строка с endpoint на `push.wynd.mixfed.ru` (`…v7lWj2`, `13:47:25Z`) **удалена**, вместо неё одна новая строка входа Б на хосте **`push.wynd2.mixfed.ru`**, тема хвост `…WYo1sY`, `created_at = 2026-12-28T14:08:51Z`.

### Доставка после миграции и распределения и холодный перезапуск

1. Отправлены новые реальные записи от вторых участников в `QA28MigProd` (прод) и `QA28MigW2` (`wynd2`) — оба `POST /posts` вернули HTTP 201. Через ~15 с на OPPO присутствуют оба системных уведомления пакета `mixeme.wynd`:
   - «QA28MigProd — Новая запись в круге» с тегом, начинающимся с `hash_A` (`44ee0507d4cba0…`);
   - «QA28MigW2 — Новая запись в круге» с тегом, начинающимся с `hash_B` (`a2edc9f68af007…`).
   - Кадр шторки с двумя карточками (17:10) — [after-redistribute-delivery-shade.png](after-redistribute-delivery-shade.png).
2. В доставщике на экране «Wynd» → список уведомлений ([push-notif-list-two-push-servers.png](push-notif-list-two-push-servers.png)) две свежие записи `17:10` идут по **разным** push-серверам: одна с `push.wynd2.mixfed.ru` и одна с `push.wynd.mixfed.ru` — каждый вход теперь получает через свой push-сервер.
3. Повторный холодный перезапуск Wynd 0.1.30 (`am force-stop` + запуск, ожидание 15 с): строки `push_subscriptions` на обоих серверах не изменились (`…QysFLr` на `push.wynd.mixfed.ru` и `…WYo1sY` на `push.wynd2.mixfed.ru`, прежние `created_at`), в Push остаётся ровно «2 подписки», переездов обратно или новых подписок не произошло (`rememberAddress` сохранил выбранный адрес в `effective` привязки).

## 4. Почему карточка C229 закрывается целиком

- Изолированная смена сервера одного входа и сохранение второго входа на чистых двух входах/подписках уже были подтверждены на этих же подписанных 0.1.30 + Push 0.1.14 в `live-2026-12-28-oppo-multiserver/README.md` (и ранее на 26.12).
- Настоящий прогон закрывает последний пункт карточки «Осталось»: проверены на подписанных выпущенных APK реальная старая установка `0.1.29 / 0.1.13` с двумя подписками одного приложения на одном общем сервере `push.wynd.mixfed.ru`, обновление её на месте до `0.1.30 / 0.1.14` без потери данных и без создания дублей, сохранение старых endpoint на этапе миграции, последующее точечное распределение подписки одного входа на его `push_server` (снятие прежнего endpoint из `push_subscriptions` сервера и публикация нового) и доставка реальных записей с обоих серверов.

По правилу «закрытые пункты удаляются, история остаётся в git» карточка C229 удалена из `docs/plans/debt.plans.md`, строка C229 — из `docs/registry/tasks.md` (с пересчётом `### ждёт живого прогона`).

## 5. Границы и примечания

- Проверка сделана на паре «непосредственно предыдущие выпущенные версии» (0.1.29 + 0.1.13 → 0.1.30 + 0.1.14). Более старые подписки без `message = "Wynd"` в нашей миграции не различаются по формату сообщения, потому что сопоставление строится по `connectorToken` и `instance` из нового `REGISTER`, а не по старому тексту сообщения; отдельный повтор с версий старше 0.1.29 не запускался.
- Вход Б распределялся через `ServerConfirmActivity` с `EXTRA_REFERRER_NAME` (недоверенный путь с реальным экраном подтверждения и ручным нажатием «Использовать»), так как кнопка «Сменить сервер» в настройках встроенного интерфейса Wynd адресует сессию текущего `origin` интерфейса (прода). Доверенный путь через `applyTrusted` вызывает ту же функцию `switchKnownOrFallback`.

## 6. Очистка и исходное состояние OPPO

1. В Wynd на OPPO через UI «Серверы → wynd2.mixfed.ru → Выйти на этом устройстве» выполнен выход из второго входа: осталась одна карточка `wynd.mixfed.ru`. Выход снял подписку входа Б и на сервере: в таблице `push_subscriptions` БД `wynd2` не осталось **ни одной** строки (0 строк), а в Push стало «push.wynd.mixfed.ru · 1 подписка».
2. Умолчание доставщика возвращено в `push.wynd.mixfed.ru` через экран Push «Серверы → push.wynd.mixfed.ru → Сделать сервером по умолчанию». Итоговый главный экран Push: «Сервер по умолчанию — push.wynd.mixfed.ru», «Wynd — push.wynd.mixfed.ru · 1 подписка» — [final-baseline-push-restored.png](final-baseline-push-restored.png). На прода в `push_subscriptions` за сегодня остаётся одна активная строка этого устройства на `push.wynd.mixfed.ru` (тема `…QysFLr`); старая мёртвая строка от 16.12 оставлена как была до прогона.
3. На серверах штатными API удалены тестовые круги: `QA28MigProd` (`DELETE /api/v1/circles/{id}` с `{"name":"QA28MigProd"}` → HTTP 200) и `QA28MigW2` (HTTP 200). Оба временных участника удалены через `POST /api/v1/auth/leave` с `{"erase_names": false}` (HTTP 200 `{"status":"ok"}`); `GET /api/v1/admin/accounts` подтвердил отсутствие активных аккаунтов `wynd+mig*` на обоих серверах. Участнические скриптовые сессии (`kind = 'participant'`, `device = "Браузер"`) сняты: две удалены явно через `DELETE /api/v1/sessions/{id}` (HTTP 200), остальные недействительны (старые скриптовые токены на `GET /api/v1/sessions` отвечают HTTP 403). Проверка SQL по БД подтвердила: участнических `Браузер`-сессий, созданных после `2026-12-28T12:40Z`, не осталось. Остаются только 5 служебных админских сессий (`kind = 'admin'`, `device = 'Браузер'`) от наших вызовов `POST /api/v1/admin/login` при выдаче временного доступа и проверке списка аккаунтов — отдельного маршрута массового отзыва админских сессий в серверном API нет, они самоудалятся по своему сроку `expires_at` сегодня (`2026-12-28T21:48–22:23Z`). Сессии устройства `Wynd Android` и чужие старые сессии не тронуты.
4. На телефоне удалены временные XML-дампы `/sdcard/wynd_ui.xml`. На устройстве остались подписанные Wynd **0.1.30** и Push **0.1.14**; один вход `wynd.mixfed.ru` (`wynd@dev.mixdep.ru`), уведомления включены (`push.wynd.mixfed.ru`, 1 подписка в доставщике, умолчание `push.wynd.mixfed.ru`).
