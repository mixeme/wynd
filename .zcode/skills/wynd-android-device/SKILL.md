---
name: wynd-android-device
description: Подготовка Android-устройства к живой проверке Wynd и работа через ADB — сборка и установка APK, экран, снимки, ввод, тёмная тема, push, типовые грабли. Используй, когда нужно собрать и поставить APK на телефон или планшет, снять кадр с устройства, пройти сценарий на устройстве или разобрать запись экрана.
---

# Android-устройство

## Сборка

Среда установлена: JDK 17 и SDK в `D:\android-env`. Сборка — `scripts\build-android.ps1`, скрипт сам задаёт переменные:

```powershell
.\scripts\build-android.ps1 -ServerUrl 'https://<домен>'
```

APK: `android/app/build/outputs/apk/standard/debug/app-standard-debug.apk` (пакет `mixeme.wynd.debug`). Выпускные — `standard/release/app-standard-release-unsigned.apk` и `fdroid/release/app-fdroid-release-unsigned.apk`.

## Подключение

```powershell
& 'D:\android-env\sdk\platform-tools\adb.exe' devices -l
```

Несколько устройств — `-s <сериал>` в каждой команде. `unauthorized` — разблокировать телефон и подтвердить USB-отладку.

## Перед прогоном

```
adb shell svc power stayon true
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
```

На realme и планшете тайм-аут экрана 10 минут — без `stayon` тест встанет на блокировке. OPPO засыпает через ~30 секунд без ввода.

## Установка

```
adb install -r <apk>
```

Play Защита перехватывает установку из приложения — ставить через `adb install -r`. `settings put global verifier_verify_adb_installs 0` — только на стенде и временно, вернуть после прогона. Версию и `versionCode` сверять с выпуском, SHA-256 — с GitHub Release.

Локальный сервер по USB: `adb reverse tcp:7696 tcp:7696`, затем `adb shell am start -n mixeme.wynd.debug/mixeme.wynd.MainActivity`. Release APK по HTTP не ходит — для локального стенда только debug.

## Снимки и ввод

```
adb exec-out screencap -p > shot.png
adb shell uiautomator dump /sdcard/ui.xml && adb pull /sdcard/ui.xml
adb shell input tap <x> <y>
```

Дамп устаревает — переснимать перед тапом. Одиночный кадр анимацию не ловит: `screenrecord` (на OPPO его нет) и покадровый разбор. `input text` не вводит кириллицу. Тёмная тема — `cmd uimode night yes|no`; светлая и тёмная — отдельные кадры.

## Push

Подписки читать в дистрибьюторе, не через `run-as`. Запуск доставщика:

```
adb shell am force-stop mixeme.wynd
adb shell monkey -p mixeme.wynd.push -c android.intent.category.LAUNCHER 1
```

`am start -n` для Push падает: класса `com.wynd.push.MainActivity` не существует.

## Грабли

- `could not load root hash`, зависание «Установка…» — `adb install -r` того же файла.
- Пути `/sdcard/…` в Git Bash — `MSYS_NO_PATHCONV=1`.
- Эмулятор (WebView 74) для живых прогонов Wynd не годится.

## Сделано, если

Версия на устройстве совпадает с выпуском, экран не гаснет, снимки и логи лежат в `docs/testing/<тема-дата>/`. Результат — в протокол и строку `docs/registry/tasks.md`.
