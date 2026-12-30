# Живой повтор C264 на OPPO — 30.12.2026

Повтор офлайн-перехода кнопки «Скачать приложение» на странице `/app` после правки `ANDROID_RELEASES_PAGE` (коммит `bf8ab307` в `main`). Основной прогон §10 и первичная находка дефекта — в [протоколе `live-2026-12-30-oppo-s10`](../live-2026-12-30-oppo-s10/README.md).

**Итог: ПРОЙДЕНО.** Карточка **C264 закрыта** (удалена из `docs/plans/debt.plans.md` и строка удалена из `docs/registry/tasks.md`), шаг **«Баннер про приложение Android» в §10** закрыт (`- [x]` в `docs/testing/pending-device-checks.md`). По правилу проекта приёмка явными словами владельца требуется только для кадров, а прошедшие живые проверки агент закрывает сам.

## 1. Окружение и развёртывание проверяемого кода

- **Устройство:** OPPO CPH1931 (серийник `aa8d50d0`, Android 10), браузер **Vivaldi 8.3.4192.96**, экран 720×1600, `dpr = 2`.
- **Стенд:** `wynd2` (`https://wynd2.mixfed.ru`).
- **Почему образ `0.77.4 + только C264`, а не сборка текущего `main`:** БД стенда `wynd2` находится на миграции **7**, а текущий `main` уже содержит миграцию `0008_circle_delete_indexes.sql` — бинарь из `main` мигрировал бы общую БД стенда. Поэтому от тега `v0.77.4` (`34117868`) собран бинарь Linux amd64 с переносом ровно двух файлов правки из коммита `bf8ab307` (`web/src/lib/android/appRelease.ts` и `web/src/lib/android/appRelease.test.ts`). В сборке `ANDROID_RELEASES_PAGE = 'https://github.com/mixeme/wynd/releases'` без параметра `q`.
- **Развёртывание на стенде:** собран образ `wynd-local:0.77.4-c264` слоем `FROM ghcr.io/mixeme/wynd:0.77.4` + заменой бинаря; в `/opt/wynd/compose.yaml` заменена только строка `image:` сервиса `wynd`, выполнен `docker compose up -d wynd`. Caddy и Push **не перезапускались** (аптайм после прогона — 41 ч и 37 ч). Контейнер `wynd-wynd-1` перешёл в `healthy`.
- **Проверки сервера до теста:**
  - `GET /api/v1/instance` → `200`, `version: "0.77.4"`, `bootstrapped: true`;
  - `GET https://wynd2.mixfed.ru/_app/immutable/nodes/25.B3QSIjtT.js` → `200`, содержит `https://github.com/mixeme/wynd/releases`, не содержит `releases?q=android-v`;
  - версия схемы БД (`schema_migrations`) до и после — **7**, новые миграции не применялись.

## 2. Подготовка клиента: сброс старого service worker

Первая открытая страница `/app` без сброса кэша показала кнопку, но при офлайн-нажатии увела браузер на **старый** адрес `https://github.com/mixeme/wynd/releases?q=android-v`: в Vivaldi активен service worker с прекэшем `wynd-precache-v4`, отдававший старую версию оболочки (тот же класс эффекта, что в C206). Этот заход не засчитан ни как проход, ни как отказ нового кода — это состояние кэша браузера.

Чистая подготовка выполнена через CDP (`chrome_devtools_remote` через временный `adb forward tcp:19229`) в новой вкладке (ID `15`):

1. Вызваны `navigator.serviceWorker.getRegistrations()` → `unregister()` (`unreg: 1`) и удаление всех кэшей CacheStorage (`caches.delete('wynd-precache-v4')`), затем `Page.reload({ignoreCache: true})`.
2. Проверка готовности страницы перед офлайн-тапом (`prep_ok.json`):
   - `swController: false` — страница не под контролем старого воркера;
   - `hasBtn: true`, `hasWhatGives: true`;
   - прямоугольник кнопки в CSS px: `x = 16, y = 503.32, width = 328, height = 47.57`;
   - в ресурсах страницы загружен ровно новый чанк `https://wynd2.mixfed.ru/_app/immutable/nodes/25.B3QSIjtT.js`.
3. Временные вкладки промежуточных попыток (ID `13` и `14`) закрыты до теста.

## 3. Живой офлайн-тест и результат

1. **Офлайн:** выполнены `svc wifi disable` и `svc data disable`. Контроль: `wifi_on = 0`, `ping -c 1 -W 2 8.8.8.8` завершился с кодом **2** (`Network is unreachable`) — сети на телефоне нет.
2. **Нажатие:** снят свежий дамп `uiautomator` и выполнено физическое касание `input tap 360 1312` — точный центр узла `text="Скачать приложение"` на экране. Вёрстка и тексты экрана в этом прогоне не менялись и отдельно не принимались.
3. **Через 15 с без сети:** адрес вкладки по CDP `/json/list` стал ровно **`https://github.com/mixeme/wynd/releases`** — **без `?q=`**. Заголовок документа — `github.com` (штатная страница недоступности GitHub в браузере без сети). На кадре `c264-offline-after-tap.png` видны «Нет интернета», `ERR_INTERNET_DISCONNECTED` и усечённый адресной строкой `github.com/mixeme/wy…`; полный URL подтверждён через CDP.
4. **Возврат сети:** в блоке гарантированного восстановления выполнены `svc wifi enable` и `svc data enable`, `wifi_on` вернулся к **`1`**.
5. **Перезагрузка страницы после возврата сети** (`Page.reload({ignoreCache: true})`):
   - итоговый `location.href` — **`https://github.com/mixeme/wynd/releases`**;
   - заголовок — **`Releases · mixeme/wynd · GitHub`**;
   - `hasWyndAndroid: true` — в заголовках страницы присутствует **`Wynd Android 0.1.31`**;
   - `hasNoReleasesFound: false` — строки **`No releases found`** на странице **нет**.

Уточнение по списку заголовков DOM: в перечне заголовков GitHub встречается строка `No results found` — это скрытый шаблон выпадающего списка «Choose a tag to compare» самого GitHub, а не сообщение нашего дефекта `No releases found` (`There are no releases containing …`). На кадре `c264-github-releases-loaded.png` видна верхняя часть списка выпусков с карточкой `Wynd Настольный 0.5.33` и без сообщения о пустой выдаче; карточка `Wynd Android 0.1.31` подтверждена в DOM ниже первого экрана.

## 4. Кадры (просмотрены глазами)

Страница `/app` на `wynd2` перед офлайн-нажатием (после сброса SW, кнопка «Скачать приложение» и раздел «Что даёт»):

![Страница «Приложение для Android» на wynd2 перед офлайн-нажатием](c264-app-before-offline.png)

Результат физического нажатия без сети — переход на `github.com/mixeme/wy…` (по CDP точный адрес `https://github.com/mixeme/wynd/releases` без `?q=`) и штатный экран отсутствия интернета:

![Без сети кнопка перевела браузер на адрес GitHub releases без фильтра q](c264-offline-after-tap.png)

Страница выпусков GitHub после возврата сети — список релизов загружен, `No releases found` нет:

![Страница Releases на GitHub после возврата сети](c264-github-releases-loaded.png)

Контрольные суммы всех PNG папки — в `sha256.txt`.

## 5. Уборка после прогона (выполнена и проверена)

- **Стенд `wynd2`:** `compose.yaml` восстановлен из сохранённого оригинала (сверено `diff` — различий 0), `docker compose up -d wynd` вернул контейнер `wynd-wynd-1` на официальный `ghcr.io/mixeme/wynd:0.77.4` в состоянии `healthy`; Caddy и Push не перезапускались. Временный образ `wynd-local:0.77.4-c264` удалён (`docker rmi`), каталог `/tmp/c264-update` и временная копия БД `/tmp/wynd-c264-ro.db` удалены. `/api/v1/instance` с ПК снова отвечает `0.77.4`, `bootstrapped: true`. Учётки и круги в этом прогоне не создавались, данные БД стенда нашими действиями не менялись. Чужие файлы в `/opt/wynd` (`wynd-2541bb43`, `Dockerfile.2541bb43` и др.) не тронуты.
- **Телефон OPPO:** тестовая вкладка ID `15` закрыта — в `/json/list` остались ровно исходные 8 страниц с ID `0, 1, 2, 3, 4, 6, 7, 11`. Временный `adb forward tcp:19229` удалён (`adb forward --list` пуст). Файл `/sdcard/c264_ui.xml` удалён (проверено повторным `ls` — файл отсутствует). Состояние настроек: `wifi_on = 1`, `airplane_mode_on = 0`, `stay_on_while_plugged_in = 0`. Приложение Wynd (`mixeme.wynd`, 0.1.31 с одним входом на проде и включённым push) и `mixeme.wynd.push` в этом прогоне не трогались. Новых скачанных файлов нет.
- **ПК:** проверка `Win32_Process` по `localhost.run`, `pinggy`, `cloudflared`, `localtunnel` и `wynd-server` не нашла оставшихся процессов. Копия SSH-ключа по временному ASCII-пути удалена. Запись `hosts` не менялась.
- **Вшитый клиент APK 0.1.31:** в уже установленном на телефоне APK 0.1.31 внутренний бандл содержит прежнюю константу до выхода следующего выпуска Android — это штатное обновление веб-клиента в составе APK, на закрытие браузерного дефекта C264 не влияет.
