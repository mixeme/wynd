# Wynd Android 0.1.16 — 1 декабря 2026

Выпуск только Android: фикс C196/C197 (`674fa7f2`) — после обновления и
перезапуска вшитый интерфейс открывается сразу. В опубликованной 0.1.15
фикса нет: тег `android-v0.1.15` собран раньше правки (проверено
`git merge-base --is-ancestor`).

## Что вошло

- **C196/C197** — заглушка `/service-worker.js` во вшитом клиенте и сброс
  воркера и кэшей до первой загрузки (`loadDataWithBaseURL` +
  `location.replace`); запросы воркера обслуживаются из APK
  (`ServiceWorkerClientCompat`). Тест `EmbeddedAssetsTest.embeddedClientServesNoopWorker`.
- Вшитый клиент на верхушке `main`: разделитель панелей широкого окна
  (`f412ef66`) и сторож «Что нового» — на телефонах не видны, едут со
  следующим серверным выпуском в PWA и окнах.

Версия: `android/version.properties` 0.1.16 / 1016, раздел 0.1.16 в
`whatsnew.md` (из правки C196/C197), CHANGELOG, fastlane-changelog
`changelogs/1016.txt`.

## Ворота

- `go test ./internal/signing` — зелёный (47 с).
- `android/gradlew.bat --no-daemon` (JDK 17 и SDK 36 из `D:\android-env`):
  `testStandardDebugUnitTest` + `lintStandardDebug` +
  `assembleStandardDebug` — BUILD SUCCESSFUL in 2m 47s;
  `testFdroidDebugUnitTest` + `assembleStandardRelease` — BUILD SUCCESSFUL
  in 2m 3s. Локальный unsigned APK 7 554 468 байт, `aapt dump badging` —
  `versionCode 1016`, `versionName 0.1.16`. Правка `scripts\build-android.ps1`
  не принимает массив задач при `-File` (задачи звали напрямую gradlew).

## CI и черновик

- Тег `android-v0.1.16` на `88093742` (коммит версии); отправлен только в
  Gitea — зеркало GitHub доставило тег **дважды** (два push-события с
  разницей в секунду; у 0.1.15 был один прогон, двойная доставка — впервые,
  механизм доставки не разбирался). Каждый запуск workflow отработал
  самостоятельным прогоном:
- [Run 46642829718](https://github.com/mixeme/wynd/actions/runs/46642829718) —
  success: сборка и черновик. Парный run 46642830772 упал в шаге «Draft
  release» защитно: «Release already exists; refusing to replace
  owner-signed assets» — релиз уже создан первым прогоном, затереть
  подписанное он не имеет права; сборка в нём зелёная, падение — шум.
- Черновик `android-v0.1.16`:
  <https://github.com/mixeme/wynd/releases/tag/untagged-bff01c80e072eefd2c50>.
  В черновике `wynd-android-unsigned.apk` и `.sha256`, как принято.

## Живые проверки на телефоне до публикации (debug-сборка 0.1.15-debug)

На OPPO CPH1931 стоит отладочная сборка с фиксом (`mixeme.wynd.debug`
0.1.15-debug/1015; release-пакет `mixeme.wynd` — 0.1.14):

- C196-фикс подтверждён: лист «Сервер уведомлений» открывается реальным
  касанием (снимки в `tmp-c144/`, не коммитятся).
- Force-stop и перезапуск приложения открывают интерфейс без
  `net::ERR_FAILED` — восстановление работает.
- **Наблюдение, не закрыто:** два тапа (adb) по «Добавить без
  переключения» открыли экран доставщика в редакции ACTIVATE («Wynd просит
  использовать сервер» / «Использовать»); logcat дважды показал
  `ACTIVATE_SERVER`. Разборка wiring по коду корректна (кнопка →
  `ensureServer` → `ENSURE_SERVER`; строка → `activateServer`), поэтому
  пока не различимо: тап попал в строку или кнопка ведёт не туда.
  Реальный палец на выпущенной 0.1.16 — решает; доставка в ходе проверки
  не менялась (состояние ntfy.sh не тронуто).

## Публикация и живая проверка 02.12

Владелец подписал и опубликовал 02.12 в 07:44 UTC: `android-v0.1.16`,
Latest, `isDraft: false`. Подписанный `wynd-android.apk`, sha256
`fc475edd5e2a55b4e547f8551d2a471259318d72339349882831eefe78dae5a2`
(совпал с `wynd-android.apk.sha256`), подпись `CN=Wynd Android`.

Проверка на OPPO CPH1931 (release-пакет `mixeme.wynd`, установлен поверх
0.1.14): **C196 и C197 подтверждены** — лист «Сервер уведомлений»
открывается, второй запуск после обновления показывает интерфейс, а не
`net::ERR_FAILED`. **C202 в этом APK есть:** класса `InterceptPolicy` в
`classes*.dex` нет, фикс `0514badf` в тег не входит; первый запуск после
обновления и возврат из серверного источника дают
`ERR_HTTP_RESPONSE_CODE_FAILURE` на `data:`-документе. Нужен выпуск 0.1.17
с фиксом и повтор §33 на нём. Подробности и снимки —
[протокол проверки](release-android-0.1.16-live-2026-12-02/README.md).

§45 п. 3 (прогресс скачивания APK) в этот прогон не проверен: базовый
release-пакет 0.1.14 на телефоне стоял на `ERR_FAILED` (C197), экран
проверки обновления был недоступен. Следующий повод — 0.1.16 → 0.1.17.
