# Работа с Gitea и GitHub

**Источник:** этот файл — единственный источник истины по Gitea/GitHub. Все разрозненные фрагменты из `docs/reference/ops-notes.md`, `docs/DEVELOPMENT.md`, handoff и протоколов выпусков удалены или приведены к ссылке здесь.

## 1. Репозитории и remote

- **Рабочий remote (канон):** `origin` → `https://gitea.mixdep.ru/mix/wynd`. Путь модуля Go — `gitea.mixdep.ru/mix/wynd`. Коммиты, теги, handoff — только в Gitea.
- **Публичное зеркало:** `github` → `https://github.com/mixeme/wynd`. Синхронизируется из Gitea само; явный `git push github …` обычно не нужен.
- **Доставщик:** отдельный репозиторий `wynd-push` (`https://gitea.mixdep.ru/mix/wynd-push`), своё зеркало на GitHub.
- **Реестр образов:** `ghcr.io/mixeme/wynd` (публичный пакет на GitHub).

## 2. Push в Gitea

```
git push origin <ветка>:main
```

- Первый push часто падает с `Failed to authenticate user`. Это не ошибка правок — повторить **ту же команду без изменений**; со второй попытки проходит.
- Пушить из своей рабочей копии (worktree) с явным refspec; из основной копии `D:\Local\Git\wynd` пушит только выпускная сессия. 22.12.2026 отправки из worktree проходили с первой попытки — прежнее правило «пушить из основной копии» устарело.
- Коммитить только свои пути: `git commit -- <paths>`. Чужие незакоммиченные правки не включать.
- Кириллица в коммите: `git commit -F <файл> -- <paths>` (в Git Bash `-m` с кириллицей ломается).
- Перед push в общие документы перечитать файл — параллельная сессия могла его изменить.

## 3. Зеркало GitHub

- Коммиты и теги из Gitea попадают в GitHub автоматически (плановая синхронизация, задержка до ~15 минут).
- **Теги из зеркала не запускают клиентские CI автоматически** (известная особенность зеркала: при выпуске тег появляется в GitHub, но workflow `.github/workflows/{desktop-client,workshop,android}.yaml` по нему не стартуют). Нужно запустить вручную: `gh workflow run <имя>.yaml --ref <тег>`. Это не ошибка CI — зеркало не триггерит tag-воркфлоу.
- Если зеркало застряло (`main` в GitHub старше, чем в Gitea): явный `git push github main` разблокирует.
- Сверка перед выпуском: `git ls-remote origin main` и `git ls-remote github main` — HEAD совпадает; теги — `git show-ref --tags` и `git ls-remote github --tags`.

## 4. CI и workflow

CI только в GitHub (`.github/workflows/`). `.gitea/workflows/` не используется — в Gitea нет Actions-раннера, `.gitea/workflows/ci.yaml` удалён.

| Где | Что запускает | 備考 |
|-----|-------------|------|
| `.github/workflows/server.yaml` | `push` в `main`, `pull_request`, `workflow_dispatch` | Вызывает `server-gates.yaml`. |
| `.github/workflows/server-gates.yaml` | `workflow_call` | Полные web/server-ворота (npm ci, svelte-check, ui-guard, lint, vitest, vite build, go vet/test/build). Вызывается `server.yaml` и `image.yaml`. |
| `.github/workflows/image.yaml` | `push` в `main` + `paths:[VERSION]`, `workflow_dispatch` (ввод `publish`) | Собирает и публикует `ghcr.io/mixeme/wynd:<версия>` под amd64/arm64, метки `<версия>`, `<версия>-amd64`, `<версия>-arm64`, `latest`. Публикация только после зелёного `gates`. |
| `.github/workflows/desktop.yaml` | push/PR/ `workflow_dispatch` по путям окон | Desktop checks на Windows и Linux (не release-сборка). |
| `.github/workflows/desktop-client.yaml` | тег `desktop-v*`, `workflow_dispatch` | Сборка выпуска Настольного: exe, `.deb`, AppImage, attestation, черновик GitHub release. |
| `.github/workflows/workshop.yaml` | тег `workshop-v*`, `workflow_dispatch` | Сборка выпуска Мастерской: exe, `.deb`, AppImage, attestation, черновик. |
| `.github/workflows/android.yaml` | `push` в `main`/`pull_request` по путям Android, тег `android-v*`, `workflow_dispatch` | Unsigned APK в artifacts. Тег → черновик `android-v*` с `wynd-android-unsigned.apk` + `.sha256` и attestation. |
| `wynd-push/.github/workflows/android.yml` | тег `push-v*`, `push`/`pull_request`/`workflow_dispatch` | Unsigned `wynd-push-unsigned.apk` + attestation, черновик `push-v*` в `mixeme/wynd-push`. |

### Ручной запуск workflow

- Прогон по тегу (клиентские CI не стартуют сами по тегу):
  ```
  gh workflow run <имя>.yaml --ref <тег>
  ```
  Например: `gh workflow run android.yaml --ref android-v0.1.29`.
- Образ вне графика VERSION:
  ```
  gh workflow run image.yaml --ref main -f publish=true
  ```
  `publish=true` — опубликовать в пакет; без галочки — только проверка сценария, метки пакета не трогаются.
- Перезапуск упавшего: `gh run rerun --failed`.

**Запущенный CI — не результат.** Каждый прогон довести до конца и проверить фактический исход:

- Сервер: job `publish` в `image.yaml` зелёный, метки `<версия>`, `<версия>-amd64`, `<версия>-arm64`, `latest` есть в `ghcr.io/mixeme/wynd` (`docker manifest inspect ghcr.io/mixeme/wynd:<версия>` или страница пакета).
- Клиенты: черновик релиза на тег существует и содержит все фиксированные ассеты (список в §5), `gh attestation verify` по каждому файлу exit 0. Черновик не публикован — подпись и публикация остаются владельцу, но черновик готов к подписи без доделок.
- Unsigned APK: ассеты `wynd-android-unsigned.apk` + `.sha256` в черновике или в artifacts прогона (artifact retention — 14 дней; черновик обязателен для подписи).
- Если прогон упал или черновик не создан — это открытый пункт выпуска, фиксировать в протоколе и передаче, не закрывать выпуск до готового результата.

## 5. Релизы (черновики и публикация)

- Черновик клиентского выпуска создаёт **только CI по тегу** с фиксированными именами ассетов:
  - Настольный: `wynd-desktop.exe`, `wynd-desktop.exe.sha256`, `.deb`, AppImage, `SHA256SUMS`.
  - Мастерская: `wynd-workshop.exe`, `wynd-workshop.exe.sha256`, `.deb`, AppImage, `SHA256SUMS`.
  - Android: `wynd-android-unsigned.apk` + `.sha256`.
  - Push: `wynd-push-unsigned.apk` + `.sha256`.
- Ручной `gh api` / `gh release create` для Draft **не использовать** — ломает «Подпись» (`no assets match`).
- Черновик сам не публикуется. Публикует владелец после подписи.
- Если черновик на тег остался от прошлого запуска, workflow удаляет старые черновики с тем же тегом перед созданием нового.
- Проверка перед подписью: `gh attestation verify <файл> --repo mixeme/wynd --source-ref refs/tags/<тег>`, контрольная сумма, вшитый ключ `signing-key.pub`, раздел «Что нового» в теге.

### Имена тегов

- Сервер: `vX.Y.Z`.
- Настольный: `desktop-vX.Y.Z`.
- Мастерская: `workshop-vX.Y.Z`.
- Android: `android-vX.Y.Z` (в `mixeme/wynd`, репозиторий основной).
- Push: `push-vX.Y.Z` (в `mixeme/wynd-push`, отдельное репозиторий).

Тег ставится на коммит с номером и «Что нового»; отправляется в Gitea вместе с `main` (для основной: `git push origin main android-vX.Y.Z`; для Push — в `wynd-push`).

## 6. Подпись и публикация владельцем

- Подпись делает владелец через окно «Wynd Подпись» (`scripts\build-signer.bat`, готовый файл `dist\wynd-signer.exe`) или `scripts\sign-workshop.bat`.
- `sign-workshop.bat workshop-vX.Y.Z` — скачивает черновик, сверяет суммы и удостоверение сборки по тегу, подписывает каждый файл, кладёт `<файл>.sig` в черновик. Черновик **не** публикует — публикует владелец.
- Android APK подписывается постоянным ключом владельца (`apksigner`, пароль не через аргументы). Рядом с подписанным `wynd-android.apk` в выпуске остаётся исходный `wynd-android-unsigned.apk` (по нему проверяется удостоверение сборки); в описание выпуска добавляется строка, какой файл ставить (`InstallNote`).
- Push: подпись alias `wynd-push` в выбранном keystore; основной alias `wynd-android` не перезаписывается. Оба alias в одном keystore.
- Публикация — последний этап владельца, после подписи и «Что нового». Живое обновление клиентов ставит только подписанный файл; отказ подписи отменяет установку.

## 7. Выпуск сервера (порядок)

1. Номер — `node scripts/release-bump.mjs X.Y.Z --news "…"`: шесть файлов номера (`VERSION`, `internal/version/version.go`, `web/package.json`, `web/package-lock.json`, `info.version` в двух openapi-спеках), блок CHANGELOG, запись «Что нового» в `web/src/lib/news/notes.ts`.
2. Ворота `scripts\test.bat` (web check/check:ui/lint/test/build, `check:desktop-embed`, `check:workshop-embed`, Go vet/test/build, desktop-ворота) — зелёные **до тега** на дереве выпуска.
3. Коммит «Версия X.Y.Z: …» и пуш: `git push origin main`.
4. Тег `vX.Y.Z` на коммит выпуска, пуш вместе с main.
5. Образ: авто по `paths:[VERSION]` или ручной `workflow_dispatch publish=true` на финальном коммите. Проверить job `publish` и метки `<версия>-amd64`, `<версия>-arm64`, `<версия>`, `latest`.
6. Деплой: бэкап БД (`wynd.db`, `-wal`, `-shm`, `config.json`) в `data/backups/`, `docker pull ghcr.io/mixeme/wynd:<версия>`, заменить `image:` в `compose.yaml`, `docker compose up -d`, сверить `GET /api/v1/instance` и `schema version` в логах. Оба стенда — параллельно двумя SSH-сеансами. Откат — только образом с восстановлением бэкапа (схема новее старого образа не открывается).
7. Протокол выпуска — `docs/testing/release-protocol-template.md`, запись в `docs/sessions/release/handoff.md`, обновить `docs/plans/release/index.md` и `docs/testing/pending-device-checks.md`.

### Выпуск окон (Настольный / Мастерская)

Окна делят `web/`: после `prettier --write` маркеры вшитого интерфейса обоих окон пересобрать вместе, в одном коммите с версиями.

1. «Что нового» (`cmd/wynd-desktop/whatsnew.md` или `cmd/wynd-workshop/whatsnew.md`) — строки «- …».
2. Номер в `version.go` и `build/windows/info.json` (один и тот же; тест сверки).
3. Тег `desktop-vX.Y.Z` / `workshop-vX.Y.Z` на коммит с номером; пуш в Gitea.
4. CI по тегу собирает и кладёт черновик с attestation.
5. Владелец проверяет `gh attestation verify`, подписывает (`sign-workshop.bat`), публикует.

### Выпуск Android (тег `android-v*`)

1. Номер — `versionName` в `android/app/version.properties` (или там, где указана версия APK); проверка, что тег совпадает: `push-v$version` = `push-v$version` (workflow сверяет сам).
2. Тег `android-vX.Y.Z` на коммит с номером; пуш в Gitea.
3. CI по тегу собирает unsigned APK, кладёт в черновик `android-vX.Y.Z`: `wynd-android-unsigned.apk` + `wynd-android-unsigned.apk.sha256` с attestation.
4. Владелец проверяет `gh attestation verify wynd-android-unsigned.apk --repo mixeme/wynd --source-ref refs/tags/android-vX.Y.Z`, подписывает APK постоянным ключом (`apksigner`, пароль не через аргументы).
5. Подписанный `wynd-android.apk` кладёт в выпуск рядом с исходным `wynd-android-unsigned.apk` (остаётся для проверки удостоверения сборки). В описание выпуска добавляет строку, какой файл ставить (`InstallNote`).
6. Публикует владелец. Живое обновление ставит только подписанный APK.

### Выпуск Wynd Push (тег `push-v*` в репо `wynd-push`)

1. Номер — `versionName` в `version.properties` (или где указана версия APK Push); тег `push-vX.Y.Z` должен совпадать с версией.
2. Тег `push-vX.Y.Z` на коммит с номером; пуш в `https://gitea.mixdep.ru/mix/wynd-push` (зеркало несёт на GitHub).
3. CI по тегу собирает unsigned APK, кладёт в черновик `push-vX.Y.Z` в `mixeme/wynd-push`: `wynd-push-unsigned.apk` + `wynd-push-unsigned.apk.sha256` с attestation.
4. Владелец проверяет `gh attestation verify wynd-push-unsigned.apk --repo mixeme/wynd-push --source-ref refs/tags/push-vX.Y.Z`, подписывает APK alias `wynd-push` в выбранном keystore (основной alias `wynd-android` не перезаписывать; оба alias в одном keystore).
5. Подписанный APK кладёт в выпуск. Описывает, какой файл ставить, по правилу Push (экран самообновления качает сам; на GitHub выбор файла объясняет README).
6. Публикует владелец.

## 7.5. Критерии завершённого выпуска

Выпуск считается завершённым только когда выполнено всё ниже. До этого момента выпуск открыт, не закрывать, не объявлять done.

0. **Все продукты с изменениями выпущены.** Если в цикле менялся хоть один продукт — сервер, Настольный, Мастерская, Android, Push или Подпись — каждый должен дойти до своего готового результата. Выпуск не завершается по готовности только сервера или только одного окна.
1. **Готовый образ сервера.** Job `publish` в `image.yaml` зелёный, в `ghcr.io/mixeme/wynd` есть метки `<версия>`, `<версия>-amd64`, `<версия>-arm64`, `<версия>`, `latest`.
2. **Черновики релизов для приложений.** Для каждого изменённого клиента на теге создан черновик GitHub release со всеми фиксированными ассетами:
   - Настольный: `wynd-desktop.exe` + `.sha256`, `.deb`, AppImage, `SHA256SUMS`.
   - Мастерская: `wynd-workshop.exe` + `.sha256`, `.deb`, AppImage, `SHA256SUMS`.
   - Android: `wynd-android-unsigned.apk` + `.sha256` (до подписи); подписанный `wynd-android.apk` + исходный unsigned (после подписи).
   - Push: `wynd-push-unsigned.apk` + `.sha256`.
   `gh attestation verify` по каждому файлу — exit 0. Черновик готов к подписи владельцу.
3. **Деплой на основной сервер.** Бэкап БД снят, `docker pull ghcr.io/mixeme/wynd:<версия>`, `image:` в `compose.yaml` заменён, `docker compose up -d`, `GET /api/v1/instance` отдаёт `<версия>`, в логах `schema version` совпадает. Оба стенда — параллельно двумя SSH-сеансами.

Если хотя бы один пункт не выполнен — выпуск не завершён. Незавершённый пункт фиксировать в протоколе выпуска и передаче, не закрывать.

## 8. Шпаргалка команд

```
# Пуш ветки в Gitea (повторить при auth-отказе)
git push origin <ветка>:main

# Тег выпуска
git tag vX.Y.Z
git push origin main vX.Y.Z

# Сверка зеркала
git ls-remote origin main
git ls-remote github main
git ls-remote origin --tags
git ls-remote github --tags

# Ручной запуск клиентского CI по тегу (зеркало не стартует теги само)
gh workflow run desktop-client.yaml --ref desktop-vX.Y.Z
gh workflow run workshop.yaml --ref workshop-vX.Y.Z
gh workflow run android.yaml --ref android-vX.Y.Z
gh workflow run android.yml --ref push-vX.Y.Z   # в репо wynd-push

# Образ вручную
gh workflow run image.yaml --ref main -f publish=true

# Проверка артефакта выпуска
gh attestation verify <файл> --repo mixeme/wynd --source-ref refs/tags/<тег>
gh release view <тег> --repo mixeme/wynd

# Готовность релиза к подписи: черновик есть, имена ассетов фиксированные, нет ручных gh api-релизов
```

## 9. Что удалено из старых документов

Раздел «Gitea push» в `docs/reference/ops-notes.md`, разделы «Выпуск версии», «Номер и выпуск Мастерской», «Выпуск Настольного», «Окно «Wynd Подпись»», «Номер версии «Подписи»» в `docs/DEVELOPMENT.md`, фрагменты оpush/зеркале/релизах в handoff и протоколах выпусков — перенесены сюда или удалены как дубли. Ссылки на удалённые планы/передачи в живых документах допустимы: номер и суть остаются в тексте, подробности — в git.
