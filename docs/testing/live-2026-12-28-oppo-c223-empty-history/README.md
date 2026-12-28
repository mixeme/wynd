# §61 (C223) — системная «Назад» из экрана, открытого пушем в пустую историю WebView (OPPO, 28.12.2026)

Закрывает последний чекбокс §61 «Сценарий с пустой или укороченной историей WebView (исходный C223)». По решению владельца 28.12 проверено живьём на устройстве (вариант «проверить на устройстве», а не принять одни `up.test.ts`).

## Условия

- Устройство: OPPO CPH1931, Android 10 (SDK 29), ColorOS, 720×1600.
- Приложения: подписанные Wynd **0.1.30** (`versionCode=1030`) и Wynd Push **0.1.14** (`versionCode=1014`).
- Аккаунт: один вход `wynd.mixfed.ru` (`wynd@dev.mixdep.ru`), уведомления включены на `push.wynd.mixfed.ru`.
- Тестовые данные: круг `QA28C223Entry` и временный второй участник `ВторойC223` (`wynd+c223@dev.mixdep.ru`), созданные через штатный API. Участник сделал два `POST /posts` (HTTP 201), оба прислали настоящие системные push-уведомления.

## Механика получения пустой нативной истории WebView

Ранее сценарий не воспроизводился, потому что `am kill` / `kill -9` запрещены SELinux, `cmd uimode` пересоздаёт активность с полной историей, а `am force-stop` на OPPO сносит и задачу, и уведомления в шторке. Здесь использован штатный для пользователя путь без `force-stop`:

1. Обычный запуск Wynd (`monkey -p mixeme.wynd -c android.intent.category.LAUNCHER 1`), получение нового пуша от второго участника.
2. Клавиша HOME (`keyevent 3`), затем «Недавние» (`keyevent 187`) и свайп карточки Wynd вверх (`input swipe 360 950 360 150 300`). Проверка `dumpsys activity recents`: задачи `mixeme.wynd` нет, `pidof mixeme.wynd` пуст. Уведомление `QA28C223Entry` осталось в шторке (не закрылось, как при `force-stop`).
3. Открыта шторка и нажато реальное уведомление Wynd «QA28C223Entry — Новая запись в круге» (`tap 360 880`).

В результате создана **новая задача** `TaskRecord{… #16894 A=mixeme.wynd … sz=1}` с базовым интентом `act=mixeme.wynd.OPEN_PUSH dat=wynd-push:… cmp=mixeme.wynd/.MainActivity` и одной активностью `MainActivity`. По коду `MainActivity.showInterface` при `pushPath != null` выставляется `state = null` и создаётся новый WebView с первым документом — нативная история позади первого экрана пуста.

## Шаги и результат

### 1. Холодный вход по пушу сразу внутрь круга

Кадр: [01-shade-before-push-tap.png](01-shade-before-push-tap.png) — уведомление `QA28C223Entry` в шторке при отсутствии задачи Wynd в «Недавних».

После тапа по уведомлению:

- процесс Wynd новый (`pid=8925`), `mCurrentFocus=Window{… u0 mixeme.wynd/mixeme.wynd.MainActivity}`;
- задача новая, `sz=1`, базовый интент `mixeme.wynd.OPEN_PUSH`;
- кадр [02-cold-opened-directly-inside-circle-by-push.png](02-cold-opened-directly-inside-circle-by-push.png): открыт **сразу экран круга `QA28C223Entry` («Хронология»)** с двумя записями `ВторойC223` — без стартовой улицы и без промежуточных экранов в истории. То есть первый и единственный документ в WebView — внутренний экран `/circles/<cid>`, история позади пуста.

### 2. Системная «Назад» №1 — `input keyevent 4`

- Ожидание по `handleAndroidBack` (`up.ts`): внутренний экран перехватывает событие (`preventDefault`) и выполняет `navigateBack()`; при пустой живой цели позади — переход `goto(upTarget)` на улицу `/circles` с `replaceState: true`, а не выход из приложения.
- Факт: `mCurrentFocus=Window{… u0 mixeme.wynd/mixeme.wynd.MainActivity}`, процесс жив (`pid=8925`), задача `#16894` осталась открытой. Кадр [03-back-1-from-empty-history-result.png](03-back-1-from-empty-history-result.png) (и повторный кадр через паузу — совпадает): открыта **улица** (шапка Wynd, поиск, настройки, карточка `QA28C223Entry` и блок «Что нового?»). Приложение **не вышло** в лаунчер — исходный дефект C223 («Назад» с внутреннего экрана при пустой нативной истории закрывает приложение) не воспроизводится.

### 3. Системная «Назад» №2 уже с улицы — `input keyevent 4`

- Ожидание: на улице без прошлого экрана `androidBackClosesApp()` ставит `detail.exit = true`, оболочка вызывает штатный выход C158 (`leaveApp()` → `finish()` на SDK 29).
- Факт:
  - `mCurrentFocus=Window{… u0 com.oppo.launcher/com.oppo.launcher.Launcher}`;
  - `mResumedActivity` = `com.oppo.launcher/.Launcher`, в `dumpsys activity activities` активности `mixeme.wynd/.MainActivity` больше нет (процесс `8925` остался только как кэшированный фоновый процесс, без активности).
  - Кадр [04-back-2-on-street-closes-app.png](04-back-2-on-street-closes-app.png) — экран лаунчера OPPO.

## Вывод

Сценарий с пустой нативной историей WebView проверен живьём на выпущенном подписанном APK Wynd 0.1.30 (холодный старт по настоящему `PendingIntent` пуша сразу во внутренний экран круга в новой задаче): первое «Назад» перевело на улицу с сохранением приложения, второе «Назад» с улицы штатно закрыло приложение. Последний чекбокс §61 закрыт.

## Очистка после прогона

- Круг `QA28C223Entry` удалён штатным `DELETE /api/v1/circles/{cid}` с подтверждением имени (HTTP 200).
- Временный участник `wynd+c223@dev.mixdep.ru` вышел и удалил аккаунт штатным `POST /api/v1/auth/leave` (`{"erase_names": false}`, HTTP 200); в активных аккаунтах админки его нет.
- Браузерные (`device = "Браузер"`) API-сессии скрипта, созданные после начала прогона, отозваны (`DELETE /api/v1/sessions/{id}` + `POST /auth/logout`). Служебные `kind='admin'` сессии от `POST /admin/login` не отзываются через публичный маршрут и оставлены истекать по TTL (несколько часов).
- Временные файлы `D:\tmp\c223` и дамп `/sdcard/c223_ui.xml` удалены.
- На OPPO запущен Wynd обычным способом: улица пустая (0 кругов), один вход `wynd.mixfed.ru`, уведомления включены — состояние до прогона восстановлено.
