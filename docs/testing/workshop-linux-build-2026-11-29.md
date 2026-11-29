# Сборка Linux-версии Мастерской — первый прогон CI (2026-11-29)

План 45, поставка «как у Настольного»: `.deb` и AppImage. Сборка шла на
чистой машине GitHub Actions, запуск `workflow_dispatch` от `main`
(`59df80f6`), прогон
[46238816404](https://github.com/mixeme/wynd/actions/runs/46238816404).

## Что собрано

- **Windows:** `wynd-workshop.exe` — джоб `build-windows`: полные Desktop
  checks (`scripts\test-desktop.bat`), `scripts\build-workshop.bat`.
- **Linux:** джоб `build-linux`: `scripts/test-workshop-linux.sh` (проверка
  окна, сборка с GTK3/WebKit2GTK 4.1, `go vet`/`go test` Мастерской, smoke
  `--smoke-test` в Xvfb) и `scripts/package-workshop-linux.sh`.
- Файлы выпуска (артефакт `workshop-linux`):

| Файл | Размер | SHA-256 |
|---|---|---|
| `wynd-workshop_0.4.12_amd64.deb` | 6,1 МБ | `b5da84762cc46304524ebc2da77bcfff137cf345f59b4c09e2c47aee8c883ce4` |
| `Wynd-Workshop-0.4.12-x86_64.AppImage` | 7,5 МБ | `9ee24998f98c792ce7ca8a90d84c99a71a27bf60d003e950a9d26fb9037ee9f4` |

`SHA256SUMS` собран тем же прогоном; `dpkg-deb --info` и `--contents`
показали пакет `wynd-workshop 0.4.12 amd64`.

Черновик выпуска в этом прогоне не создавался: он бывает только от тега
`workshop-v*`. Удостоверения сборки появятся в черновике тега; в
`workflow_dispatch` их нет.

## Что проверено

- Linux-бинарник собирается на чистой Ubuntu 24.04 с GTK3/WebKit2GTK 4.1 и
  cgo; окно запускается и закрывается по `--smoke-test` в Xvfb.
- `go vet` и `go test` Мастерской на Linux: `internal/workshop` и
  `cmd/wynd-workshop` (теги `desktop,gtk3`); на Windows — обычные Desktop
  checks.
- `.deb` и AppImage собираются, содержимое пакета и суммы на месте.
- Windows exe собирается прежним скриптом без изменений.

## Что не проверено (продолжение — в живом прогоне)

- Установка нового Wynd с Linux-клиента (план, сертификат, запуск) и архивы на
  Linux-клиенте.
- Самообновление Мастерской на Linux: подмена AppImage и установка `.deb` через
  `pkexec` с проверкой подписи (после первого подписанного выпуска).
- Wayland, HiDPI, тёмная тема.
- Подпись выпуска и публикация — за владельцем, после тега `workshop-v0.4.13`.

**Живой прогон 29.11 на MX Linux 23.6:** AppImage и установленный `.deb`
открывают окно, добавление сервера, вход по паролю на wynd3, отпечаток, пульт и
полоса обновления — [протокол](workshop-linux-live-2026-11-29/README.md).

Следующий шаг — отдельный выпуск Мастерской; см.
[план 45](../plans/45-workshop.plan.md).
