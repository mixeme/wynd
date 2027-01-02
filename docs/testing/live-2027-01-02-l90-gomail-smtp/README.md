# План 90 (L90-1…L90-3): перевод на готовые библиотеки — проверки и живое письмо SMTP

Дата: 2027-01-02. Категория: Wynd Сервер. Ветка `l90-libs` (от `52c96b49`), влита в `main` (коммиты `df775125`, `4b16b44c` и коммит L90-3 в конце этой ветки).

## Что изменено

- **L90-1 (`df775125`)** — `web/src/lib/sha256.ts`: потоковый SHA-256 переведён на `sha256.create()` из уже прямой зависимости `@noble/hashes/sha2.js`. Сохранены `createSha256`/`Sha256Stream` (`update`/`digest`/`hex`), `sha256Hex`, `sha256()` и быстрый путь `crypto.subtle` до прежнего порога (8 МБ). Новых пакетов не добавлено.
- **L90-2 (`4b16b44c`)** — `web/src/lib/media/mp4date.ts`: ручной обход `moov`/`mvhd` заменён на ленивый `await import('mediabunny')` (`Input` + `BlobSource`, `ALL_FORMATS`, `creationTime` из `getMetadataTags()`, `dispose()` в `finally`, любые ошибки/не-Date/NaN → `undefined`). Фильтр `readVideoDate` (не 0, не раньше 2000 года, не позже `now + 1 сутки`, `captured_at` ISO и локальный день `entry_date`) без изменений. Фикстуры `mp4date.test.ts` дописаны до валидного тела `mvhd` v0/v1 (валидный `timescale=1000`, матрица, `ftyp`); все прежние проверки тестов сохранены.
- **L90-3** — `internal/mail` переведён на `github.com/wneessen/go-mail v0.8.1` (MIT):
  - транспорт `DialToSMTPClientWithContext` + `SendWithSMTPClient` + `Quit` вместо замороженного `net/smtp`; `Probe` проходит тот же dialer и делает `Quit` без отправки;
  - порт 465 (`useImplicitTLS`): наш `WithDialContextFunc` делает TCP-connect через прежний подменяемый в тестах `s.dial` и сразу `tls.Client` + `HandshakeContext` (сбои помечаются `stageError` с `ReasonDial` / `ReasonTLS`), плюс `gomail.WithSSL()` и `TLSMandatory` (go-mail видит `*tls.Conn`, `c.tls` не запрашивает повторный STARTTLS, `PlainAuth` видит `server.TLS == true`);
  - не-465: `TLSMandatory` для внешних хостов (SEC-5), `TLSOpportunistic` для `isLoopbackHost`; пустой `Username` — AUTH не выполняется; непустой — `WithUsername`/`WithPassword`/`WithOpportunisticSMTPAuth(SMTPAuthPlain, SMTPAuthLogin)` (go-mail поддерживает и PLAIN, и штатный LOGIN, поэтому ручной `login.go` удалён);
  - пять кодов `SendError.Reason` сохранены через `classifyDialError`: `stageError` → его код; `does not support STARTTLS` → `starttls_required` с текстом `STARTTLS required by <addr>: ...`; `ErrPlainAuthNotSupported`/`ErrLoginAuthNotSupported`/`ErrNoSupportedAuthDiscovered`/`"SMTP AUTH"` → `auth`; record/cert/x509/`tls:`/`STARTTLS` → `tls`; остальное и сбои `Send`/`Quit` → `protocol`. Те же коды отдаёт `Probe`;
  - MIME через `gomail.NewMsg(CharsetUTF8, EncodingQP, WithNoDefaultUserAgent())`: `From` и `EnvelopeFrom` заданы отдельно (`EnvelopeFrom` в заголовки MIME не пишется — проверено по исходникам go-mail `GetSender`/`addrHeader`), `To` выводится адресом получателя, `Subject` — через `encodeHeader(headerSafe(...))` (preformatted, без двойного кодирования), `Auto-Submitted: auto-generated` неизменен. Части `text/plain` и `text/html` — `quoted-printable`, вход нормализуется к LF, что убирает прежний `\r\r\n` при CRLF-входе. `htmlBody`, `serverLabel`, `withSenderName`, `formatAddressHeader`, `headerSafe` не менялись. Изменение формы: `To:` пишется go-mail как `To: <адрес>` (допустимо условием плана). В `licenses` и `THIRD_PARTY_LICENSES.txt` добавлена лицензия go-mail (файл лицензий пересобран: 72 npm + 26 Go).

## Ворота

Прогон в `dev/l90-libs` (сборки окон `scripts\build-desktop.bat` и `scripts\build-workshop.bat`, затем полный `scripts\test.bat`) — **все шаги зелёные**:
- `web` check (`svelte-check`), `check:ui`, `check:desktop-embed`, `check:workshop-embed`, `lint`, полный `vitest` (включая переписанные `mp4date`/`sha256` тесты, очереди, журнал и `licenses.test.ts`), `vite build` — зелёные;
- `go vet ./...`, полный `go test ./...` (все пакеты `cmd/*` и `internal/*`, включая `internal/mail`, `internal/auth`, `internal/api` и `internal/workshop`) — `ok`, `go build ./cmd/wynd` — OK;
- desktop gate (`test-desktop.bat`): фронтенды Мастерской, Подписи и оболочки, tagged `go vet`/`go test` и три production-сборки окон — `[desktop] OK`, `[test] OK`.
- После `test.bat` в `classifyDialError` добавлена одна ветка `errors.Is(err, gomail.ErrNoSupportedAuthDiscovered)` (покрытие случая AUTH CRAM-MD5-only на стороне библиотеки кода `auth`); после неё перепроверены `go vet ./...`, `go test ./internal/mail` и `go test ./internal/auth` — зелёные.

Обновлены маркеры вшитого интерфейса `cmd/wynd-desktop/embedded-interface.json` и `cmd/wynd-workshop/embedded-interface.json` (пересобраны сборками окон). Изменения UI в плане не требуются и не делались — вёрстка и тексты писем прежние.

## Живая проверка письма на `wynd2` (2027-01-02)

По `docs/regulations/live-checks.md`. Стенд `wynd2` — выделенный тестовый; SMTP там уже был настроен на рабочий релей (`selfpost.mixfed.ru:465`, implicit TLS). Базовая версия до прогона — `0.79.0` (`code_delivery: mail`), контрольное письмо до смены бинаря найдено в IMAP (UID 186).

Шаги и факты:
1. Из итогового дерева собран Linux amd64 бинарь (`CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build ./cmd/wynd`), SHA-256: `b25dcb99af1fd89c3e45e57132b4d8a5eca1ef037eb08d2e1490a71c3d1da975`. После прогона повторная сборка из того же дерева дала тот же SHA-256 побайтово.
2. На `wynd2` бинарь скопирован через `docker cp` в остановленный контейнер `wynd-wynd-1` в `/usr/local/bin/wynd` (режим `0755` перенесён с файла хоста; внутри контейнера процесс `docker exec` идёт под пользователем `wynd` и не может делать `chmod`). Контейнер запущен, перешёл в `healthy`, `GET /api/v1/instance` — `version: 0.79.0`, `sha256sum /usr/local/bin/wynd` внутри контейнера совпал с `b25dcb99…75`.
3. Через API панели администратора выполнен `POST /api/v1/admin/login` и `POST /api/v1/admin/smtp/test` на тестовый почтовый ящик → `{"status":"ok"}`. После проверки выполнен выход `POST /api/v1/admin/logout`.
4. Письмо найдено в IMAP по UID больше начального (UID 186 → новое **UID 187**):
   - Subject: `Проверка почты Wynd` (UTF-8, разобран `email.header`);
   - `Auto-Submitted: auto-generated`;
   - `Date`: `Sat, 02 Jan 2027 18:08:09 +0000`, `Message-ID`: `<p6iZnWE3IMxMv3kNe_10Pr@902a4384aff4>`;
   - `Content-Type`: `multipart/alternative`, boundary hex-строкой сборки go-mail (`968ad12d…56a3`) — прежний префикс `wynd-` у boundary заменён библиотечным форматом (план разрешает);
   - в сырых байтах письма нет `\r\r\n`; декодированная quoted-printable текстовая часть в точности равна `Это проверочное письмо от сервера Wynd.`.
5. Стенд возвращён к штатному бинарю: `cd /opt/wynd && docker compose up -d --force-recreate wynd` (учтён `COMPOSE_FILE=compose.yaml:push.yaml` из `.env`). После пересоздания контейнер `healthy`, версия `0.79.0`, SHA-256 `/usr/local/bin/wynd` вернулись к исходному `d2e3237bf4ea5d93a3d152ca30e75e1588b94e5856c19ea8db8806c6c3c21db1`. Временный `/tmp/wynd-l90` на стенде удалён. ID соседних контейнеров `wynd-caddy-1` и `wynd-push-1` до и после прогона не изменились.

Адреса ящиков, пароли и токены в протоколе намеренно не приводятся (источник — `myenv`).
