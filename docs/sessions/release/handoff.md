# Передача: Выпуск — индекс категории

Категория «Выпуск» (release). Append-only. Выпускные сессии работают в основной копии
(исключение из правила worktree). Протоколы выпусков — `docs/testing/release-*.md`,
шаблон и порядок — `docs/reference/ops-notes.md`.

## 2026-12-17 — выпуск 0.76.0 (ветка main, коммиты 8a6d06a3 + dab70a91 + 530ec9b7, теги v0.76.0, desktop-v0.5.29, workshop-v0.5.11, android-v0.1.28)

Состав — сервер 0.76.0, Настольный 0.5.29, Мастерская 0.5.11, Android 0.1.28. «Подпись» 0.6.5 и Wynd Push 0.1.11 — без изменения.

### Сделано
- release-bump.mjs 0.75.0 → 0.76.0: VERSION, internal/version/version.go, web/package.json, web/package-lock.json, обе openapi-спеки, docs/CHANGELOG.md, web/src/lib/news/notes.ts (коммит `8a6d06a3`).
- Отпечатки вшитого интерфейса обоих окон пересобраны и обновлены: Настольный (`cmd/wynd-desktop/embedded-interface.json`, 500 файлов) и Мастерская (`cmd/wynd-workshop/embedded-interface.json`, 198 файлов) — с prettier-правкой и устранением ошибки ESLint (неиспользуемый импорт `Input` в `web/src/routes/admin/pay/donate/+page.svelte`) одним коммитом `dab70a91`.
- Гейт `scripts\test.bat` зелёный: web check 0/0, check:ui OK (12 approved, 0 pending), `check:desktop-embed` OK (500), `check:workshop-embed` OK (198), lint/prettier OK, Vitest прошёл, build OK, Go vet/test OK, production-сборки трёх окон OK (`[test] OK`).
- Клиентские коммиты запушены в main (`530ec9b7`). Теги `desktop-v0.5.29`, `workshop-v0.5.11`, `android-v0.1.28` на `530ec9b7`, запушены в Gitea.
- Образ сервера 0.76.0 собран и опубликован (прогон 49992244424, `workflow_dispatch`, publish=true — success). Метки `0.76.0-amd64`, `0.76.0-arm64`, `0.76.0`, `latest` в ghcr.io/mixeme/wynd.

### Что вошло (см. docs/CHANGELOG.md, раздел [0.76.0])
- Подвал «О приложении» показывает версию оболочки: «приложение X» в Android и Настольном; в браузере и PWA подвал прежний.
- Аватары участников и фото круга — кадр 1024×1024, обложка звука JPEG quality 0.85 (единый формат 1024 px / 0.85).
- Лента и шапка круга обновляются сразу после смены фотографии круга (C239).
- Контекстное меню по правому щелчку (копирование текста/ссылки, план 80 шаг 1).
- Сворачивание строк сервера (план 82, шаг 2, CollapsibleRows).
- Навигация «Назад», стили, маркеры вшитого интерфейса.

### Открыто и дальше
- Подпись и публикация черновиков клиентов владельцем: Draft-релизы создали клиентские CI по тегам (не ручной `gh api` — он ломает «Подпись»: `no assets match`), артефакты с корректными именами:
  - Настольный 0.5.29 (`desktop-v0.5.29`, release 486083979): `wynd-desktop.exe`, `wynd-desktop.exe.sha256`, `.deb`, AppImage, `SHA256SUMS`;
  - Мастерская 0.5.11 (`workshop-v0.5.11`, release 486084918): `wynd-workshop.exe`, `wynd-workshop.exe.sha256`, `.deb`, AppImage, `SHA256SUMS`;
  - Android 0.1.28 (`android-v0.1.28`, release 486083484): `wynd-android-unsigned.apk` + `.sha256`.
  Владелец — подпись и публикация через «Wynd Подпись» (кадр 12в). Ручные Draft-релизы (`485955821/838/850`, имена `wynd-desktop-0.5.29.exe` и т.п.) удалены — они не совпадали с ожидаемыми именами.
- Живые прогоны по реестру `docs/testing/pending-device-checks.md`: §8a, C238, C239, накопленные §45/§50/§55/§58/§59/§60.
- Миграций и новых полей `config.json` нет; схема базы остаётся 5. Откат — образом 0.75.0 с восстановлением бэкапа.

### Решения
- Состав — сервер 0.76.0 + все клиенты (их код менялся, поэтому поднимаются версии окон и Android).
- Версия сервера 0.76.0 (минор) — в Unreleased накопились заметные для людей правки.
- Клиентские Draft-релизы создаёт только CI по тегам с фикс. именами ассетов; ручной `gh api` не использовать (ломает «Подпись»).
- Теги клиентов не запускают CI сами — нужен ручной `gh workflow run --ref <тег>` (известная грабля).

### Грабли
- Окна Настольного и Мастерской делят общие исходники `web/`: сборка одного сбивает отпечаток другого. Собирать два окна подряд и фиксировать оба маркера в одном коммите.
- Gitea push с первой попытки упал на auth — повтор той же команды прошёл.
- `prettier --check` в `web/` ругался на 13 файлов после release-bump; правка оформления меняет вшитый интерфейс — после `prettier --write` нужен пересбор окон и обновление маркеров.
- Сборка одного окна сбивал отпечаток другого — фиксировать оба маркера вместе (коммит `dab70a91`).
- On wynd3 текущий `config.json` отсутствует; бэкап БД всё равно снят.

### Состояние дерева
HEAD — `bd325552` (main), чистое; теги v0.76.0, desktop-v0.5.29, workshop-v0.5.11, android-v0.1.28 в Gitea и GitHub; стены — оба на 0.76.0 (деплой выполнен); dist/wynd-desktop.exe 0.5.29, dist/wynd-workshop.exe 0.5.11. Временных файлов нет.

## 2026-12-17 — чистка планов после выпуска 0.76.0

Удалены закрытые планы (все в main, проверены живыми прогонами, остатки перенесены в реестр `docs/testing/pending-device-checks.md` и планы):
- `docs/plans/80-desktop-feel.plan.md` — Настольное ощущение. Принят 08.12; шаги 1–5 выполнены; Alt+Left, DayPicker, контекстное меню, ховер, выделение, первый кадр — пройдены живьём (окно, Edge, Vivaldi). Остаток: snap layouts (план 87, Б.2).
- `docs/plans/82-transitions.plan.md` — Лёгкие анимации переходов. Принято 10.12; шаги 0–3 сделаны и приняты 10–16.12; сдвиг вместо холста на узкой раскладке принят 16.12; §8a в окне закрыт полностью; остаток — Android §8a (screenrecord на ColorOS/realme) — в реестре.
- `docs/plans/83-android-embedded-only.plan.md` — Android: только вшитый интерфейс. Код в main (`067e5b90`); живой прогон 13.12 на realme: вшитый, нет экрана источника, «Назад к вводу адреса» пройдены; смена сервера данных не проверяема (один сервер) — в реестре §3.а.

Обновлены индексы: `docs/plans/desktop/index.md` (80, 82-transitions → закрытые), `docs/plans/android/index.md` (83 → закрытые), `docs/plans/release/index.md` (последний выпуск 0.76.0, 17.12).

Проверено перед удалением: открытых пунктов, не отражённых в реестре/планах, нет. Ссылки в живых документах на удалённые планы — допустимы (номер и суть остаются, подробности — в git).

## 2026-12-20 — ревью кода 20.12 (без изменения выпуска)

Ревью проекта по категориям «Wynd Сервер», «Wynd Настольный», «Wynd Мастерская», «Wynd Push». Выпуск 0.77.0 не трогал: деплой ждёт слова владельца, зеркало/CI и подпись — у владельца. Отчёт: `docs/code-review-2026-12-20.md` (коммит `d5e9c297`).

### Сделано
- Worktree `dev/wynd-review` на `47ab035b` (чистый срез), прогоны ворот: `go vet ./...` OK; `go test -short ./...` все пакеты OK, `internal/api` standalone 221 с; `npm run check` 0/0, `npm run lint` OK, `npm run build` OK; `check:ui` 12 approved/0 pending; `check:desktop-embed` 503, `check:workshop-embed` 199; `go test ./internal/push/...` OK; Vitest 1055/1056 (один `move.test.ts` флейк в полном прогоне, изолированно проходит).
- Читал по коду ключевые пути сервера (`internal/push/endpoint.go`, `internal/auth/codes.go`/`sessions.go`, `internal/chronicle/snapshot.go`, `internal/workshop/install.go`) и Push-форк (`SubscriptionSwitcher`, `SignalText`, `WyndPushService`/`NotifySystemNotifier`/`PushRegistry`) — регрессий исправлений 15.12–19.12 не нашёл.
- Отчёт с находками + план доработки: один подтверждённый P1 (Android, встроенный канал — см. ниже), три P3 (`internal/api` в полном `./...`, glob `all:dist` без предварительной сборки, дубль выбора выпуска в двух окнах) + документация `android/README.md`.
- Worktree `dev/wynd-review` удалён; коммит только своего пути `d5e9c297`.

### Новые находки
- **P1 (Android):** тап по уведомлению встроенного канала не открывает запись — `instance = "builtin:origin:account"` не совпадает с ключом реестра (`SHA-256(origin + "\n" + account)`), а `id()` отсекает двоеточия → `""` → `route` возвращает `null`. Места: `android/app/src/main/java/mixeme/wynd/WyndPushService.java:103-126`, `NotifySystemNotifier.java:39-44`, `PushRegistry.java:164-180`. Ждёт назначения в план 76/Android; юнит-тест `route` с `builtin:`-инстансом отсутствует.
- **P3:** `internal/api` таймаутит при параллельном `./...` (изолированно OK, средняя уверенность, возможно среда/общие `dev/`/`tmp/`); `web/embed.go:8` `all:dist` не находит файлы без `npm run build`; `internal/desktop/selfupdate.go:181-198` vs `internal/workshop/selfupdate.go:167-207` — разное правило отбора выпуска.
- **`android/README.md` 6–42** не соответствует `releaseReady=true`/0.1.12/полному клиенту; три ссылки ведут в отсутствующие корневые `plans/`/`testing/`.

### Открыто и дальше
- Выпуск 0.77.0: синхронизировать GitHub-зеркало (сейчас `e174188f` = 0.76.0), `gh workflow run --ref <тег>` по `desktop-v0.5.30`/`workshop-v0.5.12`/`android-v0.1.29`/`push-v0.1.12`, подпись владельцем, деплой по слову, бэкап `pre-0.77.0` на wynd2/wynd3.
- Живые повторы по реестру: C229/C243 (два входа + SMTP wynd2 — блокер владельца), C245 §45 п.3 на 0.1.29, C244, C238, C239, Push 0.1.12.
- Android P1 (builtin-канал) — в план 76/Android, не по прямой от задач ревью.

### Решения
- Ревью не меняло код и не вливало ничего в выпуск; отчёт — только документ.
- Не коммитил чужие незакоммиченные правки в main (`46-open-questions-and-debt.plan.md`, `signer-build.log`, `pending-device-checks.md`, `release-0.77.0-2026-12-20.md`).

### Грабли
- `Write` в `docs/code-review-2026-12-20.md` дважды сообщал об успехе, но файла не создавался; надёжно — `cat > ... << 'EOF'` и проверка `ls`. Проверять факт записи, а не подтверждение инструмента.
- Полный `go test ./...` падает на `internal/api` (таймаут пакета при параллельности); `go test -short ./...` и `./internal/api/` по отдельности зелёные.
- `move.test.ts` флейк изоляции IndexedDB в полном прогоне; изолированный прогон проходит.

### Состояние дерева
HEAD — `d5e9c297` (main), + отчёт ревью. Осталось незакоммиченное чужое: `docs/plans/46-open-questions-and-debt.plan.md`, `docs/sessions/desktop/handoff.md`, `docs/testing/pending-device-checks.md`, `docs/testing/release-0.77.0-2026-12-20.md`, файл `nul`. Worktree ревью удалён; сессионных копий для ревью не осталось. Чужие worktree (`c102-handoff`, `inventory-pc-oppo`, `server-ui-feel`, `status-fade`, `wynd-wynd3-key`) не трогал.

## 2026-12-20 — ревью кода 20.12 (дополнение)

Отчёт `docs/code-review-2026-12-20.md` обновлён до версии с находками веба (коммит `035fe627`):

- **P1 Android** — тап по уведомлению builtin-канала не открывает запись (`WyndPushService.route`, `NotifySystemNotifier`, `PushRegistry`).
- **P1 веб** — destroyed-ридер SSE рвёт поток синка (`sync.ts:98-137`); «запись отправлена» анонсируется до фиксации в IDB (`queue.ts:467-529`).
- **P2 веб** — URL фильтров поиска в wide-режиме не обновляется (`SearchPane.svelte:129-133`); `formatPostTime('')` → Invalid Date (`SearchPane.svelte:234`).
- **P3** — 9 шт.: `internal/api` в полном `./...`, glob `all:dist` без `npm run build`, `android/README.md` не соответствует выпуску, дубль выбора выпуска в двух окнах, `initSyncResume` утечка регистраций, `loadStreetCached` без fallback, `flushStreetOps` ошибка игнорируется, валидация дат `formatMonthYear`, санитизация QR.

Отчёт committed в main (только свой путь). Релиз 0.77.0 не трогал; деплой/подпись ждут слова владельца.

## 2026-12-20 — ревью кода 20.12 (второй проход, без изменения выпуска)

Категории: «Wynd Сервер», «Wynd Настольный», «Wynd Мастерская», «Wynd Push». Ревью только на чтение, выпуск 0.77.0 не трогал, worktree не создавал. Отчёт: `docs/code-review-2026-12-20.md` (коммит `1121f2b3`, обновлён relativo к `b4754aa9`).

### Сделано
- Пройдены все зоны: Go-сервер (`internal/api`, `internal/auth`, `internal/store`, `internal/chronicle`, `internal/archive`, `internal/push`, `cmd/wynd`), веб-фронтенд (`web/src`), Desktop/Мастерская/Подпись (`cmd/wynd-desktop`, `cmd/wynd-workshop`, `cmd/wynd-signer`, `internal/workshop`, `internal/desktop`), Android + Wynd Push (`android/app/`, репо `D:\Local\Git\wynd-push`), сборка/CI/docs (`scripts/`, `.github/workflows/`, `go.mod`, `package-lock.json`, `VERSION`).
- Подтверждены исправленными: C244 (нормализация адреса входа на клиенте), C241* (шифротекст Push скрыт заглушкой), C243 (Push-форк fallback по `upAppId == caller`), C221 (маршрут из уведомления с `?post=`), C245 (прогресс скачивания APK), C225 (баннер версии сразу при сохранении prefs).
- В отчёт добавлены: 2 критических (код входа и токен bootstrap в лог), 6 высоких (CORS без whitelist, endpoint push без DNS, C243/C244 на стороне сервера, частичные миграции без отката, ошибки TouchSession проглатываются), 5 средних, 6 низких, 9 по Desktop/Мастерской/Подписи (включая C210 drag&drop не реализовано), 1 по сборке/CI/docs (AGENTS.md ссылается на несуществующий `scripts/check-workshop-servers.mjs`).
- План доработки добавлен в отчёт (этапы 1–4, мониторинг вне плана).
- Удалены дубликаты `docs/review-2026-12-20.md` и `docs/review-2026-12-20-plan.md` из коммита `0c5da690`.

### Открыто и дальше
- Выпуск 0.77.0: синхронизировать GitHub-зеркало, `gh workflow run --ref <тег>`, подпись владельцем, деплой по слову, бэкап `pre-0.77.0` (только с бэкапом БД).
- Живые повторы по реестру: C229/C243 (два входа, SMTP wynd2 — блокер владельца), C245 §45 п.3, C244, C238, C239, Push 0.1.12.
- Критические находки требуют фиксов до любого релиза (код/email в лог auth, токен bootstrap в лог, DNS-валидация endpoint push, CORS whitelist).

### Решения
- Ревью не меняло код и не вливало ничего в выпуск.
- Не коммитил чужие незакоммиченные правки в main (`docs/plans/46-open-questions-and-debt.plan.md`, `docs/sessions/desktop/handoff.md`, `docs/testing/pending-device-checks.md`, `docs/testing/release-0.77.0-2026-12-20.md`, файл `nul`).

### Грабли
- Коммит с кириллицей в `-m` ломается в Git Bash — использовать `-F <файл>`.
- `Write` на handoff = потеря истории — дописывать в конец существующего файла, не переписывать.

### Состояние дерева
HEAD — `5a62cccd` (main). Отчёт `docs/code-review-2026-12-20.md` закоммичен (`1121f2b3`), отдельный документ MiMo `docs/review-mimo-2026-12-20.md` закоммичен (`5a62cccd`). Осталось незакоммиченное чужое: `docs/plans/46-open-questions-and-debt.plan.md`, `docs/sessions/desktop/handoff.md`, `docs/testing/pending-device-checks.md`, `docs/testing/release-0.77.0-2026-12-20.md`, файл `nul`. Worktree ревью не создавался; сессионных копий не осталось.

## 2026-12-20 — ревью кода 20.12 (отчёт разбит по документам Deepseek)

Отдельные документы в `docs/code-review-deepseek-*.md` (коммит `1796dc67`):

- `code-review-deepseek-2026-12-20-overview.md` — обзор, вороты, состояние релиза 0.77.0, границы.
- `code-review-deepseek-server.md` — сервер (P1: сессии админа).
- `code-review-deepseek-web.md` — веб (P1: SSE-ридер, очередь; P2: поиск wide, дата; P3: синк, улица, дата, QR).
- `code-review-deepseek-android.md` — Android (P1: builtin-канал уведомлений).
- `code-review-deepseek-push.md` — Push (P1: SEND_MESSAGE, cleartext/trust-anchors; P2: скачивание, UNREGISTER, битый JSON, message_delete; P3: кэш, дата, хост, активность, HTML).
- `code-review-deepseek-desktop.md` — Настольный/скрипты/CI (P1: .deb в /tmp + PATH pkexec).
- `code-review-deepseek-plan.md` — план доработки (12 пунктов).

Всего: P1 — 7 (в т.ч. сервер, Настольный), P2 — 7, P3 — 11. Релиз 0.77.0 не трогал; деплой/подпись ждут слова владельца. Чужие незакоммиченные правки в main не коммитил.

## 2026-12-24 — выпуск 0.77.1 задеплоен (сервер, Настольный 0.5.31, Мастерская 0.5.13, Push 0.1.13)

### Сделано
- Протокол выпуска: `docs/testing/release-0.77.1-2026-12-24.md`.
- Состав: сервер 0.77.1, Настольный 0.5.31, Мастерская 0.5.13, Push 0.1.13;
  Android 0.1.29 без изменения (правок Android в цикле нет); «Подпись» 0.6.5
  без изменения.
- Ворота `scripts\test.bat` на `d39a5b95` — `[test] OK`, `[desktop] OK`.
- Теги: `v0.77.1`, `desktop-v0.5.31`, `workshop-v0.5.13`, `push-v0.1.13`
  (репо `wynd-push`) — в Gitea, зеркало перенесло на GitHub.
- Образ `ghcr.io/mixeme/wynd:0.77.1` опубликован (Image `51542748943`:
  `0.77.1-amd64`, `0.77.1-arm64`, `0.77.1`, `latest`).
- Черновики GitHub готовы к подписи владельцем: `desktop-v0.5.31`,
  `workshop-v0.5.13` (SHA256SUMS, AppImage, exe+.sha256, .deb),
  `push-v0.1.13` (unsigned APK + .sha256).
- **Деплой выполнен**: wynd2 и прод `wynd.mixfed.ru` на `ghcr.io/mixeme/wynd:0.77.1`
  — бэкапы `pre-0.77.1-20261224` сняты, контейнеры healthy, `schema version: 6`,
  внешний `/api/v1/instance` → 0.77.1 (HTTP 200), push-пробы обоих стендов —
  HTTP 200. SelfPost/Carrel прода не тронуты.

### Открыто и дальше
1. Владелец: подписать и опубликовать три черновика (Настольный, Мастерская, Push).
2. Живые проверки после публикации — список в конце протокола (кадрирование
   обложки, карточка профиля, лента-аватары, Push 0.1.13 C229/C231).
3. Реестр: обновить строки «ждёт живого прогона» после публикации.

### Грабли
- `release-bump.mjs` упал дважды (двойная запись `wynd-web` в package-lock —
  выправить руками; `notes.ts` ведётся на минорную версию — патч дописывается
  в свою минорную, бамп без `--news`).
- `android/version.properties` — в каталоге `android/`, не `android/app/`.

### Состояние дерева
main `ffa6d6b8` до протокола; протокол и эта запись — следующим коммитом.

## 2026-12-24 — починка подписания Push 0.1.13: whatsnew и перенос тега

### Сделано
- Подпись 0.6.5 отказала: «В whatsnew.md тега нет раздела 0.1.13». В `wynd-push`
  версия поднята (`a5070f05`), а раздел в `whatsnew.md` не добавили.
- Добавлен раздел `## 0.1.13` (C229 — смена сервера одного входа не переводит
  остальные входы), коммит `da5c03ac` в main Gitea wynd-push.
- Подпись читает whatsnew **из тега** (`internal/signing/release.go`, `g.notes`
  → `gh api …/contents/whatsnew.md?ref=<тег>`), поэтому правка main тегу не
  видна — тег перенесён: в Gitea `push -f` на `da5c03ac`; на GitHub старый
  черновик удалён (`gh release delete --cleanup-tag` снял и тег), тег запушен
  заново. CI по тегу запустился сам (прогон `51572168212`).
- Важно: workflow `draft` отказывается обновлять существующий черновик
  («refusing to replace owner-signed assets») — при переносе тега черновик
  нужно удалить до перезапуска CI.

### Открыто и дальше
- Дождаться зелёного прогона и нового черновика `push-v0.1.13` с ассетами;
  владелец подписывает заново.

## 2026-12-24 — сторож whatsnew: чтобы случай push-v0.1.13 не повторился

### Сделано
- wynd-push `eec581f1`: в `android.yml` шаг «Check whatsnew version» по тегу —
  верхний раздел `## X.Y.Z` в `whatsnew.md` должен равняться `versionName`;
  иначе CI падает до сборки и черновика.
- wynd `bb9006ff`: тот же шаг в `android.yaml` для тегов `android-v*`
  (`android/whatsnew.md` ↔ `android/version.properties`); Go-сторож
  `cmd/wynd-workshop/whatsnew_test.go` (по образцу Настольного) — верхний
  раздел = `workshop.WorkshopVersion`, попадает в гейт `scripts\test.bat`.
- У Настольного и сервера сторож уже был (Настольный — после 0.5.14,
  сервер — `web/src/lib/news/notes.test.ts` после 0.60/0.61; прогнан
  24.12, 7/7 зелёный). У Подписи whatsnew нет — ей шаг не нужен.
- Принцип: версия и раздел «Что нового» пишутся одним коммитом; проверка —
  на теге, до черновика, а не на подписи владельца.


## 26.12.2026 — выпуск 0.77.3 (release-0772 / release-0114)

### Сделано
- Wynd `e6583492`: сервер 0.77.3, Настольный 0.5.32, Мастерская 0.5.14, Android 0.1.30, Подпись 0.6.6, теги в Gitea/GitHub. Push `72684d3a`, `push-v0.1.14`.
- Полные ворота `scripts\test.bat` зелёные; 1080 веб-тестов, Go vet/test/build и три окна. GitHub Server, Desktop checks, Android main/tag, Desktop client, Workshop, Push — success. Контрольные суммы и attestation всех четырёх комплектов assets проверены.
- Image `52002086195` success, manifest 0.77.3/amd64/arm64/latest проверены. Прод и wynd2 на 0.77.3, схема 7, healthy, внешние Wynd и Push HTTP 200; бэкапы согласованной БД проверены. Схема `pending_codes.invite_id ON DELETE CASCADE` на wynd2 подтверждена без нарушений FK. «Подпись» 0.6.6 собрана в обычный `dist/wynd-signer.exe`.
- Параллельно завершена проверка перезагрузки OPPO на исправленном debug APK, профиль удалён. [Протокол холодного старта](../../testing/android-cold-start-2026-12-26/README.md).

### Открыто и дальше
1. Владелец подписывает и публикует 4 черновика — Android 0.1.30, Push 0.1.14, Настольный 0.5.32, Мастерская 0.5.14. После публикации повторы из [протокола выпуска](../../testing/release-0.77.3-2026-12-26.md), реестр обновить.

### Решения
- 0.77.2 уже был публичным образом от 25.12 до последующих изменений. Выпущен 0.77.3 с новым номером. Активные серверы — прод и wynd2; выданный под установку пустой wynd3 не занят.

### Грабли
- Server main CI падал на prettier восьми файлов; отформатированы до пересборки отпечатков. Теговые CI окон и Android запущены вручную после появления зеркальных тегов, Push автоматически; дублирующий прогон Push отменён после появления проверенного черновика.

### Состояние дерева
Выпускные теги на `e6583492` и `72684d3a`. Использована изолированная копия Wynd, поскольку общая копия разошлась с Gitea и содержит чужие правки. Протоколы и передача отправляются отдельным коммитом; исходные ветки и временные рабочие копии будут удалены после отправки. Действующие серверы обновлены, подпись и публикация клиентов ждут владельца.
