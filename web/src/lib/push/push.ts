import { ApiError, apiJson, apiPath } from '$lib/api/client';
import { displayHost } from '$lib/auth/origin';
import { getSession, listSessions, type SessionRecord } from '$lib/idb/db';
import {
	androidPushAvailable,
	androidPushRegistration,
	androidPushServers,
	androidPushSettings,
	androidPushStatus,
	ensureAndroidPush,
	markAndroidPushPublished,
	removeAndroidPush,
	type AndroidPushServers,
	type AndroidPushStatus,
	type AndroidPushSubscription
} from '$lib/android/push';

let androidQueue = Promise.resolve();
let androidListening = false;
const signingOut = new Set<string>();

/**
 * Решение об автовключении запоминается на устройстве: после успеха или
 * отказа больше не спрашиваем. Без этого каждый запуск снова включал бы
 * доставщика или показывал системный запрос разрешения.
 */
const AUTO_KEY = 'wynd:android-push-auto';
type AutoState = 'done' | 'declined' | '';

function autoState(): AutoState {
	try {
		const value = localStorage.getItem(AUTO_KEY);
		return value === 'done' || value === 'declined' ? value : '';
	} catch {
		return '';
	}
}

function setAutoState(state: AutoState): void {
	try {
		if (state) localStorage.setItem(AUTO_KEY, state);
		else localStorage.removeItem(AUTO_KEY);
	} catch {
		/* Без хранилища решение не запомнится — это не мешает включению. */
	}
}

function androidUpdate<T>(fn: () => Promise<T>): Promise<T> {
	const result = androidQueue.then(fn);
	androidQueue = result.then(
		() => {},
		() => {}
	);
	return result;
}

function sessionID(session: SessionRecord): string {
	return JSON.stringify([session.origin, session.account_id, session.signed_in_at]);
}

// Background registration is account-bound. An in-flight request after logout must
// not take a fresh token from IndexedDB and move an endpoint to a different account.
async function androidSubscriptionRequest(
	session: SessionRecord,
	method: 'POST' | 'DELETE',
	body: AndroidPushSubscription | { endpoint: string }
): Promise<void> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 10000);
	try {
		const response = await fetch(apiPath(session.origin, '/push/subscribe'), {
			method,
			headers: {
				Authorization: 'Bearer ' + session.token,
				'Content-Type': 'application/json'
			},
			body: JSON.stringify(body),
			signal: controller.signal
		});
		if (!response.ok) throw new Error('Android notification subscription request failed');
	} finally {
		clearTimeout(timer);
	}
}

async function removeAndroidRegistration(session: SessionRecord): Promise<() => Promise<void>> {
	const registration = await removeAndroidPush(session);
	const endpoints = new Set([registration.subscription?.endpoint, registration.published]);
	endpoints.delete(undefined);
	return async () => {
		await Promise.allSettled(
			[...endpoints].map((endpoint) =>
				endpoint ? androidSubscriptionRequest(session, 'DELETE', { endpoint }) : Promise.resolve()
			)
		);
	};
}

/** Кто не ответил при регистрации входа: сервер входа или мост доставщика. */
export interface AndroidSyncFailure {
	host: string;
	kind: 'server' | 'bridge';
}

export interface AndroidSyncResult {
	failures: AndroidSyncFailure[];
	/** Есть хотя бы один вход, чья регистрация дошла до конца. */
	anyRegistered: boolean;
}

function syncFail(kind: AndroidSyncFailure['kind'], host: string, cause: unknown): Error {
	return Object.assign(new Error('Android push sync failed', { cause }), { syncKind: kind, host });
}

/**
 * Сколько ждём адрес темы после запроса регистрации (C215): доставщик
 * присылает его отдельным событием `NEW_ENDPOINT`, а `ensure` возвращает
 * запись сразу. Десять секунд — с запасом на медленный запуск доставщика;
 * дольше держать переключатель занятым нельзя.
 */
const SUBSCRIPTION_WAIT_MS = 10_000;

/** Как часто перечитываем регистрацию, пока ждём адрес темы. */
const SUBSCRIPTION_POLL_MS = 400;

/**
 * Ждём адрес темы у доставщика, не меняя его состояние: `registration` —
 * только чтение. Процесс включения показывает ход, пока подписка не
 * появится или не истечёт срок (C215).
 */
export async function waitForAndroidSubscription(
	session: SessionRecord
): Promise<AndroidPushSubscription | undefined> {
	const deadline = Date.now() + SUBSCRIPTION_WAIT_MS;
	while (Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, SUBSCRIPTION_POLL_MS));
		if (signingOut.has(sessionID(session))) return undefined;
		try {
			const registration = await androidPushRegistration(session);
			if (registration.subscription) return registration.subscription;
		} catch {
			/* Доставщик не ответил на чтение — повторим до срока. */
		}
	}
	return undefined;
}

/**
 * Регистрация входов у доставщика. Возвращает, кто именно не ответил
 * (сервер не ответил или мост доставщика отказал) и настроен ли хотя бы
 * один вход, — молчаливый провал синхронизации больше не оставляет
 * пользователя без обратной связи (план 46).
 */
async function syncAndroidPush(): Promise<AndroidSyncResult> {
	const status = await androidPushStatus();
	if (!status.enabled || !status.allowed) return { failures: [], anyRegistered: false };
	const active = (await listSessions()).filter((session) => !signingOut.has(sessionID(session)));
	if (!active.length) return { failures: [], anyRegistered: false };
	// Первое включение Wynd Push без активного сервера: адрес темы создаст
	// подтверждение в доставщике, и ждать здесь нечего — экран откроет его
	// сам (C203). В остальных случаях адрес уже в пути, и «подписки нет»
	// до её появления было бы молчаливым откатом (C215).
	const servers = await androidPushServers().catch(() => undefined);
	const confirmationExpected = servers !== undefined && servers.installed && !servers.active;
	const results = await Promise.allSettled(
		active.map(async (session) => {
			const host = displayHost(session.origin);
			let vapid: string | undefined;
			let pushServer: string | undefined;
			try {
				const controller = new AbortController();
				const timer = setTimeout(() => controller.abort(), 10000);
				({ vapid_public_key: vapid, push_server: pushServer } = await apiJson<{
					vapid_public_key?: string;
					push_server?: string;
				}>(session.origin, '/instance', { signal: controller.signal }).finally(() =>
					clearTimeout(timer)
				));
			} catch (error) {
				throw syncFail('server', host, error);
			}
			if (!vapid || signingOut.has(sessionID(session))) return false;
			// У доставщика нет активного сервера, а сервер входа его назначает:
			// регистрироваться сейчас нельзя — доставщик без активного адреса
			// отвечает REGISTRATION_FAILED («No default server»), а подписку
			// создаст повторный проход после подтверждения адреса (живой
			// прогон 08.12). Сам адрес подтверждает экран включения.
			if (confirmationExpected && pushServer) return false;
			try {
				const ensured = await ensureAndroidPush(session, vapid, pushServer);
				// Адрес темы приходит событием NEW_ENDPOINT уже после ответа
				// `ensure`; без подтверждения адреса ждём его до срока (C215).
				// Если сервер входа назначает push_server, `ensure` мог только
				// что привязать его (bind) и создать активный адрес — тогда
				// endpoint уже в пути, даже если до `ensure` active был пуст.
				// Ждать здесь обязательно: иначе первое включение после
				// установки доставщика откатывалось до прихода NEW_ENDPOINT.
				const awaitingAddress = confirmationExpected && !pushServer;
				const subscription =
					ensured.subscription ??
					(awaitingAddress ? undefined : await waitForAndroidSubscription(session));
				if (!subscription) {
					// Подтверждение адреса откроет экран; всё остальное — сбой
					// моста, а не тихий откат включения (C215).
					if (!awaitingAddress && !signingOut.has(sessionID(session))) {
						throw syncFail('bridge', host, new Error('subscription timeout'));
					}
					return false;
				}
				if (signingOut.has(sessionID(session))) return false;
				try {
					await androidSubscriptionRequest(session, 'POST', subscription);
				} catch (error) {
					throw syncFail('server', host, error);
				}
				if (ensured.published && ensured.published !== subscription.endpoint) {
					// Смена прежнего endpoint — чистка; срыв не делает регистрацию неудавшейся.
					try {
						await androidSubscriptionRequest(session, 'DELETE', { endpoint: ensured.published });
					} catch {
						/* прежний адрес снимут при следующем успешном проходе */
					}
				}
				try {
					await markAndroidPushPublished(session, subscription.endpoint);
				} catch (error) {
					throw syncFail('bridge', host, error);
				}
				return true;
			} catch (error) {
				if (error && typeof error === 'object' && 'syncKind' in error) throw error;
				throw syncFail('bridge', host, error);
			}
		})
	);
	const failures: AndroidSyncFailure[] = [];
	let anyRegistered = false;
	for (const [index, result] of results.entries()) {
		if (result.status === 'rejected') {
			const reason = result.reason as { syncKind?: string; host?: string };
			failures.push({
				host: reason?.host ?? displayHost(active[index].origin),
				kind: reason?.syncKind === 'server' ? 'server' : 'bridge'
			});
		} else if (result.value === true) {
			anyRegistered = true;
		}
	}
	return { failures, anyRegistered };
}

/**
 * После подтверждения адреса доставщик возвращает результат раньше, чем шлёт
 * NEW_ENDPOINT. Если проверять подписку мгновенно, она ещё отсутствует, и
 * включение откатывается. Ждём её появления до срока (живой прогон 08.12).
 */
export async function waitForAndroidRegistration(timeout = 10_000): Promise<boolean> {
	const deadline = Date.now() + timeout;
	for (;;) {
		if (await androidPushHasRegistration()) return true;
		if (Date.now() >= deadline) return false;
		await new Promise((resolve) => setTimeout(resolve, 400));
	}
}

/** Результат включения: статус доставщика и итог регистрации входов. */
export type AndroidPushEnableResult = AndroidPushStatus & { sync?: AndroidSyncResult };

export function setAndroidPushEnabled(enabled: boolean) {
	return androidUpdate(async (): Promise<AndroidPushEnableResult> => {
		if (enabled) {
			const status = await androidPushStatus('enable');
			if (status.enabled && status.allowed) {
				setAutoState('done');
				const sync = await syncAndroidPush();
				return { ...status, sync };
			}
			return status;
		}
		// Выключение запоминается: автовключение не должно возвращать
		// уведомления против решения человека, даже если это был откат
		// после неудавшейся регистрации.
		setAutoState('declined');
		const removals = await Promise.allSettled(
			(await listSessions()).map(removeAndroidRegistration)
		);
		const status = await androidPushStatus('disable');
		for (const removal of removals) {
			if (removal.status === 'fulfilled') void removal.value();
		}
		return status;
	});
}

/**
 * Первое включение без похода в настройки: если доставщик уже установлен,
 * выбран и у него есть активный push-сервер, включаем уведомления сами.
 *
 * Без активного сервера не включаем: тема не создастся, и переключатель
 * обещал бы работающие уведомления. Такой случай остаётся баннеру, который
 * открывает подтверждение адреса в доставщике.
 *
 * Запрос разрешения Android 13+ выполняет мост при включении. Если человек
 * отказал, это запоминается и повторно не спрашивается; если окно было
 * не в фокусе, попытка повторится при следующем возврате в приложение.
 */
export async function maybeAutoEnableAndroidPush(): Promise<boolean> {
	if (!androidPushAvailable() || autoState()) return false;
	const sessions = await listSessions().catch(() => []);
	if (!sessions.length) return false;
	let status: AndroidPushStatus;
	try {
		status = await androidPushStatus();
	} catch {
		return false;
	}
	if (status.enabled) {
		setAutoState('done');
		return false;
	}
	let servers: AndroidPushServers;
	try {
		servers = await androidPushServers();
	} catch {
		return false;
	}
	if (!servers.installed || servers.selected !== true || !servers.active) return false;
	try {
		const result = await setAndroidPushEnabled(true);
		if (result.enabled && result.sync?.anyRegistered) {
			setAutoState('done');
			return true;
		}
		if (result.reason === 'permission') setAutoState('declined');
	} catch {
		/* Окно не в фокусе или мост не ответил — повторим при возврате. */
	}
	return false;
}

/** Есть ли у доставщика хотя бы одна подписка нашего приложения (только чтение). */
export async function androidPushHasRegistration(): Promise<boolean> {
	if (!androidPushAvailable()) return false;
	for (const session of await listSessions()) {
		try {
			const registration = await androidPushRegistration(session);
			if (registration.subscription?.endpoint) return true;
		} catch {
			/* доставщик не ответил про этот вход — проверяем остальные */
		}
	}
	return false;
}

/**
 * Адрес push-сервера из endpoint доставщика:
 * `https://push.example.net/up…` → `https://push.example.net`.
 * Принимаем только https; пустой или испорченный endpoint — null.
 */
export function endpointServer(endpoint: string | null | undefined): string | null {
	if (!endpoint) return null;
	try {
		const url = new URL(endpoint);
		return url.protocol === 'https:' ? url.origin : null;
	} catch {
		return null;
	}
}

/**
 * Сервер подписки этого приложения (многосерверность, 05.12.2026).
 *
 * В многосерверной модели адрес доставщика по умолчанию — только для новых
 * подключений; строка «Сервер уведомлений» и список «Сменить сервер» должны
 * показывать, куда идут уведомления именно этого приложения. У каждого входа
 * своя подписка (instance), поэтому сервер берём из endpoint входа текущего
 * интерфейса; если его подписки ещё нет — из любого другого. Без подписки —
 * null.
 */
export async function androidPushCurrentServer(origin?: string): Promise<string | null> {
	if (!androidPushAvailable()) return null;
	let sessions: SessionRecord[];
	try {
		sessions = await listSessions();
	} catch {
		return null;
	}
	// Вход текущего интерфейса первым: у разных входов могут быть разные
	// push-серверы, а строка относится к открытому интерфейсу.
	const ordered = origin
		? [...sessions].sort((a, b) => (a.origin === origin ? -1 : b.origin === origin ? 1 : 0))
		: sessions;
	for (const session of ordered) {
		try {
			const registration = await androidPushRegistration(session);
			const server = endpointServer(registration.subscription?.endpoint);
			if (server) return server;
		} catch {
			/* доставщик не ответил про этот вход — проверяем остальные */
		}
	}
	return null;
}

/**
 * Почему уведомления не работают — по этой причине баннер на улице выбирает
 * действие. `null` — всё настроено, баннер не нужен.
 *
 * Порядок проверок повторяет путь включения: разрешение, доставщик,
 * активный push-сервер, подписка. Так баннер не обещает «Включить», когда
 * включать нечего, и не отправляет в настройки телефона без нужды.
 */
export type AndroidPushAttention = 'disabled' | 'permission' | 'distributor' | 'server' | null;

export async function androidPushAttention(): Promise<AndroidPushAttention> {
	if (!androidPushAvailable()) return null;
	let status: AndroidPushStatus;
	try {
		status = await androidPushStatus();
	} catch {
		return 'disabled';
	}
	if (!status.allowed) return 'permission';
	if (!status.enabled) return 'disabled';
	let servers: AndroidPushServers;
	try {
		servers = await androidPushServers();
	} catch {
		/* Доставщик не ответил — для баннера это повод показать настройку. */
		return 'distributor';
	}
	if (!servers.installed || servers.selected !== true) return 'distributor';
	if (!servers.active) return 'server';
	return (await androidPushHasRegistration()) ? null : 'disabled';
}

/**
 * «Позже» на баннере уведомлений. Счётчик нажатий живёт в localStorage и
 * переживает запуск: первое нажатие прячет баннер до следующего запуска
 * (sessionStorage), второе — уже навсегда (localStorage). Состояние
 * доставщика не меняется.
 */
const PUSH_BANNER_KEY = 'wynd:push-banner-dismiss';
const PUSH_BANNER_LATER_KEY = 'wynd:push-banner-later-count';
const PUSH_BANNER_SESSION_KEY = 'wynd:push-banner-dismiss-once';

export function androidPushBannerDismissed(): boolean {
	try {
		if (localStorage.getItem(PUSH_BANNER_KEY) === 'forever') return true;
		return sessionStorage.getItem(PUSH_BANNER_SESSION_KEY) === 'once';
	} catch {
		return false;
	}
}

export function dismissAndroidPushBanner(): void {
	try {
		if (localStorage.getItem(PUSH_BANNER_KEY) === 'forever') return;
		// Второе «Позже» — возможно, в другом запуске: sessionStorage между
		// запусками пуст, поэтому считаем нажатия в localStorage (C218).
		const count = (Number.parseInt(localStorage.getItem(PUSH_BANNER_LATER_KEY) ?? '', 10) || 0) + 1;
		if (count >= 2) {
			localStorage.setItem(PUSH_BANNER_KEY, 'forever');
			localStorage.removeItem(PUSH_BANNER_LATER_KEY);
			return;
		}
		localStorage.setItem(PUSH_BANNER_LATER_KEY, String(count));
		sessionStorage.setItem(PUSH_BANNER_SESSION_KEY, 'once');
	} catch {
		/* Без хранилища баннер просто вернётся при следующем показе. */
	}
}

/** Открыть системные настройки уведомлений приложения (Android 13+). */
export async function openAndroidPushSettings(): Promise<boolean> {
	if (!androidPushAvailable()) return false;
	try {
		return (await androidPushSettings()).started;
	} catch {
		return false;
	}
}

export function refreshAndroidPush(): void {
	if (androidPushAvailable()) void androidUpdate(syncAndroidPush).catch(() => {});
}

function pushAvailable(): boolean {
	return (
		typeof window !== 'undefined' &&
		window.isSecureContext &&
		'serviceWorker' in navigator &&
		'PushManager' in window
	);
}

function urlBase64ToUint8Array(base64: string): Uint8Array {
	const padding = '='.repeat((4 - (base64.length % 4)) % 4);
	const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
	const output = new Uint8Array(raw.length);
	for (let i = 0; i < raw.length; i++) {
		output[i] = raw.charCodeAt(i);
	}
	return output;
}

async function postSubscription(
	origin: string,
	method: 'POST' | 'DELETE',
	sub: PushSubscription
): Promise<void> {
	const json = sub.toJSON();
	await apiJson(origin, '/push/subscribe', {
		method,
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			endpoint: json.endpoint,
			p256dh: json.keys?.p256dh,
			auth: json.keys?.auth
		})
	});
}

/** Register a Web Push subscription. No-op without secure context or service worker. */
export async function subscribePush(
	origin: string,
	applicationServerKey: string
): Promise<boolean> {
	if (!pushAvailable() || !applicationServerKey) return false;
	const reg = await navigator.serviceWorker.getRegistration();
	if (!reg) return false;
	const sub =
		(await reg.pushManager.getSubscription()) ??
		(await reg.pushManager.subscribe({
			userVisibleOnly: true,
			applicationServerKey: urlBase64ToUint8Array(applicationServerKey) as BufferSource
		}));
	await postSubscription(origin, 'POST', sub);
	return true;
}

export interface BrowserPushSubscription {
	endpoint: string;
	p256dh: string;
	auth: string;
}

/**
 * Подписка этого браузера для адресной проверки из панели. Разрешение
 * спрашивается первым шагом: Firefox показывает запрос только внутри жеста
 * пользователя, а после сетевых ожиданий жест уже истёк.
 */
export async function browserPushSubscription(
	fetchKey: () => Promise<string>
): Promise<BrowserPushSubscription> {
	if (!pushAvailable()) throw new ApiError(0, 'push_unavailable');
	const permission = await Notification.requestPermission();
	if (permission !== 'granted') throw new ApiError(0, 'push_permission_denied');
	const reg = await navigator.serviceWorker.ready;
	const sub =
		(await reg.pushManager.getSubscription()) ??
		(await reg.pushManager.subscribe({
			userVisibleOnly: true,
			applicationServerKey: urlBase64ToUint8Array(await fetchKey()) as BufferSource
		}));
	const json = sub.toJSON();
	return {
		endpoint: json.endpoint ?? '',
		p256dh: json.keys?.p256dh ?? '',
		auth: json.keys?.auth ?? ''
	};
}

export async function unsubscribePush(origin: string): Promise<void> {
	if (androidPushAvailable()) {
		const session = await getSession(origin);
		if (session) {
			signingOut.add(sessionID(session));
			const removeOnServer = await androidUpdate(() => removeAndroidRegistration(session));
			await removeOnServer();
		}
		return;
	}
	if (!pushAvailable()) return;
	const reg = await navigator.serviceWorker.getRegistration();
	const sub = await reg?.pushManager.getSubscription();
	if (!sub) return;
	await postSubscription(origin, 'DELETE', sub);
	await sub.unsubscribe();
}

/** Best-effort subscribe for every session. Quiet without SW / VAPID / HTTPS. */
export async function initPush(): Promise<void> {
	if (androidPushAvailable()) {
		if (!androidListening) {
			androidListening = true;
			window.addEventListener('wynd:android-push', refreshAndroidPush);
			window.addEventListener('online', () => {
				refreshAndroidPush();
				void maybeAutoEnableAndroidPush();
			});
			document.addEventListener('visibilitychange', () => {
				if (document.visibilityState !== 'visible') return;
				refreshAndroidPush();
				// Первая попытка могла не попасть в фокус окна; после
				// возврата в приложение она безопасна.
				void maybeAutoEnableAndroidPush();
			});
		}
		refreshAndroidPush();
		void maybeAutoEnableAndroidPush();
		return;
	}
	if (!pushAvailable()) return;
	const sessions = await listSessions();
	if (!sessions.length) return;
	for (const session of sessions) {
		try {
			const info = await apiJson<{ vapid_public_key?: string }>(session.origin, '/instance');
			if (!info.vapid_public_key) continue;
			await subscribePush(session.origin, info.vapid_public_key);
		} catch {
			/* Quiet without VAPID / permission / network. */
		}
	}
}
