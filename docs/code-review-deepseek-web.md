# Ревью кода Wynd: веб (Deepseek)

**Срез:** `main@47ab035b`. Категории: «Wynd Сервер», «Wynd Настолный», «Wynd Мастерская». Только чтение исходников `web/src`.

## Находки

### P1. Destroyed-ридер SSE рвёт поток синка, событие теряется

**Место:** `web/src/lib/sync/sync.ts:98-137`. `readSSE` берёт ридер тела потока; при `turn.abort()` в `runSyncLoop` вызывается `reader.releaseLock()` в `finally`, пока `reader.read()` ещё ждёт chunk (без своего таймаута — только сторож тишины 45 с). После `releaseLock()` pending-промис читать уже released reader падает с `InvalidStateError`, исключение вылетает из `finally` в `catch` `runSyncLoop`, и попытка синка считается сорванной — хотя событие могло прийти в тот же момент.

**Сценарий.** Возврат сети из фона → `reconnectSync()` → `turn.abort()` на старой попытке, пока `reader.read()` висит → поток прерывается не по сторожу, а мгновенно; события вこの間 теряются.

**Ожидание.** Не отменять чтение тела резко при отмене, либо перехватывать `InvalidStateError` и не считать его сбоем сети.

**Проверка:** тест: `ReadableStream`, `reader.read()`, в промежутке `reader.releaseLock()` — `read()` rejected с `InvalidStateError`; код `readSSE` не кидает его наружу как сбой синка. Уверенность: высокая (локальный воспроизведён на `ReadableStream` Node).

### P1. «Запись отправлена» анонсируется до фиксации в IndexedDB (race с удалением из очереди)

**Место:** `web/src/lib/queue/queue.ts:467-529, 1048-1087`. `processItem`: `submitQueueItem` → `invalidateCircleSnapshots` → `announcePostSent` → `deleteQueueItem`. Экран круга (`routes/circles/[id]/+page.svelte:400`) подписан на `subscribePostSent` и при получении перечитывает ленту. Если запись ещё не удалена из IndexedDB в момент перечитывания — лента показывает её снова «в очереди» (дублирующая/подвисшая карточка). Обратно, если экран перечитал раньше события потока, `triggerRefetch` не поможет — событие прошло мимо.

**Ожидание.** Уведомление об отправке — после фиксации удаления в IndexedDB и только после перечитывания ленты (или с дедупликацией по `client_id`).

**Проверка:** тест: замокать `apiJson` на медленный ответ, вызвать `processItem`, проверить порядок `deleteQueueItem` vs `postSentListeners`. Уверенность: высокая.

### P2. URL не обновляется при фильтрах поиска в wide-режиме — «Назад» теряет запрос и фильтры

**Место:** `web/src/lib/layouts/SearchPane.svelte:129-133`. При `inPane` (широкий каркас) вызывается `setSearchSource(searchHref(...))`, а не `replaceSearchUrl(...)`. `replaceSearchUrl` пишет адрес в `history.state['sveltekit:metadata'].pageUrl` (SvelteKit 3) и вызывает `recordEntry`, чтобы «Назад» из открытой записи вернулся к поиску с фильтрами. Без этого в wide-режиме адресная строка не меняется при вводе, а `popstate` (`applyUrlChips`) не сработает корректно.

**Сценарий.** Wide-режим, поиск «фото», открыть запись справа, «Назад» → пустой поиск без запроса.

**Проверка:** в wide-режиме задать фильтр, проверить `window.location.href` и `history.state`. Уверенность: высокая (код прямо показывает разрыв).

### P2. `formatPostTime('')` → Invalid Date на экране поиска

**Место:** `web/src/lib/layouts/SearchPane.svelte:234`. `formatPostTime(hit.created_at ?? '')` — если `created_at` отсутствует, `new Date('')` → Invalid Date, на экране «Invalid Date». `formatEntryDate` защищает (`Number.isNaN` → `''`), `formatPostTime` — нет.

**Ожидание.** Защита как в `formatEntryDate`: пустая/невалидная дата → пустая строка.

**Проверка:** тест `formatPostTime('')` → `''`. Уверенность: высокая.

### P3. `initSyncResume` не удаляет мёртвые регистрации `refetchRegistrations` при уходе с круга

**Место:** `web/src/lib/sync/sync.ts:34-416`. `registerRefetch` возвращает `unsubscribe`, но экраны не всегда вызывают её при `onDestroy`. При частых переходах по кругам карта растёт; `refetchScreens()` обходит все регистрации, включая мёртвые круги — лишние перечитывания.

**Ожидание:** при `onDestroy` экрана / `dropCircleReading` вызывать возвращаемую `unsubscribe`. Уверенность: средняя.

### P3. `loadStreetCached` возвращает `undefined` без снимка — экран висит в загрузке навсегда

**Место:** `web/src/lib/circles/circles.ts:438-446`. Если снимка улочки нет (первый запуск, очистка IDB), `loadStreetCached` → `undefined`; без сети — бесконечный `Loading`, нет fallback к пустой улочке.

**Ожидание:** показывать пустую улочку при отсутствии снимка и сети. Уверенность: высокая (явно в коде).

### P3. `loadStreet` игнорирует ошибку `flushStreetOps` — локальные операции раскладки теряются

**Место:** `web/src/lib/circles/circles.ts:413`. `.catch(() => {})` — локальные закрепления/перемещения кругов теряются silently.

**Ожидание:** логировать или отложить сброс повторно. Уверенность: высокая.

### P3. `formatMonthYear`/`groupByMonth` без валидации даты — мусор в сетке дней

**Место:** `web/src/lib/journal/group.ts:8-9`, `web/src/lib/format/time.ts:159-162`. `item.entryDate.slice(0, 7)` без валидации; `formatMonthYear('2026-13-01')` → Invalid Date.

**Ожидание:** защита на входе как в `formatEntryDate`, пропуск битых записей. Уверенность: средняя.

### P3. QR-код через `{@html svg}` без санитизации — теоретический XSS

**Место:** `web/src/lib/components/data/QrCode.svelte:21-36`. `QRCode.toString(text)` из `value`; комментарий утверждает «не ввод человека», но ограничения длины/схемы нет.

**Ожидание:** ограничить `value` (длина, схема) или экранировать перед `{@html}`. Уверенность: средняя.

## Что проверено и хорошо

- `svelte-check`: 0 ошибок, 0 предупреждений.
- Тесты: 1056 passed, 189 файлов — зелёно.
- `replaceSearchUrl` корректно обновляет `sveltekit:metadata.pageUrl` для не-wide режима (известный пункт не вернулся).
- Таймер 160 мс в `CircleLayout` на месте, не возвращен к старому значению.
- `resetSyncState` — одна транзакция IDB на `cursors` + `snapshots`.
- `dropParticipantSession` очищает сессию, курсор, снимки, native-очередь, street memory, поиск — полная очистка при выходе.
- `LiveRead` гарантирует порядок ответов (поздний старый ответ не перезаписывает новый).
- `{@html}` используется только для SVG от `qrcode` и спрайта иконок (не ввод пользователя).
- ARIA/модалки: `a11y/modal.ts` с фокусом, Tab, Escape, стек оверлеев — хорошо.
- `canResendCode`/`retryUntil` — корректная обработка rate limit на входе.

## Границы

- Проектный просмотр с выборочным углублением; не все 131 маршрут и все 200+ файлов прочитаны построчно.
- Android, Go-бэкенд, Wails, Мастерская, Подпись вне охвата.
- Визуальная проверка рендеров не выполнялась.
