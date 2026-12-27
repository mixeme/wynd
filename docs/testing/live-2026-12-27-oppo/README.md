# Живая проверка на OPPO CPH1931, 27.12.2026

Устройство: OPPO CPH1931 (Android 10), серийный номер `aa8d50d0`.
Серверы: `wynd.mixfed.ru` и `wynd2.mixfed.ru`; активный экран — «Ни одного круга».
Версии: Wynd Android `0.1.29` → **`0.1.30`** (versionCode 1030), Wynd Push `0.1.13` → **`0.1.14`** (versionCode 1014).

## C245: боевой канал 0.1.29 → 0.1.30

1. На 0.1.29 в ленте — баннер «Вышла версия 0.1.30 / Обновить приложение»; «Настройки» → «Обновить до 0.1.30 / Android подтвердит установку».
2. Нажатие строки обновления; серия кадров (~0,7 с) поймала растущие проценты:
   - **«скачиваем 21 %…»** — [progress-21.png](progress-21.png);
   - **«скачиваем 66 %…»** — [progress-66.png](progress-66.png);
   - **«скачиваем 93 %…»** — [progress-93.png](progress-93.png) (кадр с системным переходом).
3. Открылся экран «Установка из неизвестного источника» для Wynd (`0.1.29`): тумблер «Разрешить приложения из этого источника» включён, «Назад» → системный диалог «Установить обновление для этого приложения?» → «УСТАНОВИТЬ».
4. После установки `dumpsys package mixeme.wynd`: `versionName=0.1.30`, `versionCode=1030`. Приложение открылось на «Ни одного круга».

## Холодные запуски 0.1.30

Три запуска подряд (`am force-stop` → запуск, кадр через 2,5 с):
- 1-й — заставка Wynd по центру ([cold-1-splash.png](cold-1-splash.png)), не пустой белый экран; затем улица;
- 2-й и 3-й — сразу «Ни одного круга» ([cold-2-street.png](cold-2-street.png), [cold-3-street.png](cold-3-street.png)).

## Push 0.1.14

Установлен `adb install -r` (SHA-256 `d1fb95a58b0b786544a860191b5fcfd0959ff16fe825a7774470e695cec3a69f`). При открытии — «Что нового в Wynd Push 0.1.14»; состояние после обновления ([push-014.png](push-014.png)):
- «Сервер по умолчанию — push.wynd.mixfed.ru»;
- «Wynd — push.wynd2.mixfed.ru, push.wynd.mixfed.ru · 4 подписки»;
- «mixeme.wynd.debug — push.wynd2.mixfed.ru · 1 подписка» — призрак прежнего отладочного пакета (пакет не установлен); остаётся кандидатом на чистку.

## Повтор C229/C126 на подписанных 0.1.30 + Push 0.1.14 (вторая волна, 15:16–15:45)

Состояние до: активный вход — `wynd.mixfed.ru`/`wynd2.mixfed.ru` (оба `wynd@dev.mixdep.ru`, по 0 кругов), «Уведомления на этом телефоне» — «включено · Wynd Push», `push.wynd2.mixfed.ru`; Push — «Сервер по умолчанию push.wynd.mixfed.ru», «Wynd — push.wynd2.mixfed.ru, push.wynd.mixfed.ru · 4 подписки», отладочный пакет `mixeme.wynd.debug` — `push.wynd2.mixfed.ru · 1 подписка` (установлен другой сессией в 11:33, не трогали).

- **C229, смена сервера одного входа.** «Сменить сервер» → лист: `push.wynd2.mixfed.ru — Используется сейчас`, `push.wynd.mixfed.ru — Переключить на него` ([c229-server-sheet.png](c229-server-sheet.png)). Нажато «Переключить на него»: строка «Сервер уведомлений» в Wynd сменилась на `push.wynd.mixfed.ru` ([c229-after-switch.png](c229-after-switch.png)); Push остался с **4 подписками Wynd на обоих серверах** (`push.wynd2.mixfed.ru, push.wynd.mixfed.ru`) — все подписки на один сервер не перевелись ([c229-push-after-switch.png](c229-push-after-switch.png)). Обратное переключение на `push.wynd2.mixfed.ru` вернуло строку ([c229-back-wynd2.png](c229-back-wynd2.png)). Граница: распределение 4 подписок по входам и чистая миграция на подписанных APK не проверены (4 подписки — остаток прежних прогонов).
- **C126, выход из входа wynd2.** «Серверы» → раскрыт `wynd2.mixfed.ru` → «Выйти на этом устройстве»: остался один вход `wynd.mixfed.ru` («Серверы 1 сервер») — [c126-servers-after-logout.png](c126-servers-after-logout.png). Wynd Push: **«Wynd — push.wynd.mixfed.ru, push.wynd2.mixfed.ru · 3 подписки»** (было 4), умолчание сменилось на `push.wynd2.mixfed.ru` — [c126-push-after-logout.png](c126-push-after-logout.png). «Уведомления на этом телефоне» оставшегося входа: «включено · Wynd Push», `push.wynd2.mixfed.ru` — [c126-notifications-after-logout.png](c126-notifications-after-logout.png). В БД `wynd2` (`push_subscriptions`) было 2 строки с UA `Android 10; CPH1931`: `push.wynd2` от 25.12 и `push.wynd.mixfed` от 22.12; после выхода осталась 1 строка — старая `push.wynd.mixfed` от 22.12, свежая `push.wynd2` удалена (2→1). Отладочный пакет `mixeme.wynd.debug` и его подписка (1) не трогались.

## Границы

- C228 (честное OFF без сервера у Wynd Push), C238, C22, C239/C246 и остальные пункты OPPO в этом прогоне не проверялись. C239/C246 визуально на OPPO не проверить: оба входа без кругов (0 кругов).
- Вход `wynd2.mixfed.ru` на OPPO вышел (остался `wynd.mixfed.ru`, 0 кругов); при необходимости восстанавливается входом по почте (SMTP wynd2 работает).
- `mixeme.wynd.debug` 0.1.30-debug установлен 11:33 параллельной сессией (`dev/wynd-next-five-27`) и не трогался; её файлы не изменялись.

## Состояние после прогона

OPPO: Wynd 0.1.30, Push 0.1.14; один вход `wynd.mixfed.ru` (0 кругов), уведомления включены, `push.wynd2.mixfed.ru`; Push: 3 подписки Wynd на обоих серверах + 1 подписка `mixeme.wynd.debug`; `wynd2` в БД — 1 строка подписки.