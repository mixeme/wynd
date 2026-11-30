# Выпуск 0.60.0, Настольного 0.5.13 и Мастерской 0.5.2; Android 0.1.13 пропущена (2026-11-30)

Владелец: «Выпускай всё». Состав — **сервер 0.60.0 + Настольный 0.5.13 +
Мастерская 0.5.2**. Android 0.1.13 была собрана, но версия пропущена:
черновик не подписывался и удалён 30.11 (см. ниже). По слову владельца
отложены два изменения, ждущие приёмки кадров: зазор C181 в
«Подписи»/Мастерской и строка «Сервер уведомлений» шага 7 Wynd Push.
В выпуск они не входят.

## Что вошло

### Сервер 0.60.0

- Очистка пустых учёток повторяет «нет членства» в UPDATE и отзывает сессии
  одной транзакцией; просроченная загрузка удаляется вместе со строкой сессии
  (аудит 2026-11-29, № 1, № 4).
- Снимок базы публикуется одним `os.Rename`, каталог блокируется на время
  записи; второй прогон получает `ErrBackupBusy` (№ 2).
- Сброс курсора и снимков — одной транзакцией IndexedDB, уборка origin не
  задевает соседний порт (№ 5).
- `install.sh` берёт действующий адрес из `config.json`.
- Сборка web: SvelteKit 3, Vite 8, TypeScript 6, PWA `buildSW`, `npm audit` 0
  (C176).
- Во вшитом интерфейсе Android выбранный сервер снова нажимается (C192).

### Настольный 0.5.13

- Полный текст AGPL в `.deb`/AppImage.
- Вшитый клиент на SvelteKit 3.

### Android 0.1.13 (собрана, версия пропущена)

- C186 (камера/микрофон по касанию, геолокация без запоминания), C187
  (grants при выходе, имя файла не в журнале), очередь № 3, AGPL в APK,
  C192, новая сборка клиента.

### Мастерская 0.5.2

- C70: обслуживание установки за внешним прокси и проход безопасности.
- План 78: «Проверить сборку» в полосе обновления.
- C182–C185, C189, C191; путь бэкапа; деление архива; выбор выпуска по
  подписанному файлу платформы; AGPL в `.deb`/AppImage.

## Ветки и теги

- `release-0.60.0` от `main` (`0919b3b2`) с откатом C181 (`32875ee9`) и шага 7
  (`3f057a53`, `9b12b8f1`); версия `2f5bcb3a`; теги **`v0.60.0`**,
  **`desktop-v0.5.13`**, **`android-v0.1.13`**.
- `release-workshop-0.5.2` от `main` (`0919b3b2`) с откатом C181; версия
  `5b95d484`; тег **`workshop-v0.5.2`**.

## Ворота

- `scripts\test.bat` на `release-0.60.0` — **`[test] OK`**, **`[desktop] OK`**
  (`2f5bcb3a`): web check/check:ui/lint, Vitest **165 файлов / 812 тестов**,
  сборка web, `go vet`, **23 пакета Go ok**, сборки трёх окон с тегом
  `desktop,production`.
- Android standard на `release-0.60.0`: `testStandardDebugUnitTest` —
  **92 теста, 0 сбоев**; `lintStandardDebug` — без замечаний;
  `assembleStandardDebug` — APK 9 382 831 байт.
- Android fdroid на `release-0.60.0`: `testFdroidDebugUnitTest` —
  **85 тестов, 0 сбоев**; `lintFdroidDebug` — без замечаний;
  `assembleFdroidDebug` — APK 9 374 595 байт.
- Мастерская `release-workshop-0.5.2`: `svelte-check` — **0 ошибок,
  0 предупреждений**; frontend `npm test` — **35/35**; `npm run build`;
  `go vet`/`go test -tags desktop ./cmd/wynd-workshop ./internal/workshop` —
  ok.
- Первый прогон `scripts\test.bat` в чистом worktree падал на
  `src/test/licenses.test.ts`: генератор лицензий требовал `frontend/dist`
  окон. Исправление `eca855d5` проверено тестом без собранных `dist`.

## Образ и CI

- **Image** на `release-0.60.0` (ручной запуск, `publish`) — gates; образ
  `ghcr.io/mixeme/wynd:0.60.0` (+`latest`). Первый запуск упал на чистой
  машине: генератор `web/scripts/third-party-licenses.mjs` делал заглушку
  только для `web/dist`, а `go list -deps -tags desktop` окон требовал
  `cmd/wynd-desktop/frontend/dist`, `cmd/wynd-workshop/frontend/dist`,
  `cmd/wynd-signer/frontend/dist`. Исправлено `eca855d5` (заглушки всех
  четырёх `dist`, тест лицензий проверен без собранных каталогов).
- **Desktop client** на `desktop-v0.5.13` — success: exe, `.deb`, AppImage,
  черновик «Wynd Настольный 0.5.13».
- **Workshop** на `workshop-v0.5.2` — success (два запуска из-за тега и
  ветки; черновик один) — «Wynd Мастерская 0.5.2».
- **Android** на `android-v0.1.13` — черновик «Wynd Android 0.1.13» создан
  (второй из двух запусков упал на создании того же черновика — гонка, не
  дефект сборки); 30.11 черновик удалён, версия пропущена — в теге не было
  раздела «Что нового».

## Развёртывание (2026-11-30, UTC)

- **main (wynd.mixfed.ru)**: бэкап `data/backups/pre-0.60.0-20261130-055725`
  (`wynd.db`, `-wal`, `-shm`, `config.json`, `compose.yaml.pre-0.60.0`);
  образ 0.60.0, **healthy**, `schema version: 3`; публичный
  `https://wynd.mixfed.ru/api/v1/instance` — **0.60.0**.
- **wynd2**: бэкап `data/backups/pre-0.60.0-20261130-055848`; образ 0.60.0,
  **healthy**, схема 3; публичный `https://wynd2.mixfed.ru/api/v1/instance` —
  **0.60.0**; Caddy и сервер уведомлений не тронуты,
  `push.wynd2.mixfed.ru/v1/health` — 200.
- Миграций нет; схема 3; откат — образом 0.59.3.

## Подписи и публикация

### Wynd Настольный 0.5.13

`wynd-desktop.exe` 18 061 312 — sha256
`bd70c329cc5a58da027b2eb5003a64d29df94e1237510a44f3df1762b71f4206`;
`.deb` 5 507 568 — `73f993762f4c064696be6639a81fedae9803be776e297b2846ebbc3e23c97cce`;
AppImage 7 031 288 — `6f6aff5457f1832692262111d015d0c04c7d0c18d69e84fd0cf399399b3181f2`.
**Опубликован 30.11 в 06:23 UTC**, `.sig` лежат рядом с exe, `.deb` и AppImage.

### Wynd Мастерская 0.5.2

`wynd-workshop.exe` 18 662 912 — sha256
`a977f53de05aefda46bc2f3dc3c9f7bf0e12bf29fecf77b664b507f64a849f6d`;
`.deb` 6 338 096 — `25e43ce8c0ea70926477b57389e7c0b2ff70e7b8a1023038e6fd7ceae1a4f2ef`;
AppImage 7 862 776 — `a9e644eb86920d91b4dab84f224e1e82beb82d49f2f9fa894098a1e3b19138fe`.
**Опубликована 30.11 в 07:20 UTC**, `.sig` лежат рядом с exe, `.deb` и AppImage.

### Wynd Android 0.1.13

`wynd-android-unsigned.apk` 7 548 067 — sha256
`ed33c70bcae551e5bdd2a059813c6d08e8f49f675283611657e12f1723abd25a`.

**Версия пропущена, черновик удалён 30.11.** В теге `android-v0.1.13` нет
раздела `0.1.13` в `android/whatsnew.md`; проверка «Подписи»
останавливалась на шаге «Читаем описание выпуска» с отказом «В
android/whatsnew.md тега нет раздела 0.1.13», поэтому APK нельзя было ни
подписать, ни опубликовать штатным путём. Раздел и fastlane-описание
добавлены в `main` после тега (в самом теге их нет); тег `android-v0.1.13`
оставлен, черновик выпуска удалён. Публичный Android — **0.1.12**
(опубликован 29.11 в 16:49 UTC); следующий выпуск — **0.1.14**.

Суммы настольных и Мастерской сверяются с `SHA256SUMS` и удостоверением
сборки при подписи; «Что нового» — в `cmd/wynd-desktop/whatsnew.md`,
`cmd/wynd-workshop/whatsnew.md` и `android/whatsnew.md`.
