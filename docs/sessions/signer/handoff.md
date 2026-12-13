# Передача: Wynd Подпись — индекс категории

Категория «Wynd Подпись» (signer). Append-only.

## 2026-12-10 — exe 0.6.5 пересобран, не опубликован

`dist/wynd-signer.exe` пересобран (FileVersion 0.6.5) — галочка «Подписать всё» по своему выпуску (событие `signer:batch-item`, `mergeBatchItem`, коммит `3c5b8794`). Не подписан и не опубликован; `TestSignerBuildInfoVersion` требует тегов `desktop,production`.

Открыто: C121 — прокрутка экрана выпуска при этапах, проверка за владельцем (реестр `pending-device-checks.md`); перед прогоном пересобрать `scripts\build-signer.bat` (в `dist\wynd-signer.exe` основной копии старый 0.6.4 от 03.12); публикация 0.6.5.

## Планы категории

Отдельных планов «Подписи» нет — правки ведутся по дефектам (реестр) и в рамках плана 46. Правило версии: любая правка `cmd/wynd-signer` поднимает номер в том же коммите (Version в `main.go`, `info.json`, `wails.exe.manifest`) — см. AGENTS.md «Версия "Подписи"».
EOF