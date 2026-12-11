# Передача: выпуск 0.73.0 (2026-12-11)

## Что сделано

- Синхронизирован `main`: rebase 11 локальных коммитов (экран «Уведомления»: структура, приёмка, батарея, реальный прогон realme) на origin/main (44 коммита других сессий), fast-forward push `ba16ae11..56ab9324`.
- Поднята версия **0.73.0**: сервер (`VERSION`, `internal/version/version.go`, `web/package.json`+lock, две openapi-спеки, `news/notes.ts`, `CHANGELOG.md` с блоками Добавлено/Изменено/Исправлено/Оператору), Настольный **0.5.25** (`internal/desktop/version.go`, `info.json`, манифест, `whatsnew.md`), Android **0.1.25** (`version.properties`: versionName 0.1.25, versionCode 1025, `whatsnew.md`).
- Пересобраны Настольный и Мастерская (маркеры вшитого интерфейса: desktop `9e75e536…`, workshop `a932b84a…`), коммиты маркеров.
- Ворота `scripts\test.bat` — зелёно на `56ab9324` (после 4 итераций: сторож Мастерской, prettier 12 файлов, eslint `no-explicit-any` в `web/src/lib/journal/types.ts`, пересборка окон).
- Теги **`v0.73.0`**, **`desktop-v0.5.25`**, **`android-v0.1.25`** на `56ab9324` отправлены в Gitea (+ зеркало GitHub). Android CI запущен вручную (грабля тегов). Image workflow запущен вручную (`publish=true`) на main — в процессе.
- Протокол: `docs/testing/release-0.73.0-2026-12-11.md`.
- Правка типа `payload` события (from/to/name) вместо `Record<string, any>` — закрыла eslint.

## Что открыто

- Деплой — **выполнен** мной: оба стенда на 0.73.0, schema 4, `/sw.js` 200, Push health 200. Бэкапы: wynd1 `/opt/wynd/data/backups/pre-0.73.0-20261211-033212`, wynd2 `/opt/wynd/data/backups/pre-0.73.0-20261211-063730`. Образ `ghcr.io/mixeme/wynd:0.73.0` опубликован (run 48668123139, job `publish` success).
- Подпись и публикация черновиков: Настольный `desktop-v0.5.25`, Android `android-v0.1.25` («Wynd Подпись») — владелец.
- Живые проверки: широкий интерфейс, DayPicker, папка загрузок, карточка события в ленте, анимации, проверка батареи на realme/OPPO.
- (Закрыто) Правило порядка тега записано в протокол и в память.

## Принятые решения

- Состав: сервер + Настольный + Android; Push/Мастерская/«Подпись» без выпуска.
- Незакоммиченные остатки в main оказались копиями уже landed на Gitea — удалены до rebase.

## Грабли

- `main` отстал от Gitea на 44 коммита — rebase + fast-forward.
- Ворота падали 4 раза (сторож Мастерской, prettier, eslint any, отпечаток).
- Android CI по тегу не стартовал автоматически — ручной запуск.
- CRLF: `embedded-interface.json` и `news/notes.ts` в рабочей копии LF, в репо CRLF.

## Состояние дерева

- `main` = `56ab9324` + коммиты маркеров/правок (HEAD `56ab9324`-последующие), чистое, worktree не использовался (выпускная сессия в основной копии).
- Временные файлы (gate.log, gate.exit) удалены.
