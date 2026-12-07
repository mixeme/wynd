# Передача 07.12.2026: нативный мост установки Wynd Push и встраивание блока

Продолжение 06.12 (кадры этапов A и B приняты; вечером — «бери следующий шаг»).
Работа шла в worktree `dev/wynd-push-install`, ветка `push-install-bridge`
(от `a5a5d75a`).

## Сделано

- **`PushInstallController` (standard)** — установка Wynd Push из Wynd:
  выпуск GitHub `mixeme/wynd-push` (тег `push-vX.Y.Z`, asset `wynd-push.apk`),
  скачивание с ходом (done/total), SHA-256 из `digest` API или `.sha256`,
  подпись по закреплённому `res/raw/wynd_push_cert.pem` (копия
  `android/wynd-push.cert.pem` форка; сверка с сертификатом APK), пакет
  `mixeme.wynd.push`, версия по схеме `X*1e6+Y*1e3+Z`; установка через
  `PackageInstaller`, результат — `InstallResultReceiver` (`.PUSH_INSTALL_RESULT`),
  продолжение после системного разрешения (`resume` из `MainActivity.onResume`).
- **Мост `__wyndPush`**: операции `installState` / `installStart` /
  `installApply` / `installResume`; `servers()` отдаёт `installedRelease`
  отдельно от debug-доставщика — «не установлено» на экране относится к
  боевому пакету (на планшете с debug-доставщиком блок теперь появляется).
- **Web**: `androidPushInstall*` и тип `AndroidPushInstall` в
  `$lib/android/push.ts`; в «Настройки → Приложение» — `PushInstallBlock`,
  когда release-пакет не установлен: «Установить» запускает проверку выпуска
  и скачивание, готовый файл сразу уходит системному установщику; состояния
  download/verify/permission/cancelled/ошибки маппятся из контроллера;
  опрос моста, остановка при уходе; ссылка «скачать с GitHub» — настоящая
  `<a href>` (в WebView жест открывает браузер; `window.open` без жеста
  может игнорироваться). Справочник `docs/reference/ui-components.md`
  дополнен `PushInstallBlock` (требование сторожа ui-guard).
- **Проверки:** `svelte-check` 0/0; `vitest` push/ui-guard 47/47; ui-guard
  зелёный после правок (импорт `$ui/data/...`, запись в справочнике);
  `compileStandardDebugJavaWithJavac` и `assembleStandardDebug` — BUILD
  SUCCESSFUL; APK 9,4 МБ установлен на OPPO (`mixeme.wynd.debug`).
- **Коммиты:** `91164acf` (нативный контроллер и мост), `3c91f203` (web),
  плюс запись в плане 76.

## Открыто и дальше

1. **Живой прогон установки** — нужен телефон/планшет с входом и без
   release-пакета Wynd Push: **планшет SM-T725** (на нём только
   debug-доставщик; вернуть USB). Сценарий: «Настройки → Приложение» →
   блок «Приложение Wynd Push на телефоне не установлено» → «Установить» →
   скачивание 0.1.5 с ходом → проверка подписи → системный установщик →
   установка `mixeme.wynd.push` → возврат (блок исчезает). Затем негативная
   ветка на OPPO: release-доставщик 0.1.4 установлен — блока нет.
2. **Автовключение после установки** — на доставщике 0.1.7 (доверенная
   активация форка, ветка `per-instance-server`); после слияния и выпуска.
3. `docs/testing/pending-device-checks.md` — при прогоне добавить строку
   «установка из приложения» (сейчас записи нет).

## Решения

- Ставить всегда release-пакет `mixeme.wynd.push`; debug-доставщик
  (`mixeme.wynd.push.debug`) установку не отменяет — поэтому `installedRelease`
  отдельным полем, а не общий `installed`.
- Между проверкой файла и системным установщиком нет отдельного нажатия
  «Установить» — согласовано 06.12; состояние «Передано Android» убрано.
- Ссылка «скачать с GitHub» — настоящий `<a>`, не обработчик: в WebView
  жест открывает браузер.

## Грабли

- Свежий worktree без `web/node_modules` роняет `prepareStartupSync`
  (`node` MODULE_NOT_FOUND) — `npm ci` в `web/` до сборки APK.
- Сторож ui-guard: экран импортирует компоненты только через `$ui/...`
  (не `$lib/components/...`); новый компонент библиотеки обязан быть назван
  в `docs/reference/ui-components.md`.
- OPPO: debug-профиль Wynd без входа — блок установки не проверить без кода
  из письма; позитивный прогон — планшет.
- Пуш Gitea иногда «Failed to authenticate user» — повтор помогает.

## Состояние дерева

- Ветка `push-install-bridge`: `91164acf`, `3c91f203` + коммит плана;
  влита в main этой передачей, worktree удалён.
- OPPO: установлен `mixeme.wynd.debug` (debug-сборка Wynd с новым кодом);
  release-пакеты не тронуты. Экран входа без сессии — вход не выполнялся.
- Temp: `/d/android-env/tmp/oppo-install-1.png`, `oppo-install-2.png` —
  удалить (снимки экрана для проверки, в репозиторий не входят).
- Планшет SM-T725: доставщик 0.1.6-debug (user 10), `push.wynd2.mixfed.ru`
  активен; USB не подключён.