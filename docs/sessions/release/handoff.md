# Передача: Выпуск — индекс категории

Категория «Выпуск» (release). Append-only. Выпускные сессии работают в основной копии
(исключение из правила worktree). Протоколы выпусков — `docs/testing/release-*.md`,
шаблон и порядок — `docs/reference/ops-notes.md`.

## 2026-12-12 — выпуск 0.74.0

Сервер 0.74.0, Настольный 0.5.26, Мастерская 0.5.9, Android 0.1.26, Wynd Push 0.1.10. Коммит `f42a2922` (wynd) + `fce8204d` (wynd-push). Теги: `v0.74.0`, `desktop-v0.5.26`, `android-v0.1.26`, `workshop-v0.5.9`, `push-v0.1.10` — в Gitea и зеркало GitHub. Ворота `scripts\test.bat` зелёные (web check, check:ui, lint, Vitest, build, desktop-embed, workshop-embed, Go vet/tests, production-tag builds). Протокол: `docs/testing/release-0.74.0-2026-12-12.md` (`6f6956ea`). Деплой: оба стенда 0.74.0, healthy, schema 4; бэкапы pre-0.74.0 сняты. «Подпись» не поднималась (нет правок после 0.6.5).

Открыто: подпись черновиков владельцем (`desktop-v0.5.26`, `android-v0.1.26`, `workshop-v0.5.9`, `push-v0.1.10`); живые прогоны по реестру (`docs/testing/pending-device-checks.md`): C235 «Включить» в баннере (§55, закрыт 13.12), C233 бэкап старого профиля (§45, закрыт 13.12 на планшете), C229 привязка instance→push_server (§59/§60), C231 экран уведомлений (§58), батарея-диалог (закрыт 13.12), сворачивание на «Серверах», единый вход в Настольном; C210 (Настольный, drag-and-drop) — ждёт PR #6566 Wails, не блокирует.

Решения: состав выпуска — сервер + все клиенты одним заходом; версия 0.74.0 (минор); отклонена пустышка 0.73.1.

## 2026-12-13 — выпуск 0.74.1

Сервер 0.74.1, Настольный 0.5.27, Wynd Push 0.1.11. Мастерская 0.5.9, Android 0.1.26, «Подпись» 0.6.5 — без изменения. Коммит `5e079b30` (wynd) + `a1ceefc6` (wynd-push). Теги: `v0.74.1`, `desktop-v0.5.27`, `push-v0.1.11` — в Gitea и зеркало GitHub. Ворота `scripts\test.bat` зелёные (web check, check:ui, lint, Vitest, build, desktop-embed 0.5.27, workshop-embed 0.5.9, Go vet/tests, production-tag builds). CI: Server `49141626212`, Desktop checks `49141625943`, Image `49141625953` (publish `ghcr.io/mixeme/wynd:0.74.1`), Android `49141625841`, Desktop client `49144739649` — все success. Протокол: `docs/testing/release-0.74.1-2026-12-13.md` (`bd411734`). Деплой: оба стенда (wynd.mixfed.ru, wynd2.mixfed.ru) 0.74.1, healthy, schema 4, `/sw.js` 200, push health 200; бэкапы pre-0.74.1 сняты.

Что вошло: два nav-исправления (цвет строки состояния после вью-перехода, переход через холст на узкой раскладке) и фикс скачивания из окна Настольного (относительный адрес вместо порта оболочки, план 84); Wynd Push 0.1.11 — раздел «Что нового» (экран, баннер, отметка) и системный пуш об обновлении.

Черновики, ждущие подписи владельца: Настольный 0.5.27 (`desktop-v0.5.27`), Wynd Push 0.1.11 (`push-v0.1.11`); Мастерская/Android/«Подпись» — без нового выпуска.

Открыто: живые прогоны по реестру (`docs/testing/pending-device-checks.md`): цвет строки состояния после перехода (§8a), переход через холст на узкой раскладке, скачивание из окна Настольного 0.5.27, раздел «Что нового» в Wynd Push 0.1.11 и системный пуш; C229/C231 (§59/§60, §58) — от 0.74.0; C210 (Настольный, drag-and-drop) — ждёт PR #6566 Wails.

Решения: состав выпуска — сервер 0.74.1 + Настольный 0.5.27 + Push 0.1.11; версия 0.74.1 (патч); отклонена минорная 0.75.0.

Грабли: `desktop-embed-guard`/`workshop-embed-guard` — расхождение отпечатка после правок web (ui.css, +layout.svelte, notes.ts), пересобраны оба окна; prettier `ui.css` и `+layout.svelte`; бэкап на wynd2 — permission denied (`/opt/wynd/data` uid 100), создан каталог с chown, повтор успешен; Gitea — push аммендированного коммита со второй попытки (force-with-lease).

Состояние дерева: HEAD — `bd411734` (main), чистое; стенды — оба на 0.74.1; dist/wynd-desktop.exe 0.5.27, dist/wynd-workshop.exe 0.5.9. Временных файлов нет.
EOF
## 2026-12-15 — выпуск 0.75.0

Сервер 0.75.0 (схема 5), Мастерская 0.5.10, Android 0.1.27, Настольный 0.5.28. Wynd Push 0.1.11 и «Подпись» 0.6.5 — без изменения (коммитов после `push-v0.1.11` нет). Коммиты: `8c28e84d` (версии), `859503ea` (prettier-фикс), `ec2c8907` (маркеры интерфейса), `0ccce17c` (фиксы CI). Теги на `0ccce17c`: `v0.75.0`, `desktop-v0.5.28`, `workshop-v0.5.10`, `android-v0.1.27` — Gitea и GitHub. Ворота: `scripts\test.bat` OK (два прогона); CI на `0ccce17c` — Server/Desktop checks/Android success; Image `49500646144` (ручной dispatch, publish=true) — success; клиентские по тегам (ручной dispatch) — success. Протокол: `docs/testing/release-0.75.0-2026-12-15.md`. Деплой: оба стенда 0.75.0, healthy, schema 5, `/sw.js` 200, push health 200; бэкапы pre-0.75.0-2026-12-15 сняты.

Что вошло: фотография круга (C239, миграция 0005 `circles.avatar_blob_id`), фикс `CircleSummary` (avatar_blob_id после Scan), C240 (кнопка «Получить код» гаснет при недоступном сервере), ServerPlate (план 85), Мастерская C236/C237 + панель доступа, Android C238 (нормализация адреса). Откат — образом 0.74.1 с восстановлением бэкапа (схема 5 → 4).

Открыто: подпись и публикация трёх черновиков владельцем (`desktop-v0.5.28`, `workshop-v0.5.10`, `android-v0.1.27`); живые прогоны — §8a, C238, C239, C236/C237, накопленные §45/§50/§55/§58/§59/§60 (реестр `docs/testing/pending-device-checks.md`).

Решения: состав согласован владельцем («Поднять»); строка «Что нового» — «Фотография круга» (не «фото»); Настольный поднимается из-за ServerPlate. Смешанный коммит `7e7c9fff` (выпускные файлы уехали в чужой коммит device-checks) разъезжен force-push'ем с согласия владельца: `ef278e05` + `8c28e84d`, дерево идентично (`d7eff9a0`).

Грабли: зеркало GitHub зависло на `b54ce97c` (14.12 19:12) — CI не запускался, разблокировано явным `git push github main`; тег в обычном push не запустил клиентские CI (известная) — ручной `gh workflow run`; Image по `paths:[VERSION]` не срабатывает на коммитах после bump — ручной dispatch; release-bump не пишет whatsnew окон/Android — `TestWhatsNew` и тесты store (схема 4 vs 5) поймали в CI до тега; Vitest unhandled rejection в `move.test.ts` (fake-indexeddb) — шум, не падение.

Состояние дерева: HEAD — `0ccce17c` (main), чистое; стенды — оба на 0.75.0; dist/wynd-desktop.exe 0.5.28, dist/wynd-workshop.exe 0.5.10. Временных файлов нет.
