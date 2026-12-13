# 83 — Android: только вшитый интерфейс

**Тип:** перестроение оболочки Android (зеркало плана 66 ф9 для Настольного).
**Статус:** план принят владельцем 10.12 в чате; код и проверки — в работе.
**Обновлено:** 2026-12-10.
**Экран / макет:** «Настройки → Приложение», экран «Сервер интерфейса».
**Площадка:** Android (обе сборки: стандартная и F-Droid).

## Слова владельца (10.12)

> «Android переход на только вшитый интерфейс.»

## Что сейчас

В Android два независимых слоя:

1. **Источник данных** — выбранный сервер, с которого клиент берёт API,
   медиа и события. Список серверов, вход, экран старта оболочки. Остаются.
2. **Источник страниц** — откуда берётся сам клиент: вшитый из APK
   (`embedded`) или страницы с сервера (`server`). Переключается в
   «Настройки → Приложение → Сменить источник интерфейса». **Снимается.**

Вшитый включён по умолчанию с 28.11 (решение владельца, 0.1.12). Серверный
режим остался как откат. В Настольном серверный режим снят 08.12 (план 66
ф9): в окне только вшитый клиент, экран источника удалён.

## Что меняется

### Android (Java)

- **`InterfaceCatalog`**: убрать `source()`, `selectEmbedded()`,
  `normalizeSource()` и поле `source` из JSON. `select(origin)` **остаётся**,
  но теперь только меняет выбранный сервер данных (без `source`). Файл
  `interface-servers.json` остаётся с `version`, `selected`, `servers`.
  Старые файлы с полем `source` читаются, поле снимается при чтении (не
  ломать запуск).
- **`InterfaceBridge`**: убрать операцию `embedded` (возврат к вшитым
  страницам). `select` остаётся — это смена сервера данных, за ней идёт сброс
  SW (`markSourceSwitch`/`restartInterface`). `list`, `preview`, `add`,
  `remove`, `startup` остаются.
- **`MainActivity`**: `embedded` решается без `catalog.source()`:
  `!local && BuildConfig.EMBEDDED_UI`. **`markSourceSwitch` /
  `sourceSwitchPending` / `clearSourceSwitchReset` остаются** — они сбрасывают
  service worker при смене *сервера данных* (старый SW кэшировал страницы
  прежнего сервера). `showStartup`, `showInterface`, `interfaceSwitchBlocked`,
  `embeddedNeedsReset`, `markEmbeddedReset`, `restartInterface` — остаются.
- **`InterfaceServer`**: остаётся — нужен для проверки сервера при добавлении
  и во входе (StartupBridge).
- **`build.gradle`**: сборочный флаг `wyndEmbeddedUi` / `EMBEDDED_UI` — это
  «вшит ли клиент в APK», не выбор источника в рантайме. **Не трогаем**:
  он по-прежнему решает, паковать ли клиент в сборку. Серверный режим
  (выбор источника страниц в рантайме) снят на уровне каталога и моста.

### Web-клиент

- **`$lib/android/interfaces.ts`**: убрать `selectEmbeddedInterface`,
  `canChooseServer`, тип `InterfaceSource`; поле `source` из типа
  `InterfaceCatalog` и валидатора. `selectInterface` остаётся — теперь он
  **только меняет источник данных** (какой сервер), страницы всегда вшитые.
  `openStartupScreen`, `loadInterfaces`, `previewInterface`, `addInterface`,
  `removeInterface` — остаются.
- **`routes/settings/app/interface/+page.svelte`**: экран остаётся как выбор
  **источника данных** (заголовок и тексты — «Сервер данных», без слова
  «интерфейс»). Убрать блок переключения страниц: строку «Встроенный» и
  ветку `data.source`, `chooseEmbedded`. Нажатие на сервер из списка меняет
  источник данных, оставаясь на вшитых страницах.
- **`routes/settings/app/+page.svelte`**: переименовать строку «Сменить
  источник интерфейса» → «Сменить сервер данных»; убрать
  `loadInterfaceSource`, `androidSource`; `embeddedUI` —
  `desktop?.embedded === true || androidInterfacesAvailable()` (в Android
  вшитый всегда).
- **`routes/+page.svelte`** (вход): `openStartupScreen` остаётся — «Назад к
  вводу адреса» не про источник страниц.

## Не меняется

- Источник данных: список серверов, вход, экран старта, смена сервера данных.
- Самообновление APK, уведомления, push.
- `EMBEDDED_UI` в `build.gradle` — клиент вшит в каждую сборку.

## Файлы

| Путь | Что |
|---|---|
| `android/.../InterfaceCatalog.java` | убрать `source`/`select`/`selectEmbedded`/`normalizeSource` |
| `android/.../InterfaceBridge.java` | убрать операции `select`/`embedded` |
| `android/.../MainActivity.java` | убрать `markSourceSwitch`/`sourceSwitchPending`/`clearSourceSwitchReset`; `embedded` без `source()` |
| `android/.../InterfaceCatalogTest.java` | убрать тесты источника страниц |
| `web/src/lib/android/interfaces.ts` + тест | убрать `selectInterface`/`selectEmbeddedInterface`/`canChooseServer`/`InterfaceSource` |
| `web/src/routes/settings/app/interface/+page.svelte` | удалить экран |
| `web/src/routes/settings/app/+page.svelte` | убрать строку и `androidSource` |
| `docs/reference/android-reference.md` | источник страниц снят |
| `docs/plans/50-android-wrapper.plan.md` | статус: только вшитый |

## Ворота

- `scripts\test-android.bat` (unit-тесты), `npm run check:ui`, `npm run check`,
  `npm test`, `npm run build`.
- Живой прогон на устройстве (реестр §3.а): вшитый открывается, смена сервера
  данных работает, «Назад к вводу адреса» работает, экрана источника нет.
  **13.12, realme RMX3085 (Android 13), 0.1.26 — пройдено частично:** вшитый
  открывается (футер «Wynd 0.74.0»), экрана источника нет, «Назад к вводу
  адреса» работает; смена сервера данных не проверяема (на телефоне один
  сервер). Прогон прерван ошибочным тапом (сброшена сессия realme, вход
  восстанавливает владелец). Протокол:
  [live-2026-12-13-realme](../testing/live-2026-12-13-realme/README.md).

## Открытый вопрос

Старые файлы `interface-servers.json` с `"source":"server"`: после правки
клиент всегда открывает вшитый, даже если раньше был выбран серверный.
Приёмлемо — серверный режим снимается сознательно, как в Настольном.
