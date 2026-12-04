# Передача сессии 04.12: выпуск 0.67.0

Сессия проведена командой `/release` по слову владельца: «1. Минор. 2. Сервер и Настольный 3. Да 4. Да».

## Сделано

- **Wynd Push 0.1.4** (`f6b6586a`, тег `push-v0.1.4`): `brand-strings-fix` влит в `main` (fast-forward), запушен в Gitea; CI `android.yml` собрал черновик `push-v0.1.4` (`wynd-push-unsigned.apk` + `.sha256`). Ветка `redesign-screens` (редизайн 04.12) не тронута, вернулся на неё.
- **Сервер 0.67.0** (`f0be0e30`, тег `v0.67.0` на `0286365c`): C213 — интерфейс Настольного на всю ширину (`a3662b42`), C212 — «Назад» после обновления PWA (`0c75133e`). `release-bump.mjs` обновил 8 файлов, «Оператору» дописан вручную (миграций нет, схема 3, откат 0.66.0).
- **Настольный 0.5.19** (тег `desktop-v0.5.19` на `0286365c`): `version.go`, `info.json`, манифест `0.5.19.0` (был устаревший `0.4.3.0`), раздел в `whatsnew.md`, пересборка `build-desktop.bat` (маркер `c06752ee…`, 480 файлов, сторож OK). Черновик `desktop-v0.5.19` собран CI (`Desktop client` 47273677056, success).
- **Коммиты:** `f0be0e30` (версия), `0286365c` (prettier fix после красного линта), `d169d7c1` (протокол); `whatsnew.md`/протокол дополнительно правлены (C213→C212 в строке про PWA) — коммит в этой сессии после протокола.
- **Ворота:** `scripts\test.bat` — web/Go/сборки прошли (873 теста), но локальный прогон вернул 1 из-за необработанного отклонения в `circles/move.test.ts` (fake-indexeddb); изолированно файл проходит. `scripts\test-desktop.bat` — EXIT=0, production-сборки трёх окон OK. CI на `0286365c`: Server 47272202518, Android 47272202459, Desktop checks 47272202427 — success.
- **Образ:** Image workflow вручную `workflow_dispatch publish=true` (47279860695, jobs gates+publish success) — `ghcr.io/mixeme/wynd:0.67.0` опубликован.
- **Развёрнуто:** `wynd.mixfed.ru` и `wynd2.mixfed.ru` (45.144.64.241) — 0.67.0, контейнеры healthy, `/api/v1/instance` = 0.67.0, `/sw.js` 200 (24 987 байт), `schema version: 3`, пуш-серверы 200. Бэкапы: `pre-0.67.0-20261204-0614/` (wynd) и `pre-0.67.0-20261204-0624/` (wynd2).
- **Протокол:** `docs/testing/release-0.67.0-2026-12-04.md`.
- **Убрано:** 422 `tmp-*` файла и корневой `node_modules`; временный `.zcode/plans/release-0670-status.md` удалён.

## Открыто и дальше

1. **Подпись черновиков** (владелец, «Wynd Подпись»): `desktop-v0.5.19` (exe/.deb/AppImage) и `push-v0.1.4` (APK). Внимание: текст «Что нового» в теге `desktop-v0.5.19` содержит «(C213)» в строке про PWA — в main уже «(C212)»; при подписи поправить описание выпуска (тег не переставлять).
2. **Живые проверки** (реестр `docs/testing/pending-device-checks.md`): §50 (уведомление и полоса 0.5.18), §51 (интерфейс на всю ширину), §53 («Назад» после обновления PWA на выпущенной PWA), §48, §49; живой прогон самообновления 0.5.18 → 0.5.19.
3. Android 0.1.19 и Мастерская 0.5.5 опубликованы 03.12 — не перевыпускались.

## Решения

- Принято: 0.67.0 (минорная — новая возможность «на всю ширину»), состав сервер + Настольный; Push 0.1.4 включён через слияние `brand-strings-fix` (до этого на `main` коммитов после тега не было).
- Отклонено: перевыпуск Android/Мастерской без изменений кода; правка `cmd/wynd-signer` (нет изменений, номер не поднимался); перестановка тегов.

## Грабли

- `git push origin main` с первой попытки «Failed to authenticate user» — со второй проходит (Gitea).
- `Image` запускается только по `paths:[VERSION]`; после fix-коммита без изменения VERSION нужен ручной `workflow_dispatch publish=true`.
- Локальные ворота: `move.test.ts` даёт необработанное отклонение только в полной параллельной гонке (изолированно проходит) — кандидат на гигиену теста.
- `wynd2`: loopback `:7676` не публикуется (за Caddy) — проверять публично `https://wynd2.mixfed.ru`.
- SSH: `wynd.mixfed.ru` — ключ + `-o HostKeyAlias=carrel.mixfed.ru`; `wynd2` — по IP `45.144.64.241`. Кириллица в `HOME` ломает путь `~/.ssh` в Git Bash — подставлять `UserKnownHostsFile`/`-i` явно.
- `push-v0.1.4` создавать только в `wynd-push`, не в репозитории `wynd`.
- Ветка `main` занята worktree `D:/Local/Git/wynd-review` (остаток, на `5b485fec`); в основной копии использован `git checkout --ignore-other-worktrees main`. Чужой worktree не удалялся.

## Состояние дерева

- HEAD — `main` (`d169d7c1` + правки `whatsnew.md`/протокола этой сессии), `origin/main` совпадает после пуша.
- Основная копия `D:\Local\Git\wynd`, ветка `main`; чужие worktree остались: `dev/wynd-post-in-feed`, `dev/wynd-push-onboarding`, `dev/wynd-push-redesign`, `dev/wynd-workshop-selfupdate`, `wynd-ctrl-back`, `wynd-notify-state`, `wynd-plan46-drift`, `wynd-review` — не трогал.
- Untracked: `.zcode/plans/plan-sess_d7cbef76….md` (план 69, не мусор), `poll-test.png`. Временные логи — в `/tmp`, в дерево не попали.
