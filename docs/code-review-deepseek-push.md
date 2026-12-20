# Ревью кода Wynd Push (Deepseek)

**Репозиторий:** `D:/Local/Git/wynd-push`, HEAD `ea97a8cf`. Категория: «Wynd Push». Форк ntfy-android `v1.25.2`. Только чтение исходников `app/src/main/java/io/heckel/ntfy`. Gradle не запускался.

## Находки

### P1. Экспортированный ресивер SEND_MESSAGE без защиты — подделка сообщений от любого приложения

**Место:** `app/src/main/java/io/heckel/ntfy/msg/BroadcastService.kt:62-108`, `app/src/main/AndroidManifest.xml:219-226`. Ресивер `BroadcastService$BroadcastReceiver` объявлен `android:exported="true"` на действие `io.heckel.ntfy.SEND_MESSAGE`. Обработчик берёт `base_url`, `topic`, `message` из extra и публикует через `ApiService.publish`, не проверяя calling package/uid и не ограничивая топики текущего пользователя.

**Сценарий.** Чужие приложение шлёт `SEND_MESSAGE` с чужой темой на сервер жертвы — сообщение попадает в личный топик, как от доставщика.

**Ожидание.** Ресивер не должен быть экспортированным, либо проверять пакет/подпись отправителя или ограничивать топики подписками пользователя.

**Проверка:** `adb shell am broadcast -a io.heckel.ntfy.SEND_MESSAGE -n io.heckel.ntfy/.msg.BroadcastService$BroadcastReceiver --es base_url https://ntfy.sh --es topic test --es message pwn`. Уверенность: высокая.

### P1. cleartext HTTP, пользовательские trust-anchors и отключённая hostname verification при pinning

**Место:** `app/src/main/AndroidManifest.xml:41` (`usesCleartextTraffic="true"`), `app/src/main/res/xml/network_security_config.xml` (`cleartextTrafficPermitted="true"`, `trust-anchors: user + system`), `app/src/main/java/io/heckel/ntfy/util/CertUtil.kt:65` (hostname verification отключается при закреплённом сертификате).

**Сценарий.** MITM в локальной сети может подменить соединение; пользовательский доверенный сертификат (добавленный через фишинговый экран) принимается для любого хоста при pinned-cert режиме без проверки имени хоста.

**Ожидание.** `cleartextTraffic=false`, только system trust anchors (или явный user-added с осторожностью), hostname verification всегда включён — и отпечаток, и subject/SAN хоста.

**Проверка:** просмотр конфига (сделано); попытка `http://` проходит без ошибок. Уверенность: высокая.

### P2. «Отмена» скачивания не останавливает цепочку BOTH (аттач + иконка)

**Место:** `app/src/main/java/io/heckel/ntfy/msg/NotificationDispatcher.kt:48-54`, `DownloadManager.kt:55-80`, `NotificationService.kt:252-253`. Автоскачивание с иконкой и аттачем enqueues цепочку `DOWNLOAD_BOTH_<id>`. Кнопка «Отмена» вызывает `cancelUniqueWork("DOWNLOAD_FILE_" + id)` — не отменяет цепочку `DOWNLOAD_BOTH_`; скачивание продолжается.

**Ожидание.** Отмена должна отменять все работы скачивания уведомления.

**Проверка:** автоскачать уведомление с аттачем и иконкой, нажать Отмена в невиде, убедиться, что файл всё равно загрузился. Уверенность: высокая.

### P2. Нет `onStopped` у ворклеров скачивания — частичные файлы остаются в кэше

**Место:** `app/src/main/java/io/heckel/ntfy/msg/DownloadAttachmentWorker.kt:80,94`, `DownloadIconWorker.kt:82`. Комментарии ждут уборку в `onStopped()`, но метод не переопределён. При отмене частично загруженный файл остаётся в `cacheDir/attachments` (или `cacheDir/icons`).

**Ожидание.** Переопределить `onStopped()` и удалять часть загруженного файла.

**Проверка:** отменить скачивание большого аттача, просмотреть `cacheDir/attachments`. Уверенность: высокая.

### P2. UNREGISTER может удалить подписку другого приложения при совпадении токена

**Место:** `app/src/main/java/io/heckel/ntfy/up/BroadcastReceiver.kt:238-253`. При `UNREGISTER` ищется подписка по `connectorToken` без проверки `upAppId == calling app`. При угадывании токена — подписка чужого приложения удаляется без уведомления владельца.

**Ожидание.** Проверять `upAppId == appId` перед удалением; иначе `INTERNAL_ERROR`. Уверенность: средняя.

### P2. Битый JSON привязок серверов — регистрация на сервер по умолчанию без ошибки

**Место:** `app/src/main/java/io/heckel/ntfy/up/BroadcastReceiver.kt:68-106`, `ServerBindings.kt:65-74` (`read` возвращает пустую карту при сбое парсинга). Привязка теряется молча, регистрация идёт на `defaultBaseUrl`.

**Ожидание.** При сбое чтения привязок отклонять регистрацию с `INTERNAL_ERROR`, а не использовать default. Уверенность: средняя.

### P2. message_delete/clear для старой sequenceId скрывает уже доставленные уведомления

**Место:** `app/src/main/java/io/heckel/ntfy/service/WsConnection.kt:79`, `JsonConnection.kt:46`, `Repository.kt:149-161`. При повторе удаления для старой последовательности уже доставленные уведомления помечаются удалёнными.

**Ожидание.** Не удалять уже доставленные/прочитанные уведомления при `message_delete`/`message_clear`. Уверенность: средняя.

### P3. Hard delete уведомления старше 4 месяцев не удаляет файл аттача — утечка кэша

**Место:** `app/src/main/java/io/heckel/ntfy/work/DeleteWorker.kt:128-130, 54-78`. Уведомление старше 4 месяцев жёстко удаляется из БД, файл аттача в кэше остаётся.

**Ожидание.** При hard delete удалять также файл аттача и иконку. Уверенность: средняя.

### P3. Повреждённые base64-сообщения показываются с суффиксом `(invalid base64)` вместо заглушки

**Место:** `app/src/main/java/io/heckel/ntfy/util/Util.kt:203-213`, `NotificationParser.kt:56-57`. Битые данные попадают в невиде.

**Ожидание.** Повреждённые сообщения заменять заглушкой. Уверенность: низкая.

### P3. Публикация на любой введённый URL без строгой валидации хоста (SSRF-подобный риск внутри приложения)

**Место:** `app/src/main/java/io/heckel/ntfy/util/Util.kt:111-129` (`validUrl` позволяет `http://` и локальные хосты), `ShareActivity.kt`. Пользователь/вредоносный интент может заставить приложение слать запрос на `169.254.169.254`.

**Ожидание.** Разрешать только публичные HTTPS хосты (как `ServerAddress.isPublicHost`). Уверенность: низкая.

### P3. Глобальный `AtomicLong detailViewSubscriptionId` без привязки к жизненному циклу активности

**Место:** `app/src/main/java/io/heckel/ntfy/db/Repository.kt:34`, `DetailActivity.kt:400,534,556`. Быстрое открытие Detail для двух подписок или поворот могут сбросить метку рано — невиде не придет «прочитан» для недавнего уведомления. Уверенность: низкая.

### P3. WhatsNewActivity не экранирует HTML в тексте выпусков — теоретический XSS в TextView

**Место:** `app/src/main/java/io/heckel/ntfy/ui/WhatsNewActivity.kt:36`, `ReleaseNotes.kt:28`. Риск минимальный (TextView не парсит HTML из `setText`). Уверенность: низкая.

## Что проверено и хорошо

- C229/C243 — `SubscriptionSwitcher.moveLocked` корректно пропускает подписки без `connectorToken`, создаёт новую тему, не трогает чужие приложения.
- C241* — `SignalText.display` скрывает нечитаемый шифротекст, тесты 11/11.
- 0.1.12/версии/отметки согласованы; баннер обновления скрыт после установки (`UpdateStore.shouldShow`).
- Дедупликация уведомлений по `id`, `sequenceId` дефолтится к `id`; `message_delete`/`broadcast`/`distribute` обрабатываются.
- TLS: системный trust store по умолчанию, pinned-cert строгий, mTLS через PKCS#12. Отклонение: hostname verification отключается при pinned cert (см. P1 #2).
- Миграции БД 1→18 présentes, включая `MIGRATION_17_18` (`sequenceId`).
- Фоновые задачи версионируются и пересоздаются при смене `VERSION`; `UpdateCheckWorker` раз в 12 ч.
- Экспортированные компоненты обоснованы; неэкспортированы receivers действий, FileProvider.
- `LICENSE` (Apache 2.0) и `NOTICE` копируются в `assets` при сборке, отображаются в настройках.

## Границы

- Инструментальные тесты на устройстве/эмуляторе не進行лись; сравнение с апстримом ntfy-android не проводилось.
- Ресурсы `res/` (разметка, строки, цвета) не читались за исключением манифеста/сетевого конфига; ProGuard/R8 не проверялись.
- Все находки подтверждены только чтением исходного кода.
