# Архитектура

Как устроен Wynd: из каких частей, как они связаны и почему именно так. Подробные решения по темам — в справочниках [сервера](reference/server-reference.md), [клиента](reference/client-reference.md) и [библиотеки интерфейса](reference/ui-components.md). История выбора стека и отвергнутые альтернативы — [docs/stack.html](stack.html). Образ продукта — [docs/wynd.html](wynd.html).

## Коротко

Один бинарник Go отдаёт API и клиент. Клиент — SvelteKit SPA, вшитый в бинарник через `go:embed`, ставится на телефон как PWA. Те же экраны открываются в обёртках Android и Настольного ([план 50](plans/50-android-wrapper.plan.md), [план 66](plans/66-desktop-functions.plan.md)); интерфейс идёт с сервера или вшит в оболочку. Данные — один файл SQLite и каталог файлов рядом. Инстанс рассчитан на домашний масштаб: несколько человек и их круги, а не SaaS.

## Принципы

Три ограничения, которые определили стек:

| Ограничение | Откуда | Что отсекает |
|---|---|---|
| Один технарь ставит для всех | Сервер поднимает один человек для своих | Микросервисы, отдельный деплой фронтенда, Matrix |
| Офлайн и несколько серверов на клиенте | Круги живут на разных серверах, писать можно без сети | Чистый SSR без JS, нативные клиенты под каждую платформу |
| Сервер не трогает медиа | Дешёвый VPS или домашний диск | ffmpeg на сервере, очереди перекодирования |

Отсюда сознательные отказы:

- **Без сквозного шифрования.** Даёт серверный поиск, дешёвую синхронизацию и тонкий клиент. Цена — администратор сервера может прочитать всё ([SECURITY.md](SECURITY.md)).
- **Без федерации.** Круг живёт на одном сервере, серверы друг о друге не знают. Круги с разных серверов собирает клиент.
- **Сжатие на клиенте.** Фото и видео сжимает телефон, оригиналы не покидают устройство. Сервер хранит байты как есть.
- **Глобальные идентификаторы** (UUID v7) с самого начала — чтобы перенос круга между серверами не требовал перенумерации.

## Не планируется

Отвергнуто насовсем, а не отложено. Отложенное — в [плане 46](plans/46-open-questions-and-debt.plan.md).

| Что | Почему |
|---|---|
| Сквозное шифрование | Убивает серверный поиск и превью, ключ не из чего вывести при входе по коду ([SECURITY.md](SECURITY.md)) |
| Федерация, ActivityPub | Серверы не знают друг о друге — это свойство продукта; круги собирает клиент |
| Нативные клиенты с собственным интерфейсом | Двойная разработка всех экранов; PWA достаточно. Для Android позже сделана тонкая обёртка ради фона, камеры и пушей, а не второй интерфейс ([план 50](plans/50-android-wrapper.plan.md)) |
| PostgreSQL | Домашний масштаб, один процесс — SQLite хватает |
| Перекодирование медиа на сервере | Нагрузка на дешёвый VPS; сжимает телефон |
| Шифрование секретов в базе | Ключ пришлось бы хранить рядом с базой |

Почему отвергнуто остальное (GraphQL, React, Tailwind, сторонний роутер и другое) — [docs/stack.html](stack.html), «Отвергнутые альтернативы».

## Общая схема

```mermaid
flowchart LR
  subgraph phone [Устройство участника]
    PWA["PWA: SvelteKit SPA"]
    IDB[(IndexedDB)]
    SW[Service Worker]
  end
  Proxy["Обратный прокси, TLS"]
  subgraph host [Сервер]
    Bin["wynd: API + статика клиента"]
    DB[(wynd.db, SQLite WAL)]
    Blobs[blobs/]
  end
  SMTP[SMTP-релей]
  PushSvc["Сервисы Web Push: Apple, Google, Mozilla"]
  Other["Другой сервер Wynd"]

  PWA --> IDB
  PWA --> SW
  PWA -->|"REST, SSE"| Proxy --> Bin
  PWA -->|"REST, SSE"| Other
  Bin --> DB
  Bin --> Blobs
  Bin -->|"код входа"| SMTP
  Bin -->|"сигнал без текста"| PushSvc --> SW
```

Администратор ходит в ту же программу: панель `/admin` — второй layout того же клиента.

## Репозиторий

```text
wynd/
├── VERSION              # единый номер версии сервера и web-клиента
├── cmd/
│   ├── wynd/            # сервер: main(), wynd backup, wynd admin-password
│   ├── wynd-desktop/    # окно «Wynd Настольный» (Wails v3)
│   ├── wynd-workshop/   # окно «Wynd Мастерская» (Wails v3)
│   ├── wynd-signer/     # окно «Wynd Подпись» (Wails v3)
│   └── workshop-sign/   # CLI подписи выпусков (общий internal/signing)
├── internal/            # пакеты сервера — по одному на предмет (карта ниже)
├── web/                 # SvelteKit: клиент и панель; web/dist → go:embed
│   ├── src/lib/         # ядро (api, sync, idb, queue, media, push …) и Wynd UI
│   └── src/routes/
├── android/             # APK: редакции standard и fdroid, вшитый клиент
├── deploy/              # install.sh, systemd, Docker, Caddy, шаблоны прокси
├── scripts/             # сборка, тесты, локальный запуск (Windows и Unix)
├── assets/              # знак, лок, иконки
├── .gitea/              # CI Gitea
├── .github/             # зеркало: сборки сервера, окон, Android и образа
└── docs/                # образ продукта, справочники, аудиты, планы
```

Компонент → точка входа → сборка → проверки:

| Компонент | Точка входа | Сборка | Проверки |
| --- | --- | --- | --- |
| Сервер и PWA | `cmd/wynd`, `web/` | `scripts\build.bat` (vite → `go:embed`) | `scripts\test.bat`: web `check`, `check:ui`, `lint`, `test`, `build`; `go vet ./...`, `go test ./...` |
| Настольное окно | `cmd/wynd-desktop` | `scripts\build-desktop.bat` | `scripts\test-desktop.bat`: frontend + Go с тегом `desktop` |
| Мастерская | `cmd/wynd-workshop` | `scripts\build-workshop.bat`; Linux — `scripts/build-workshop-linux.sh` | те же ворота: frontend `test`/`check`/`build`, Go `-tags desktop` |
| Подпись | `cmd/wynd-signer`, `cmd/workshop-sign` | `scripts\build-signer.bat` | `scripts\test-desktop.bat`, `TestSignerBuildInfoVersion` |
| Android APK | `android/` | `scripts\build-android.ps1` (Gradle, редакции `standard`/`fdroid`) | JVM-тесты Gradle; живые проверки — `docs/testing/pending-device-checks.md` |
| Wynd Push | отдельный репозиторий | вне этого дерева | план 76 |

Идентификаторы и поля API — на английском (`circle_id`, не `krug_id`). Тексты интерфейса, документация, сообщения коммитов и большая часть комментариев — на русском.

## Сервер

Один процесс: HTTP на `:7676`, планировщик суточной рутины и команды обслуживания (`wynd backup`, `wynd admin-password`). Пакеты `internal/` — по одному на предмет:

```mermaid
flowchart TB
  subgraph bin [cmd/wynd]
    HTTP["net/http :7676"]
    Sched[планировщик]
    CLI["wynd backup, admin-password"]
  end
  subgraph domain [internal]
    API[api]
    Auth[auth]
    Chron[chronicle]
    Search[search]
    Store[store]
    Blob[blob]
    Mail[mail]
    Push[push]
    Jobs[jobs]
    Check[check]
    Archive[archive]
    Config[config]
    Backup[backup]
  end
  HTTP --> API
  Sched --> Jobs
  CLI --> Backup
  CLI --> Auth
  API --> Auth
  API --> Chron
  API --> Search
  API --> Blob
  API --> Mail
  API --> Push
  API --> Check
  API --> Archive
  API --> Config
  Auth --> Chron
  Auth --> Blob
  Mail --> Auth
  Search --> Chron
  Archive --> Chron
  Archive --> Blob
  Blob --> Check
  Jobs --> Auth
  Jobs --> Chron
  Jobs --> Blob
  Jobs --> Mail
  Jobs --> Push
  Chron --> Store
  Auth --> Store
  Blob --> Store
  Mail --> Store
  Push --> Store
  Store --> SQLite[(wynd.db)]
  Blob --> FS[blobs/]
  Config --> Cfg[config.json]
  Backup --> SQLite
  Backup --> FS
  Backup --> Cfg
```

Стрелка — импорт Go (`go list -f '{{.Imports}}'`). Не показаны листовые пакеты, которые импортируют многие: `xtime` (метки времени), `uid` (UUID v7), `version`, `proxy` (таймаут прокси для сниппетов и проверки). `backup` не ходит через `store`: он открывает `wynd.db` сам и снимает копию `VACUUM INTO`, рядом кладёт `config.json`, `keys/` и блобы.

- **HTTP.** `net/http` с методами в шаблонах `ServeMux`, без стороннего роутера. REST + JSON под `/api/v1`. OpenAPI-спеки в `internal/api` — оглавление маршрутов, а не контракт: тесты сверяют с роутером только список маршрутов.
- **Хроника.** Каждое действие — событие в таблице `events` с растущим `seq`, записанное в одной транзакции с проекцией (записи, комментарии, дни, участники). Проверки прав — в `internal/chronicle`.
- **Снимки.** Экран круга (лента, дни, сетка, карта) читает готовый снимок текущего состояния с учётом отрезка видимости участника; клиент хронику не проигрывает.
- **Хранилище.** SQLite в режиме WAL — единственный драйвер. Миграции только вверх, применяются при старте. Файлы вложений — в `blobs/`, сервер их не перекодирует. Раскладка каталога данных — в [руководстве оператора](OPERATOR.md).
- **Суточная рутина.** Уборка брошенных загрузок, осиротевших файлов, пустых учёток, истёкших приглашений, сессий и кодов. Пропущенный запуск догоняется. Все шаги — в [справочнике сервера](reference/server-reference.md), «Хранилище».

## Синхронизация

1. Участник пишет: `POST` на сервер круга. Сервер пишет событие и проекцию одной транзакцией.
2. Клиент держит поток `GET /api/v1/sync` (SSE) с курсором — номером последнего события. Сервер раз в 2 секунды опрашивает журнал и досылает события после курсора.
3. Событие не несёт данных для экрана — оно говорит, что снимок устарел. Клиент заново читает снимок.
4. Без сети запись ложится в очередь IndexedDB и отправляется позже; повтор безопасен — сервер узнаёт запись по `client_id`.

Первый кадр потока несёт `max_seq`: если курсор клиента больше, сервер восстановлен из бэкапа, и клиент сбрасывает курсор и снимки сам.

## Клиент

```mermaid
flowchart TB
  subgraph spa [web SvelteKit SPA]
    Routes["routes / и /admin"]
    Layouts["lib/layouts"]
    UI["Wynd UI ($ui)"]
    Kernel["api sync idb queue media"]
  end
  subgraph device [Устройство]
    IDB[(IndexedDB wynd)]
    SW[Service Worker]
  end
  subgraph instances [Инстансы]
    S1["Сервер A :7676"]
    S2[Сервер B]
  end
  Routes --> Layouts --> UI
  Routes --> Kernel
  Kernel --> IDB
  Kernel --> SW
  Kernel -->|"GET snapshot POST Bearer"| S1
  Kernel -->|"SSE cursor invalidate"| S1
  Kernel -->|"веер, серверы не знают друг о друге"| S2
```

Страницы не содержат `fetch` — только ядро, layout и компоненты.

- **PWA.** Service worker (`@vite-pwa/sveltekit`) кэширует оболочку; установка на экран телефона. Отдельного интерфейса у обёрток нет: Android и Настольный показывают тот же клиент — с сервера или вшитый.
- **Несколько серверов.** Круги с разных серверов клиент собирает сам: у каждого сервера своя сессия, свой поток и своя группа в очереди. Серверы друг о друге не знают.
- **IndexedDB.** Снимки, очередь, сессии — на устройстве. Закрепления и группы кругов — у учётки на каждом сервере (группы складываются по названию на устройстве); устройство держит свёрнутость групп, только что заведённую пустую группу и изменения раскладки, которых молчащий сервер ещё не принял.
- **Медиа.** Фото — Canvas в WebP или JPEG, видео — WebCodecs через `mediabunny`, до загрузки. Оригиналы остаются на телефоне.
- **Интерфейс.** Своя библиотека Wynd UI на токенах из макетов; поведение оверлеев — Bits UI. Экран собирается только из `$ui` и `$lib/layouts` — это проверяет `npm run check:ui`.

## Почта и пуши

- **Почта** — внешний SMTP-релей: только коды входа. На loopback без релея код пишется в журнал сервера.
- **Пуши** — Web Push с ключами VAPID, генерируются на инстанс. Уведомление сигнальное: круг, тип события и имя круга заголовком, без текста журнала; текст клиент рисует после синхронизации. Тело шифруется ключом подписки (RFC 8291), сервис доставки его не читает. В приложении Android — UnifiedPush: сервер отправляет то же сигнальное уведомление через выбранного доставщика.

## Развёртывание

Бинарник статический (`CGO_ENABLED=0`). Два пути: `deploy/install.sh` (systemd, по желанию Caddy) и Docker Compose. TLS держит обратный прокси; шаблоны Apache, nginx и Traefik — в `deploy/proxy/`. Без HTTPS не работают service worker, пуши и камера. Шаги — в [руководстве оператора](OPERATOR.md).
