# Передача: Wynd Android — индекс категории

Категория «Wynd Android» (android). Append-only.

## 2026-12-16 — аватары 1024px @ 0.85, обновление ленты/шапки после смены фото круга

Ветка `avatar-unify-1024` (worktree `dev/wynd-avatar-unify`): два коммита:

1. `37c47cff` — fix: лента и шапка после смены фото круга (C239). `onCropDone`/`clearPhoto` в настройках круга вызывали `circle.refresh()` → `loadMeta` → `loadCirclePhotoUrl`, так шапка (`CircleBar`/`CircleLayout`) и лента (`FeedEventCard` событие `circle.avatar_set`) подхватывают новое фото сразу при возврате в круг (путь `/circles/[id]` не меняется, макет не перемонтируется).
2. `6825555b` — avatar: unify to 1024px @ 0.85 quality. `AVATAR_OUTPUT_PX` 512→1024 (`web/src/lib/media/crop.ts`); аудио-обложка quality 0.8→0.85 (`web/src/lib/media/audioTags.ts`); тесты `crop.test.ts` и доку `docs/reference/client-reference.md` обновлены; CHANGELOG `Unreleased` пополнен.

Ворота: `npm ci && npm run check && npm run lint && npm run test` — зелёные (web/media тесты 79/79, сборка OK). Android unit тесты не троганы (код общий web/desktop/android — `media/crop.ts` используется в PWA/desktop/android).

## 2026-12-15 — версия приложения в подвале «О приложении»

Влито в main (коммиты `338c52e4`, `b56638ac`, `ce08371b`, ветка `footer-version`).

Дефект владельца: в Android нигде не видна версия программы. Причина — `UpdateController.status()` отдаёт `version: BuildConfig.APP_VERSION` (`android/version.properties`, сейчас 0.1.27), веб-стор `androidUpdate.version` заполнялся, но ни один экран его не читал; подвал `AboutFooter` печатал только версию интерфейса (`VERSION`, 0.75.0).

Сделано: в подвале после `Wynd 0.75.0` — сегмент «приложение 0.1.27»; у Настольного тем же словом — «приложение 0.5.28». В браузере/PWA подвал прежний. `refresh()` в `update.svelte.ts` принимает версию при `protocol === 1` и без `capabilities.updates`, чтобы fdroid-сборка тоже показывала номер.

Формулировки приняты 15.12 (строчными, «приложение» у обоих клиентов); кадры приняты 15.12 («Принимаем») — `docs/testing/footer-version-2026-12-15/`.

Открыто: живой прогон на устройстве после выпуска — подвал «Настроек» с номером; номер виден со сборкой 0.1.28 и позже.

## Планы категории

См. `docs/plans/android/index.md`. Открытые: 50 (обёртка — проверки этапов 1–2, сквозной показ на realme 8, QR камерой, GPS, запасной FCM), 67 (F-Droid — подача MR после тега с fastlane-метаданными). A28 (пер-входовой сервер уведомлений) — отложено владельцем 07.12, не задача. C238 (адрес с пробелами/заглавными) — план 46. План 83 (только вшитый интерфейс) удалён 17.12 как закрытый: код в main (`067e5b90`), живой прогон 13.12 в реестре §3.а.
EOF
