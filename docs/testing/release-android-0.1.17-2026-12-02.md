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

## Остаток

- **Подпись и публикация — владелец** («Wynd Подпись», продукт Android).
- После публикации — повтор **§33** на подписанном APK: первый запуск после
  обновления, смена «Встроенный → сервер → Встроенный», «смешанный клиент»
  старого воркера отдельно; затем **C202** закрывается (реестр §33, план 46).
- На переходе 0.1.16 → 0.1.17 — **§45 п.3** (прогресс скачивания APK): на
  выпущенной 0.1.16 он не проверялся, базовый 0.1.14 стоял на `ERR_FAILED`.

## Грабли

- Первый запуск после установки APK всегда идёт через сброс воркера; в
  0.1.16 он давал C202, в 0.1.17 проверен на debug-сборке из `0514badf` —
  страницы ошибки нет ([протокол](c202-embedded-return-2026-12-02/README.md)).
- `Selected interface loaded` — не доказательство загрузки: проверять снимок и
  `main frame embedded intercept=true`.
