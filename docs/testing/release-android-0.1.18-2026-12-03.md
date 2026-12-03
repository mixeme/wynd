# Выпуск Wynd Android 0.1.18 (2026-12-03)

Черновик Android 0.1.18: фикс **C203** (`4dc60544`) — первое включение
уведомлений через Wynd Push больше не оставляет «Сервер уведомлений — Не
выбран». Сервер 0.65.0 выпущен тем же заходом
([протокол](release-0.65.0-2026-12-03.md)).

## Что вошло

- **C203** (`4dc60544`): `PushBridge.servers()` и `startServerConfirmation`
  читают провайдер **выбранного** доставщика (`UnifiedPush.getSavedDistributor`,
  release/debug), а не первого установленного; экран после включения
  перечитывает состояние доставщика; если у Wynd Push ещё нет активного
  сервера, приложение сразу открывает подтверждение адреса из `push_server`
  (`ACTIVATE_SERVER`) и после подтверждения повторяет регистрацию без
  30-секундной паузы (`serverResult` → `retryRequested`). Тесты:
  `PushRegistryTest` (+2), web `push.android.test.ts`, `select.test.ts` (+5).
- Вшитый клиент на верхушке `main` (0.65.0): подсказки установки Wynd Push.

Версия: `android/version.properties` 0.1.18 / 1018, раздел 0.1.18 в
`android/whatsnew.md`, раздел 0.1.18 в `docs/CHANGELOG.md`,
fastlane-changelog `changelogs/1018.txt`.

## Ворота

JDK 17 и SDK 36 из `D:\android-env`, `scripts\build-android.ps1`:

- `testStandardDebugUnitTest` + `lintStandardDebug` + `assembleStandardDebug`
  + `testFdroidDebugUnitTest` + `assembleStandardRelease` — BUILD SUCCESSFUL
  (6m36s).
- Локальный unsigned APK: 7 555 663 байт, sha256 `4db7b5b8…`,
  `aapt dump badging` — `versionCode 1018`, `versionName 0.1.18`.

## CI и черновик

- Тег `android-v0.1.18` на `e76dfe9e` (коммит версии); отправлен в Gitea,
  зеркало GitHub доставило тег.
- [Run 47039240608](https://github.com/mixeme/wynd/actions/runs/47039240608) —
  success: сборка, сумма, удостоверение и черновик.
- Черновик `android-v0.1.18`: `wynd-android-unsigned.apk` (7 555 418 байт,
  sha256 `8aab2f3179ead92598ba9102c83f708444e6122182628f6b8540d3bf1255f7c8`)
  + `.sha256`, `isDraft: true`. Сумма совпала с файлом; `versionCode 1018`,
  `versionName 0.1.18`.

## Остаток

- **Подпись и публикация — владелец.** После подписи — живой повтор C203 на
  подписанной 0.1.18 (первое включение с выбранным Wynd Push; строка не
  остаётся «Не выбран»), §45 п.3 (прогресс APK 0.1.17 → 0.1.18).
- **UI-остаток C203** (нейтральный текст, когда выбран чужой доставщик) не
  входит: нужен кадр и решение владельца, кадры
  `docs/frames/2026-12-02-push-sync-hint` ещё не приняты.
- Черновик `push-v0.1.3` опубликован 02.12 20:56 UTC; повтор §42 на 0.1.3
  (C204/C205) остаётся живой проверкой.

## Грабли

- Android-коммит сначала лёг на ветку параллельной сессии
  (`c203-sync-hint`), потому что она переключила общее дерево; перенесён на
  main cherry-pick'ом (`e76dfe9e`), чужая ветка возвращена на `6dc23248`.
- Сборка APK шла на дереве без незакоммиченной подсказки о сбое
  синхронизации: правка параллельной сессии временно убиралась и
  возвращалась байт-в-байт.
