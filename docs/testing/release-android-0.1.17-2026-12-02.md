# Выпуск Wynd Android 0.1.17 (2026-12-02)

Выпуск только Android: фикс **C202** (`0514badf`) — возврат из серверного
интерфейса во встроенный больше не показывает страницу ошибки
`net::ERR_HTTP_RESPONSE_CODE_FAILURE`, первый запуск после обновления APK
тоже проходит. Сервер остаётся 0.64.1, Настольный — 0.5.16, Мастерская —
0.5.4.

В опубликованной 0.1.16 фикса нет (тег `88093742` собран раньше), поэтому
C202 в ней воспроизводится — [проверка выпущенной
0.1.16](release-android-0.1.16-live-2026-12-02/README.md).

## Что вошло

- **C202** (`0514badf`): `shouldInterceptRequest` вызывается и для
  `data:`-документов; защита от чужих главных фреймов отвечала на
  промежуточный `data:`-документ сброса service worker'а синтетическим HTTP
  403, WebView показывал `net::ERR_HTTP_RESPONSE_CODE_FAILURE`, сброс не
  выполнялся. Правило вынесено в `InterceptPolicy`: 403 только для сетевых
  схем, `data:`/`about:`/`file:`/`content:` отдаются WebView. Тест
  `InterceptPolicyTest` (9).
- Вшитый клиент на верхушке `main` (0.64.1): «Серверы» кэш-first,
  разделитель панелей, «Назад» из раздела настроек.

Версия: `android/version.properties` 0.1.17 / 1017, раздел 0.1.17 в
`android/whatsnew.md`, раздел 0.1.17 в `docs/CHANGELOG.md`,
fastlane-changelog `changelogs/1017.txt`.

## Ворота

JDK 17 и SDK 36 из `D:\android-env`, `scripts\build-android.ps1`:

- `testStandardDebugUnitTest` + `lintStandardDebug` + `assembleStandardDebug`
  — BUILD SUCCESSFUL.
- `testFdroidDebugUnitTest` + `assembleStandardRelease` — BUILD SUCCESSFUL;
  локальный unsigned APK 7 555 492 байт, `aapt dump badging` —
  `versionCode 1017`, `versionName 0.1.17`.

## CI и черновик

- Тег `android-v0.1.17` на `8c6d4602` (коммит версии); отправлен в Gitea,
  зеркало GitHub доставило тег.
- [Run 46846256253](https://github.com/mixeme/wynd/actions/runs/46846256253) —
  success: сборка и черновик.
- Черновик `android-v0.1.17`: `wynd-android-unsigned.apk` +
  `.sha256`, `isDraft: true`. Сумма
  `d45dde65f683d1763a542b11b83a0c64eec305c67ad09f07d339be125a2e0917`
  совпала с файлом; `versionCode 1017`, `versionName 0.1.17`; класс
  `InterceptPolicy` в `classes*.dex` есть.

## Публикация и живая проверка 02.12

Владелец подписал и опубликовал 02.12 в 09:42 UTC: `android-v0.1.17`,
`isDraft: false`. Подписанный `wynd-android.apk`, sha256
`7ec5117f434dc57a1d785e56f6567569a7f0bb877a9a759c103d0cfee6b811f2`
(совпал с `.sha256`), подпись `CN=Wynd Android`.

На OPPO CPH1931: обновление из приложения 0.1.16 → 0.1.17 (баннер, состояние
«скачиваем и проверяем…», системное разрешение, Play Защита, установка);
первый запуск после обновления открыл улицу вшитого клиента 0.64 без страницы
ошибки; смена «Встроенный → wynd2 → Встроенный» 2 из 2 прошла без ошибки, в
логе сброс до загрузки и `main frame embedded intercept=true`. **C202
закрыт**, §33 «в обе стороны» пройден. Снимки и лог —
[протокол](release-android-0.1.17-live-2026-12-02/README.md).

## Остаток

- **§33 «Старый воркер»**: «смешанный клиент» отдельно не исследовался;
  страницы после сброса отдаются из APK — пункт остаётся открытым.
- **§45 п.3**: растущие проценты скачивания APK в кадре не пойманы (видно
  состояние «скачиваем и проверяем…»); повторить на 0.1.17 → 0.1.18.

## Грабли

- Первый запуск после установки APK всегда идёт через сброс воркера; в
  0.1.16 он давал C202, в 0.1.17 проверен на debug-сборке из `0514badf` —
  страницы ошибки нет ([протокол](c202-embedded-return-2026-12-02/README.md)).
- `Selected interface loaded` — не доказательство загрузки: проверять снимок и
  `main frame embedded intercept=true`.
