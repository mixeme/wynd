# Передача сессии: выпуск 0.70.0 (06.12)

## Что сделано (коммиты на main)

- `62de399d` — «Версия 0.70.0: сервер, Настольный 0.5.22, Мастерская 0.5.8,
  Android 0.1.22 — системная «На indietro»…».
- `726ce2df` — фикс `info.json` 0419-блоков и отступов `const` (после красного CI).
- Теги `v0.70.0`, `desktop-v0.5.22`, `workshop-v0.5.8`, `android-v0.1.22`
  на `726ce2df` — в Gitea и GitHub.
- `docs/testing/release-0.70.0-2026-12-06.md` — протокол выпуска.

## Состав выпуска

- Сервер `0.70.0` — развёрнут на `wynd.mixfed.ru` и `wynd2.mixfed.ru`
  (контейнеры healthy, `/api/v1/instance` = 0.70.0, `schema version: 3`).
- Настольный `0.5.22`, Мастерская `0.5.8` — вшитый интерфейс 0.70.
- Android `0.1.22`, Wynd Push `0.1.7` — черновики тегов в репозиториях,
  ждут подписи владельца.

## CI и ворота

- `scripts\test.bat` — OK (exit 0).
- CI: Server `47679833644` success; Desktop checks `47679833575` success;
  Image `47679237185` success (publish); Desktop client `47680306795`
  success; Workshop `47680310901` success; Android `47677865498` success.

## Что открыто и дальше

- Подпись и публикация черновиков окон/Android/Push — владелец («Wynd Подпись»).
- Живые проверки §54, §58/§60, §7, §50, Push — после подписи и публикации APK.
- Временные файлы сессии: `tmp-browser-github.png`, `tmp-realme-debug-apps.png`
  — удалить перед завершением; `.zcode/plans/` и `poll-test.png` — были до
  сессии, не трогать.

## Дерево

Чистое, на `origin/main`, uncommitted-изменений нет (кроме untracked tmp-*
и пресуществующих `.zcode/plans/`/`poll-test.png`).
