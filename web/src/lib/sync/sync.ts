import { ApiError, apiFetch, isPaymentRequired, normalizeOrigin } from '$lib/api/client';
import { dropParticipantSession, isSessionRejected } from '$lib/session/session.svelte';
import { getCursor, getSession, listSessions, putCursor, resetSyncState } from '$lib/idb/db';
import { drainQueueFor } from '$lib/queue/queue';
import { isTransportError } from '$lib/queue/transport';
import { forgetServer, reportServerSilent, reportServerUp } from '$lib/session/connection.svelte';
import { notifyFromSignal } from '$lib/desktop/notify';
import { triggerPayRefetch } from '$lib/pay/pay';

export interface SyncEvent {
	seq: number;
	id: string;
	circle_id: string;
	type: string;
	is_service: boolean;
	actor_name: string;
	summary: string;
	created_at: string;
	payload: unknown;
	actor_identity_id?: string;
	target_id?: string;
}

export interface RefetchRegistration {
	origin: string;
	circleId?: string;
	refetch: () => void | Promise<void>;
}

const streams = new Map<string, AbortController>();
/** Прервать текущую попытку потока и начать новую без паузы. */
const kicks = new Map<string, () => void>();
const refetchRegistrations: RefetchRegistration[] = [];

const RETRY_BASE_MS = 5000;
const RETRY_MAX_MS = 60000;
/**
 * Сторож тишины: сервер шлёт комментарный кадр раз в 15 с, поэтому пауза
 * длиннее 45 с означает мёртвое соединение. Без него тихо умерший TCP оставлял
 * клиента «подключённым», и приложение не обновлялось до перезагрузки (API-3).
 */
const WATCHDOG_MS = 45000;

/**
 * Сколько ждать заголовки ответа потока: сервер отдаёт их сразу, и ожидание
 * дольше — зависшее на «разогреве» соединение. Без таймаута такой запрос
 * стоял сам и держал паузу между попытками (план 46, C77). Тело потока
 * после заголовков ждёт свой сторож тишины.
 */
const CONNECT_TIMEOUT_MS = 30_000;

/**
 * Отмена по таймауту соединения. Имя `TimeoutError` отличает её от ручной
 * отмены (`AbortError`), чтобы попытка считалась сбоем сети, а не «кто-то
 * отменил» (isTransportError, план 46, C77).
 */
function connectTimeoutError(): DOMException {
	return new DOMException('sync: нет ответа на запрос потока', 'TimeoutError');
}

/** Гоняет запрос потока с таймаутом соединения; при просрочке отменяет запрос. */
function withConnectTimeout(fetching: Promise<Response>, onExpire: () => void): Promise<Response> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const expired = new Promise<never>((_, reject) => {
		timer = setTimeout(() => {
			onExpire();
			reject(connectTimeoutError());
		}, CONNECT_TIMEOUT_MS);
	});
	return Promise.race([fetching, expired]).finally(() => clearTimeout(timer));
}

/** Пауза перед повтором: min(5 с · 2^n, 60 с) с джиттером ±20 %. */
export function retryDelayMs(attempt: number, random: () => number = Math.random): number {
	const capped = Math.min(RETRY_BASE_MS * 2 ** Math.max(0, attempt), RETRY_MAX_MS);
	const jitter = 1 + (random() * 0.4 - 0.2);
	return Math.round(capped * jitter);
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal.aborted) {
			reject(signal.reason);
			return;
		}
		const timer = setTimeout(resolve, ms);
		signal.addEventListener(
			'abort',
			() => {
				clearTimeout(timer);
				reject(signal.reason);
			},
			{ once: true }
		);
	});
}

async function readSSE(
	body: ReadableStream<Uint8Array>,
	signal: AbortSignal,
	onData: (data: string) => void | Promise<void>
): Promise<void> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = '';

	try {
		while (!signal.aborted) {
			// read() без таймаута ждёт вечно, если TCP умер молча, поэтому
			// чтение и сторож тишины идут наперегонки.
			let watchdog: ReturnType<typeof setTimeout> | undefined;
			const silence = new Promise<'silence'>((resolve) => {
				watchdog = setTimeout(() => resolve('silence'), WATCHDOG_MS);
			});
			let chunk: ReadableStreamReadResult<Uint8Array> | 'silence';
			try {
				chunk = await Promise.race([reader.read(), silence]);
			} catch (err) {
				if (err instanceof DOMException && err.name === 'InvalidStateError') {
					// Поток был отменён внешне (turn.abort() во время чтения):
					// не считать сбоем сети, следующий запуск откроет новый поток.
					return;
				}
				throw err;
			} finally {
				clearTimeout(watchdog);
			}
			if (chunk === 'silence') {
				throw new Error('sync: поток молчит дольше сторожа');
			}
			const { done, value } = chunk;
			if (done) break;
			buffer += decoder.decode(value, { stream: true });

			const parsed = takeSSEDataEvents(buffer);
			buffer = parsed.rest;
			for (const data of parsed.events) {
				await onData(data);
			}
		}
	} finally {
		reader.releaseLock();
	}
}

/**
 * Разбор потока по спецификации SSE: разделитель кадров — пустая строка в любом
 * из видов (LF, CRLF, CR), пробел после «data:» необязателен, несколько строк
 * `data` склеиваются переводом строки. Комментарные кадры (`:`) и блоки без
 * `data` событиями не считаются (API-3).
 */
export function takeSSEDataEvents(buffer: string): { events: string[]; rest: string } {
	const events: string[] = [];
	const separator = /\r\n\r\n|\n\n|\r\r/;
	let rest = buffer;
	for (;;) {
		const match = separator.exec(rest);
		if (!match) break;
		const block = rest.slice(0, match.index);
		rest = rest.slice(match.index + match[0].length);
		const parts: string[] = [];
		for (const line of block.split(/\r\n|\n|\r/)) {
			if (!line.startsWith('data:')) continue;
			const value = line.slice(5);
			parts.push(value.startsWith(' ') ? value.slice(1) : value);
		}
		if (parts.length > 0) events.push(parts.join('\n'));
	}
	return { events, rest };
}

function triggerRefetch(origin: string, circleId: string): void {
	const normalized = normalizeOrigin(origin);
	for (const reg of refetchRegistrations) {
		if (normalizeOrigin(reg.origin) !== normalized) continue;
		if (reg.circleId && reg.circleId !== circleId) continue;
		void reg.refetch();
	}
}

function triggerRefetchAll(origin: string): void {
	const normalized = normalizeOrigin(origin);
	for (const reg of refetchRegistrations) {
		if (normalizeOrigin(reg.origin) === normalized) void reg.refetch();
	}
}

/**
 * Первый кадр потока — `{"max_seq": N}`. Курсор больше N значит, что сервер
 * восстановлен из бэкапа и наши номера событий из прежней жизни: сервер уже
 * считает всё до N увиденным, а здесь сбрасываются курсор и снимки, чтобы
 * экраны перечитали состояние (план 42, BKP-3). Курсор и кэш сбрасываются
 * одной транзакцией: иначе закрытие PWA между двумя записями оставляет новый
 * курсор при старом кэше (аудит 2026-11-29, № 5).
 */
async function handleHello(origin: string, maxSeq: number): Promise<void> {
	const cursor = (await getCursor(origin))?.seq ?? 0;
	if (cursor <= maxSeq) return;
	await resetSyncState(origin, maxSeq);
	triggerRefetchAll(origin);
}

/** Разбирает кадр `data:` потока sync: событие хроники или приветствие `max_seq`. */
export async function handleSyncFrame(origin: string, raw: string): Promise<void> {
	let event: Partial<SyncEvent> & { max_seq?: number; street?: boolean };
	try {
		event = JSON.parse(raw) as typeof event;
	} catch {
		return;
	}
	if (typeof event.seq !== 'number') {
		if (typeof event.max_seq === 'number') await handleHello(origin, event.max_seq);
		// Кадр street: список кругов сменился без событий своих кругов (позвали
		// в новый круг) — перечитывают экраны без круга, то есть список.
		if (event.street) {
			triggerRefetch(origin, '');
		}
		// Кадр notify — живой сигнал уведомления (план 66): решение принял
		// сервер тем же правилом, что для пуша; окно показывает toast, когда
		// интерфейса не видно. В браузере моста нет — кадр молча пропускается.
		if (typeof event.circle_id === 'string' && typeof event.type === 'string') {
			// Сигнал подписки — решение по заявке (C165): шлюз и полосы оплаты
			// перечитывают /pay/status сами, ворота поднимаются без перезагрузки.
			if (event.type === 'subscription') triggerPayRefetch(origin);
			notifyFromSignal(
				event as { circle_id?: string; type?: string; title?: string; body?: string }
			);
		}
		return;
	}
	await putCursor(origin, event.seq);
	// Снимки не удаляем: открытые экраны перечитаются регистрацией ниже, а
	// закрытым снимок — первый кадр (C100) и единственное, что есть офлайн.
	// Удаление на каждое событие оставляло офлайн-настройки без формы (C105),
	// а холодную ссылку на запись — без круга (C108).
	triggerRefetch(origin, event.circle_id ?? '');
}

async function runSyncLoop(origin: string, signal: AbortSignal): Promise<void> {
	const key = normalizeOrigin(origin);
	let attempt = 0;
	// Доступ был закрыт подпиской: живого сигнала в это время быть не могло —
	// сервер рвёт поток запертому (API-2). Первое открытие потока после отказа
	// значит, что решение могло пройти, — ворота перечитывают статус (C165).
	let payGateSeen = false;
	while (!signal.aborted) {
		// У каждой попытки своя отмена. Она закрывает поток, который замолчал
		// (без неё соединение оставалось занятым, а их у браузера шесть на
		// сервер), и даёт переподключиться сразу, не дожидаясь сторожа.
		const turn = new AbortController();
		// У запроса потока свой отменщик: его гасит и конец попытки (turn), и
		// таймаут соединения. Таймаут отменяет только запрос — паузу неудачи
		// после него turn ещё отбывает, с общим сигналом она исчезала бы.
		const connect = new AbortController();
		const stopConnect = () => connect.abort(turn.signal.reason);
		turn.signal.addEventListener('abort', stopConnect, { once: true });
		const stop = () => turn.abort(signal.reason);
		signal.addEventListener('abort', stop, { once: true });
		let kicked = false;
		kicks.set(key, () => {
			kicked = true;
			// Возврат сети или из фона меняет условия: неудачи до него не в
			// счёт, и первая пауза после него — с 5 с, а не с потолка (C77).
			attempt = 0;
			turn.abort();
		});
		const pause = (ms: number) =>
			kicked ? Promise.resolve() : sleep(ms, turn.signal).catch(() => {});
		try {
			const session = await getSession(origin);
			if (!session?.token) {
				stopSync(origin);
				return;
			}

			const cursor = (await getCursor(origin))?.seq ?? 0;

			let res: Response;
			try {
				res = await withConnectTimeout(
					apiFetch(origin, `/sync?cursor=${cursor}`, {
						headers: { Accept: 'text/event-stream' },
						signal: connect.signal
					}),
					() => connect.abort(connectTimeoutError())
				);
			} catch (err) {
				if (signal.aborted) return;
				if (isSessionRejected(err)) {
					stopSync(origin);
					await dropParticipantSession(origin);
					return;
				}
				// Ответ с отказом (нет оплаты и т. п.) — сервер жив; молчит он,
				// когда не ответил вовсе или ответил пятисотой (C25).
				if (isTransportError(err) || (err instanceof ApiError && err.status >= 500)) {
					reportServerSilent(origin);
				} else {
					reportServerUp(origin);
				}
				if (isPaymentRequired(err)) payGateSeen = true;
				await pause(retryDelayMs(attempt++));
				continue;
			}

			if (!res.body) {
				await pause(retryDelayMs(attempt++));
				continue;
			}

			// Поток открыт — счётчик неудач сброшен.
			attempt = 0;
			void drainQueueFor(origin);
			reportServerUp(origin);
			// Доступ снова открыт (C165): экраны ворот и полосы оплаты
			// перечитывают /pay/status сами, человек входит без перезагрузки.
			if (payGateSeen) {
				payGateSeen = false;
				triggerPayRefetch(origin);
			}

			try {
				await readSSE(res.body, turn.signal, (data) => handleSyncFrame(origin, data));
			} catch {
				if (signal.aborted) return;
				if (!kicked) attempt++;
			}
			// Поток закрылся или оборвался; оживёт до срока — полосы не будет.
			if (!signal.aborted) reportServerSilent(origin);

			await pause(retryDelayMs(attempt));
		} finally {
			signal.removeEventListener('abort', stop);
			turn.signal.removeEventListener('abort', stopConnect);
			turn.abort();
			kicks.delete(key);
		}
	}
}

export function startSync(origin: string): void {
	const key = normalizeOrigin(origin);
	if (streams.has(key)) return;

	const ac = new AbortController();
	streams.set(key, ac);
	void runSyncLoop(origin, ac.signal).finally(() => {
		if (streams.get(key) === ac) {
			streams.delete(key);
		}
	});
}

export function stopSync(origin: string): void {
	const key = normalizeOrigin(origin);
	forgetServer(origin);
	streams.get(key)?.abort();
	streams.delete(key);
}

/**
 * Переподключить все потоки сейчас. Сервер досылает пропущенное по курсору,
 * и экраны перечитываются сами.
 */
export function reconnectSync(): void {
	for (const kick of [...kicks.values()]) kick();
}

/** Дольше этого в фоне — поток считаем мёртвым. */
const STALE_HIDDEN_MS = 10_000;

/**
 * Возврат из фона и возврат сети. Телефон рвёт соединение свёрнутого
 * приложения молча и замораживает таймеры: сторож тишины срабатывал только
 * через 45 с после возврата, потом шла пауза перед повтором — около минуты
 * лента стояла со старым, и новое показывала лишь перезагрузка страницы.
 */
/**
 * Перечитать открытые экраны. Пока сети не было, экран мог остаться пустым:
 * поток досылает события по курсору, но экрану, который не дождался первого
 * ответа, сам себя не перечитать (C108).
 */
export function refetchScreens(): void {
	for (const reg of refetchRegistrations) void reg.refetch();
}

export function initSyncResume(): () => void {
	let hiddenAt = 0;
	const onVisibility = () => {
		if (document.visibilityState === 'hidden') {
			hiddenAt = Date.now();
		} else if (hiddenAt && Date.now() - hiddenAt >= STALE_HIDDEN_MS) {
			hiddenAt = 0;
			reconnectSync();
			refetchScreens();
		}
	};
	const onOnline = () => {
		reconnectSync();
		refetchScreens();
	};
	document.addEventListener('visibilitychange', onVisibility);
	window.addEventListener('online', onOnline);
	return () => {
		document.removeEventListener('visibilitychange', onVisibility);
		window.removeEventListener('online', onOnline);
	};
}

export async function startSyncForAllSessions(): Promise<void> {
	const sessions = await listSessions();
	for (const session of sessions) {
		startSync(session.origin);
	}
}

export function registerRefetch(reg: RefetchRegistration): () => void {
	refetchRegistrations.push(reg);
	return () => {
		const index = refetchRegistrations.indexOf(reg);
		if (index >= 0) refetchRegistrations.splice(index, 1);
	};
}
