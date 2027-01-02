# Общий выпуск 0.79.0 (2027-01-02)

Владелец: «Готовь выпуск по всем продуктам.» Состав — сервер **0.79.0** (схема 9, новых миграций нет), Настольный **0.5.36**, Мастерская **0.5.18**, Android **0.1.34** (`versionCode` 1034), Wynd Push **0.1.16** (`versionCode` 1016), локальная сборка Wynd Подпись **0.6.6** (номер не менялся — `cmd/wynd-signer` в цикле не правился).

Сборка Wynd велась не из основной копии, а в отдельном worktree `D:\Local\Git\wynd\dev\release-0790` (ветка `release-0790`, база `origin/main` `1c0a9199`), выпуск Push — в worktree `D:\Local\Git\wynd\dev\push-release-0116`. Подпись и публикация клиентских релизов — за владельцем. До публикации владельцем выпуск **открыт** по `docs/regulations/gitea-github.md` §7.5.

## Что вошло

- **Планы 88 и 92** (`3115b155`, `91e39088`, `164de094`, `0cf19aba`, `43918dad` и др., приняты владельцем «Принимаем.» 02.01): единое поле `/join` для адреса сервера или ссылки приглашения с пустого старта, единый разбор ссылок, стабильная высота кнопки кода без сдвига полей при появлении плашки, верхнее положение формы (вариант 1), плашка пустого сервера (оформление А, текст Б) на стартовых экранах, приглашении и в Настольном.
- **C123 / §34** (`94b50691`, решение владельца 31.12): сервер любой версии ниже версии интерфейса клиента показывает предупреждение «Сервер устарел — не все функции доступны» и **не запирает вход**.
- **C267 (вариант Б2) и шапка редактора (вариант Б, остаток C98)** (`84036588`, `7620ba76`, принято «Принимаем.» 02.01 15:22 МСК): пустая улица Настольного с узким рейлом 76 px и полным приветствием с «Как устроен Wynd» в правой панели; кнопки шапки редактора не наезжают на название.
- **Мастерская C266, C268, C269** (`bb8397e5`, `16f13a8a`, `0f2abc32`): проверка всех занятых томов до остановки Compose/изменений (отказ «Том занят» больше не удаляет соседний свободный том); сброс мёртвой SSH-сессии профиля и честный статус «Нет подключения» после обрыва транспорта; порог места под сборку 4 ГиБ сверх свопа и понятный отказ при ENOSPC внутри `docker build`.
- **Прочее в `main`:** фильтр меню настроек круга по правам участника в широком окне (`e37ca792`), сохранение прокрутки улицы при возврате «Назад» из круга (`9ba99d2d`, C261), проверка зависшей установки самообновления Android (`558a9cd9`, C265), подложка `body::before` против белой полосы после закрытия клавиатуры в Firefox (`06a39b61`, остаток C144 — код, живой прогон впереди).
- **Wynd Push 0.1.16:** исходники доставщика с `push-v0.1.15` не менялись (коммит версии только поднимает `versionName=0.1.16`, `versionCode=1016` и раздел `whatsnew.md`). Включён по поручению общего выпуска всех продуктов — прецедент 0.77.5. Серверный контейнер уведомлений на стендах — `binwiederhier/ntfy:v2.38.3`, его образ в этом выпуске не пересобирался и не переустанавливался (проверен health HTTP 200).
- **Подпись 0.6.6:** код не менялся, пересобрана локально `scripts\build-signer.bat` (ProductVersion `0.6.6`), тест `TestSignerBuildInfoVersion` прошёл в desktop-воротах.

Новых миграций и полей `config.json` нет; схема базы остаётся **9**. Откат сервера — предыдущим образом `0.78.0` без восстановления базы (бэкапы на всякий случай сняты и проверены).

## Ворота

- Локальные сборки в worktree: `scripts\build-desktop.bat` (ProductVersion 0.5.36, маркер 512 файлов, sha256 интерфейса `fb5474bf8e27…`), `scripts\build-workshop.bat` (ProductVersion 0.5.18, маркер 200 файлов, sha256 `bd8b5be6fc29…`), `scripts\build-signer.bat` (0.6.6) — все успешно. Подпись локальная легла в `D:\Local\Git\wynd\dist\wynd-signer-0.6.6-fresh.exe` (основной `dist\wynd-signer.exe` занят открытым окном владельца — не закрывали). Локальные `dist\wynd-desktop.exe` (0.5.36) и `dist\wynd-workshop.exe` (0.5.18) основной копии обновлены.
- Push локально: `gradlew.bat testStandardDebugUnitTest lintStandardDebug assembleStandardRelease` — **BUILD SUCCESSFUL**, unsigned APK `mixeme.wynd.push` `versionName='0.1.16'` `versionCode='1016'`.
- Полный `scripts\test.bat` на финальном дереве выпуска (коммит `a180f4a6`) — **код возврата 0, `[desktop] OK` и `[test] OK`**: svelte-check 0 ошибок/предупреждений, `check:ui` (12 approved, 0 pending, все сторожа OK), `check:desktop-embed` и `check:workshop-embed` OK, prettier + eslint OK, Vitest **207 файлов / 1188 тестов passed**, `vite build`, `go vet ./...`, `go test ./...`, `go build ./cmd/wynd`, desktop-ворота (frontend-тесты/check/build трёх окон, tagged `go vet`/`go test`, production-сборки трёх окон). Перед пушем `origin/main` новых коммитов не получил (`merge-base` = `origin/main` = `1c0a9199`).
- CI GitHub на коммите `a180f4a61c95dbe74a7490dc58372e005236e40e` — **все 8 прогонов success**:
  - **Server** (main) `53311771909` — success;
  - **Desktop checks** (main) `53311771917` — success;
  - **Android** (main) `53311771874` — success;
  - **Image** (main, push `paths:[VERSION]`) `53311771813` — success (jobs `gates` и `publish` success);
  - **Desktop client** (тег `desktop-v0.5.36`, ручной `workflow_dispatch` на синхронизированном теге, `github.ref` теговый — job `draft` отработал штатно) `53311840991` — success;
  - **Workshop** (тег `workshop-v0.5.18`, ручной `workflow_dispatch`) `53311846539` — success;
  - **Android** (тег `android-v0.1.34`, ручной `workflow_dispatch`) `53311852979` — success;
  - **Push Android** (репо `wynd-push`, тег `push-v0.1.16`, событие `push` от зеркала тегов) `53311791891` — success.

## Коммиты и теги

- Wynd: `a180f4a61c95dbe74a7490dc58372e005236e40e` — «Версия 0.79.0: общий выпуск сервера, Настольного, Мастерской, Android и Push». На нём теги `v0.79.0`, `desktop-v0.5.36`, `workshop-v0.5.18`, `android-v0.1.34` — отправлены в Gitea, зеркало перенесло на GitHub за ~1 минуту (`git ls-remote` GitHub подтвердил совпадение всех тегов и `main` на `a180f4a6`).
- Wynd Push: `79a5a6a9e7ab514c6f99848e3f21a579b4587298` — «Version 0.1.16: общий выпуск Wynd», в `main` репозитория `wynd-push` в Gitea; тег `push-v0.1.16` в Gitea и на GitHub.

## Образ и развёртывание

- Образ собран и опубликован автоматически job `publish` прогона `Image` `53311771813` (14:43:28–14:47:21 UTC). На серверах проверены `docker manifest inspect` метки `0.79.0`, `0.79.0-amd64`, `0.79.0-arm64`, `latest`: `0.79.0` и `latest` указывают на multiarch-индекс (`amd64` манифест `sha256:5c6899f305514544d889fd4fa9ccc4603cb4d84da594f0eca8b1b6644ebb3993`, `arm64` — в индексе). Digest при `docker pull` на обоих серверах один: `sha256:f2c5c8b0500a9ccf0f51c84d7c225844b73c1e03d7be8e609e2be1a12ada5521`.
- Порядок на каждом сервере (`/opt/wynd`): предснимок ID всех контейнеров, кроме `wynd-wynd-1` → `docker pull ghcr.io/mixeme/wynd:0.79.0` до остановки старого контейнера → `docker compose stop wynd` → холодная копия `wynd.db` (и `-wal`/`-shm` при наличии), `config.json` и `compose.yaml` в `data/backups/pre-0.79.0-*` (права каталога `700`) → проверка копии Python `sqlite3` (`PRAGMA quick_check = ok`, схема `schema_migrations` = 9) → замена единственной строки `image: ghcr.io/mixeme/wynd:0.78.0` на `:0.79.0` → `docker compose config -q` → `docker compose up -d --no-deps wynd`. Два параллельных SSH-сеанса, общее время шага ~47 с.
- **Прод (`wynd.mixfed.ru`):** бэкап `/opt/wynd/data/backups/pre-0.79.0-20270102-175056` (15 МБ, `quick_check=ok`, схема 9 до обновления). Контейнер `wynd-wynd-1` (`4dea6d21f042…`) на `ghcr.io/mixeme/wynd:0.79.0` — healthy, журнал `2027/01/02 14:50:57 schema version: 9`, в живой БД `quick_check=ok` и схема 9. ID контейнеров `carrel-carrel-1`, `selfpost-selfpost-1`, `selfpost-antispam-1`, `wynd-push-1` до и после совпали (`OTHER_CONTAINERS_UNCHANGED`). Внешне: `/api/v1/instance` HTTP 200 `"version":"0.79.0"`, `/service-worker.js` HTTP 200 (26 833 байта), `/sw.js` HTTP 200, `https://push.wynd.mixfed.ru/v1/health` HTTP 200 `{"healthy":true,"role":"active"}`.
- **`wynd2` (`wynd2.mixfed.ru`):** бэкап `/opt/wynd/data/backups/pre-0.79.0-20270102-145122` (888 КБ, `quick_check=ok`, схема 9 до обновления). Контейнер (`fbbfffafea94…`) на `0.79.0` — healthy, журнал `2027/01/02 14:51:30 schema version: 9`, живая БД `quick_check=ok`, схема 9. ID контейнеров `wynd-caddy-1` и `wynd-push-1` до и после совпали. Внешне: `/api/v1/instance` HTTP 200 `"version":"0.79.0"`, `/service-worker.js` HTTP 200 (26 833 байта), `https://push.wynd2.mixfed.ru/v1/health` HTTP 200 `{"healthy":true,"role":"active"}`.
- Бэкапы на серверах оставлены. Откат — образом `0.78.0` (схема не менялась); бэкап БД — на крайний случай.

## Черновики, ждущие подписи владельца

Все четыре релиза на GitHub в состоянии **Draft** (`isDraft=true`) на коммитах тегов. Все фиксированные ассеты скачаны и проверены: SHA-256 совпали с `.sha256` и `SHA256SUMS`, `gh attestation verify <файл> --repo <репо> --source-ref refs/tags/<тег>` дал **exit 0** для каждого из 8 подписываемых файлов (exe, `.deb`, AppImage у обоих окон и unsigned APK у Android и Push).

- **Настольный 0.5.36** — [черновик](https://github.com/mixeme/wynd/releases/tag/untagged-0022e0f9946f1234ba3b) (`desktop-v0.5.36`): `wynd-desktop.exe` + `.sha256`, `wynd-desktop_0.5.36_amd64.deb`, `Wynd-0.5.36-x86_64.AppImage`, `SHA256SUMS`. SHA-256: exe `fa6d9478aa702ef2263705db0bc64760681a1273871c30786b65842b1b0a293a`, deb `330484a88b4f80c184e66ec4e1f4e00608903139baa69b30478f458022d34987`, AppImage `11993c8a44e5541a834f90bce75793bf4d9c1cc51957f82b3e1ef377dd101e9a`. `ProductVersion` exe — `0.5.36`.
- **Мастерская 0.5.18** — [черновик](https://github.com/mixeme/wynd/releases/tag/untagged-de05fbf682ac30dd6cf8) (`workshop-v0.5.18`): `wynd-workshop.exe` + `.sha256`, `wynd-workshop_0.5.18_amd64.deb`, `Wynd-Workshop-0.5.18-x86_64.AppImage`, `SHA256SUMS`. SHA-256: exe `9f89c6961600d17a6161978118d490ded3ff5c11bd267aa8b0d8ed31f6fa29a2`, deb `3e7a52e57309bc61da760367cdac51de04990fee2ec26c12afbeaadae20aad09`, AppImage `694c31b8545d7b69fdbc1c1354c93abfb228fde51403d7124812480335d7fc92`. `ProductVersion` exe — `0.5.18`.
- **Android 0.1.34** — [черновик](https://github.com/mixeme/wynd/releases/tag/untagged-408414ac774cd72c1b92) (`android-v0.1.34`): `wynd-android-unsigned.apk` + `.sha256`. SHA-256 APK `2204f2c4dee789da247078fbf9189557e07d2778c1c1a5d89e56290e8da56750`. `aapt` подтвердил `package: name='mixeme.wynd' versionCode='1034' versionName='0.1.34'`.
- **Push 0.1.16** — [черновик](https://github.com/mixeme/wynd-push/releases/tag/untagged-61294e325379e4dd14c8) (`push-v0.1.16`): `wynd-push-unsigned.apk` + `.sha256`. SHA-256 APK `149fe528735a3d7042de25e85c86991b23316fb56f746eb4dbe49cb7e21d51cf`. `aapt` подтвердил `package: name='mixeme.wynd.push' versionCode='1016' versionName='0.1.16'`.
- В описаниях черновиков окон CI оставил штатную заглушку `- (что нового — дописать до публикации)` — «Wynd Подпись» подставит раздел `whatsnew.md` из тега при подписании (проверено на 0.77.5 и 0.78.0).
- «Wynd Подпись» 0.6.6 пересобрана: **`D:\Local\Git\wynd\dist\wynd-signer-0.6.6-fresh.exe`** (ProductVersion 0.6.6). Все четыре черновика подписываются и публикуются владельцем через неё, как в 0.77.5. У Android после подписи в выпуске должен остаться и исходный `wynd-android-unsigned.apk` рядом с подписанным `wynd-android.apk`, а описание должно получить `InstallNote`; у Push alias ключа `wynd-push` (не перезаписывать основной `wynd-android`).

## Решения

- Принято: все продукты выпускаются по поручению «по всем продуктам» — включая Wynd Push (как в 0.77.5 при той же формулировке), хотя в Push менялся только номер. Подпись 0.6.6 без изменения кода и номера — только локальная пересборка (публичного выпуска у Подписи нет).
- Принято: сервер `0.79.0` (минорная версия — новая запись `0.79` в «Что нового» веб-клиента и блок CHANGELOG; схема БД 9 без миграций). Клиентские номера патч-шагом по сложившейся нумерации (`0.5.36`, `0.5.18`, `0.1.34` / `1034`, Push `0.1.16` / `1016`).
- Принято: строки C266, C268, C269 остаются в разделе `### ждёт выпуска` реестра до подписанной публикации владельцем — по критериям их строк («ждёт подписанного выпуска») и прецедентам 0.77.5/0.78.0.

## Грабли

- В `main` оказались 5 файлов без prettier (`CircleSettingsNav.svelte`, `CircleSettingsNav.test.ts`, `StreetLayout.svelte`, `StreetLayout.test.ts`, `routes/circles/+layout.svelte`) — первая попытка `test.bat` упала на `lint`. Прогнано `prettier --write`, затем пересобраны оба окна (отпечаток вшитого интерфейса изменился), маркеры обоих окон записаны до итогового прогона.
- Тест `web/src/lib/instance/serverCard.test.ts` имел фикстуру с `version: '0.78.0'` и вызывал `loadServerCard('')` без явной версии клиента — после `release-bump` до `0.79.0` сервер честно распознавался устаревшим и тест падал (1 из 1188). Исправлен вызов в тесте с явным клиентом `'0.78.0'`; `.test.ts` не входит в отпечаток вшитого интерфейса.
- Живой скрипт `docs/testing/live-2026-12-31-backup-linux/tracekill_main.go` (из §41, `e24702d6`) использует `syscall.SYS_PTRACE` без build-тега `//go:build linux` — на Windows `go vet ./...` и `go test ./...` падали (CI на Ubuntu при этом был зелёным, поэтому в `main` прошло). Добавлен тег `//go:build linux` в коммите выпуска.
- `workshop` тег от зеркала на этот раз **сам** запустил CI Push (`push` событие по тегу `push-v0.1.16`), а клиентские теги — нет: ручные `workflow_dispatch` запускались только после проверки `gh run list` по каждому тегу, дублей не создано. Для `android.yaml` и Push `android.yml` повторный запуск на теге с уже созданным релизом специально падает (`Release already exists`) — повторно не запускать.
- `scripts\test.bat` перезаписывает mtime/переводы строк `rows.test.ts.snap` в рабочей копии без изменения содержимого диффа — перед коммитом откачено через `git checkout --`, чтобы не тащить лишний файл в релизный коммит.

## Что проверить после подписи и публикации

1. Владелец подписывает и публикует 4 черновика через «Wynd Подпись» 0.6.6 (`wynd-signer-0.6.6-fresh.exe`): Настольный 0.5.36, Мастерскую 0.5.18, Android 0.1.34 и Push 0.1.16. После его подтверждения проверить `isDraft=false`, побайтовое совпадение SHA-256 с проверенными суммами CI выше, Ed25519-подписи пакетов окон, `apksigner verify` и сертификаты APK с эталонами `myenv` (`wynd-android.cert.pem` для Android, сертификат Push для Push), наличие исходного unsigned APK и строки установки в описаниях. Только после этого перевести C266, C268, C269 из «ждёт выпуска» в «ждёт живого прогона» и закрыть критерии §7.5.
2. **C266, C268, C269 (Мастерская 0.5.18)** — живые повторы в подписанном окне по карточкам в `docs/plans/debt.plans.md`: полный Rollback на занятом томе без удаления соседнего свободного тома, обрыв сокета SSH с переходом профиля в «Нет подключения» и повторным подключением, сборка на малом диске (порог 4 ГиБ) и отказ `ENOSPC` с текстом «На сервере кончилось место». Также живой повтор отказов каталогов в подписанном окне (сейчас заблокирован `GetCursorPos 0x80070005`).
3. **C123 (§34), планы 88/92 (§7), C267** — старт Android на подписанном APK 0.1.34 по §34 (предупреждение «Сервер устарел — не все функции доступны» без запирания входа), живой прогон плашки пустого сервера на стартах Настольного и Android по §7 (9 открытых шагов), пустая улица с рейлом 76 px в окне Настольного 0.5.36 и шапка редактора.
4. **C144 (§16)** — живой прогон Firefox на планшете SM-T725 после выпуска клиента (белая полоса после закрытия клавиатуры), строка C144 и §16 остаются открытыми до свидетельства.
