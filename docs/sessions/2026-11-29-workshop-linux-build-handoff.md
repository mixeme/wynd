# Передача сессии 29.11: Linux-сборка Мастерской

Слово владельца: «Поставка, как у Настольного. Приступай». Сделана Linux-сборка
Мастерской: `.deb` и AppImage, самообновление, CI, подпись. Первый прогон CI
зелёный; живой прогон на рабочем столе и выпуск — впереди.

## Сделано

- **Самообновление Linux** (`d454d3a2`): `internal/workshop/selfupdate.go` знает
  три вида сборки — exe, AppImage, `.deb`; `selfupdate_linux.go` определяет
  AppImage по `APPIMAGE`, пакет — по `/var/lib/dpkg/info/wynd-workshop.list`;
  `.deb` ставится через `pkexec dpkg -i` после проверки подписи, AppImage
  заменяет свой файл (`selfupdate.ApplyTo`). Тесты: выбор файла выпуска по
  виду сборки, `updateKindFor`, установка `.deb`, отмена установки.
- **Сборка и пакеты** (`b2051eaf`): `scripts/build-workshop-linux.sh` (GTK3/
  WebKit2GTK 4.1, cgo, теги `desktop,production,gtk3`),
  `scripts/package-workshop-linux.sh` (`.deb`, AppImage
  `Wynd-Workshop-<версия>-x86_64.AppImage`, `SHA256SUMS`),
  `scripts/test-workshop-linux.sh` (проверка окна, сборка, `go vet`/`go test`,
  smoke в Xvfb). Ассеты `cmd/wynd-workshop/build/linux/`: `.desktop`,
  metainfo, README, иконки 48–256. Флаг `--smoke-test` в `main.go`.
- **CI** (`02964fb8`): `workshop.yaml` — `build-windows` и `build-linux`,
  артефакты, удостоверения сборки, черновик с exe, `.deb`, AppImage и суммами
  (`workflow_dispatch` — только сборка, без черновика).
- **Подпись** (`20226306`, `b4ad5c5d`): у продукта `ProductWorkshop` появились
  Linux-пакеты (`Extras`); `sign-workshop.bat workshop-vX.Y.Z` скачивает,
  сверяет с `SHA256SUMS` и удостоверением и подписывает exe, `.deb`, AppImage.
  Тест `TestWorkshopLinuxExtras`.
- **Документы** (`c6db8d7a`, `b4ad5c5d`): DEVELOPMENT (сборка Linux, выпуск,
  подпись), CHANGELOG Unreleased, план 45, ROADMAP, протокол
  [workshop-linux-build-2026-11-29](../testing/workshop-linux-build-2026-11-29.md).
- **Живой прогон на Linux** (29.11, MX Linux 23.6, `mix@172.20.9.11`):
  AppImage и установленный `.deb` открывают окно; добавление сервера, вход по
  паролю на wynd3, отпечаток, пульт и полоса обновления — настоящие снимки в
  [протоколе](../testing/workshop-linux-live-2026-11-29/README.md). Машина
  очищена после прогона.
- **Хвосты CI** (`7af302c5`, `27878b52`, `59df80f6`): исполняемый бит
  Linux-скриптов (иначе exit 126), `.desktop` без `%u`, проверка страниц
  выпусков больше не зависит от хоста (на Linux `CheckSelfUpdate` возвращал
  `none`, и тест падал).

## Первый прогон CI

[run 46238816404](https://github.com/mixeme/wynd/actions/runs/46238816404) от
`59df80f6` (workflow_dispatch): **оба джоба зелёные**. Windows — Desktop checks
и `wynd-workshop.exe`; Linux — проверка окна, сборка, `go vet`/`go test`,
smoke в Xvfb, пакеты. Артефакт `workshop-linux`:

- `wynd-workshop_0.4.12_amd64.deb` — 6,1 МБ, SHA-256 `b5da8476…c883ce4`;
- `Wynd-Workshop-0.4.12-x86_64.AppImage` — 7,5 МБ, SHA-256 `9ee24998…37ee9f4`.

Черновика и удостоверений в этом прогоне нет — они только от тега.

## Открыто и дальше

1. **Живой прогон (частично пройден 29.11 на MX Linux 23.6, `mix@172.20.9.11`).**
   AppImage через FUSE и установленный `.deb` открывают окно; форма добавления
   сервера, вход по паролю на `wynd3.mixfed.ru`, отпечаток хоста, пульт
   «Wynd работает» 0.43.3 и полоса обновления 0.59.0 — снимки и разбор в
   [протоколе](../testing/workshop-linux-live-2026-11-29/README.md). Остались:
   установка нового Wynd с Linux-клиента (план, сертификат, запуск), архивы,
   самообновление Мастерской (AppImage/`pkexec`, после первого подписанного
   выпуска), Wayland/HiDPI/тёмная тема. Машина после прогона очищена: пакет,
   файлы, профиль и кэш удалены; в `known_hosts` осталась проверенная строка
   `wynd3`.
2. **Выпуск Мастерской 0.4.13** (слово владельца): поднять
   `workshop.WorkshopVersion` и версии в `build/windows/info.json`, дописать
   `whatsnew.md`, тег `workshop-v0.4.13` → CI соберёт exe и Linux-пакеты с
   удостоверениями в черновике; подпись — `sign-workshop.bat` или «Подпись»,
   публикует владелец.
3. **Linux-пакеты в «Подписи»**: у продукта Мастерской теперь есть Extras;
   отдельная проверка GUI на настоящем черновике не делалась — первый выпуск
   покажет.

## Решения

- Поставка как у Настольного (слово владельца 29.11): `.deb` для Ubuntu
  24.04/Debian 12 и AppImage; имена `wynd-workshop_<версия>_amd64.deb`,
  `Wynd-Workshop-<версия>-x86_64.AppImage`.
- Самообновление: AppImage заменяет свой файл, `.deb` — через `pkexec` после
  проверки подписи; локальная сборка не обновляется (нет вида установки).
- Подпись — тем же ключом экосистемы; `.sig` на каждый файл выпуска.
- Версия Мастерской не поднималась: выпуск отдельным шагом по слову владельца.

## Грабли

- `git commit -- <пути>` коммитит рабочее дерево и **теряет chmod**: для
  исполняемого бита нужен `git update-index --chmod=+x` и коммит без pathspec
  (или отдельный коммит режима). Первый прогон CI упал с exit 126 именно из-за
  этого.
- Тесты, зовущие `CheckSelfUpdate`, зависят от хоста: на Linux без
  AppImage/dpkg он возвращает «нечем обновляться». Для проверки страниц
  выпусков есть `checkSelfUpdate(..., kind, target)`.
- GitHub-зеркало обновляется после пуша в Gitea с задержкой; перед
  `workflow_dispatch` сверять `gh api repos/mixeme/wynd/commits/main`.
- Параллельная сессия C70 закоммитила `--smoke-test` вместе со своими
  экранами (`e227726f`) — правка попала в чужой коммит, но в дереве одна.
- `gofmt -l` в этом дереве помечает почти весь пакет из-за CRLF; проверять
  только новые файлы.
- Локальной Linux-сборки на машине нет (нет WSL-дистрибутива и Docker) —
  сборка проверена в CI; живой прогон остаётся.

## Состояние дерева

HEAD — этот коммит передачи; main в Gitea и на GitHub-зеркале. Незакоммичено —
только `.zcode/` (untracked). Параллельные правки C70 в `main` не трогались.
Стенды не запускались.
