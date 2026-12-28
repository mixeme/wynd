import type { SessionRecord } from '$lib/idb/db';

type Port = {
	postMessage(message: string): void;
	onmessage: ((event: { data: string }) => void) | null;
};

export interface AndroidPushStatus {
	enabled: boolean;
	allowed: boolean;
	reason: '' | 'permission' | 'distributor';
}

export interface AndroidPushSubscription {
	endpoint: string;
	p256dh: string;
	auth: string;
}

interface Registration {
	subscription?: AndroidPushSubscription;
	published?: string;
}

type Request = (op: string, args: object) => Promise<unknown>;
const connections = new WeakMap<Port, Request>();
let nextId = 0;

function port(): Port | undefined {
	if (typeof window === 'undefined') return;
	return (window as typeof window & { __wyndPush?: Port }).__wyndPush;
}

export function androidPushAvailable(): boolean {
	return typeof port()?.postMessage === 'function';
}

function connection(target: Port): Request {
	const pending = new Map<
		number,
		{
			resolve: (value: unknown) => void;
			reject: (error: Error) => void;
			timer: ReturnType<typeof setTimeout>;
		}
	>();
	target.onmessage = (event) => {
		try {
			const response = JSON.parse(event.data);
			const request = pending.get(response.id);
			if (!request) return;
			clearTimeout(request.timer);
			pending.delete(response.id);
			if (response.result) request.resolve(response.result);
			else request.reject(new Error('Android notifications unavailable'));
		} catch {
			/* Invalid responses cannot complete a request. */
		}
	};
	return (op, args) =>
		new Promise((resolve, reject) => {
			const id = ++nextId;
			const timer = setTimeout(
				() => {
					pending.delete(id);
					reject(new Error('Android notifications request timed out'));
				},
				op === 'enable' ? 180_000 : 5000
			);
			pending.set(id, { resolve, reject, timer });
			try {
				target.postMessage(JSON.stringify({ id, op, ...args }));
			} catch (error) {
				pending.delete(id);
				clearTimeout(timer);
				reject(error);
			}
		});
}

function request<T>(op: string, args = {}): Promise<T> {
	const target = port();
	if (!target) return Promise.reject(new Error('Android notifications unavailable'));
	let send = connections.get(target);
	if (!send) {
		send = connection(target);
		connections.set(target, send);
	}
	return send(op, args) as Promise<T>;
}

export function androidPushStatus(op: 'status' | 'enable' | 'disable' = 'status') {
	return request<AndroidPushStatus>(op);
}

export interface AndroidPushServer {
	address: string;
	active: boolean;
}

export interface AndroidPushServers {
	installed: boolean;
	/** Установлен release-пакет Wynd Push (отдельно от debug-доставщика). */
	installedRelease?: boolean;
	/** Установлен хоть один доставщик UnifiedPush (не только Wynd Push). */
	distributorInstalled?: boolean;
	package?: string;
	/** Человекочитаемое имя выбранного доставщика (доставщик может быть не Wynd Push). */
	label?: string;
	servers: AndroidPushServer[];
	active?: string;
	/** Wynd Push выбран доставщиком UnifiedPush (а не другой доставщик). */
	selected?: boolean;
}

/** Known push servers of the installed deliverer; empty when it is absent. */
export function androidPushServers() {
	return request<AndroidPushServers>('servers');
}

/** Ask the deliverer to add the address without switching delivery. */
export function ensureAndroidPushServer(address: string) {
	return request<{ started: boolean }>('ensureServer', { address });
}

/**
 * Смена сервера уведомлений с общего экрана «Уведомления на этом телефоне».
 * На экране нет выбора входа, поэтому сервер переключается для всех подписок Wynd
 * в доставщике сразу: без `account`/`origin` мост передаёт пустой `instance`, и
 * доставщик переводит все подписки этого пакета и ставит адрес по умолчанию.
 * Подписки других приложений в доставщике не трогаются (решение владельца 28.12).
 */
export function activateAndroidPushServer(address: string) {
	return request<{ started: boolean }>('activateServer', { address });
}

/** Ask the deliverer to open Android notification settings for itself. */
export function androidPushSettings() {
	return request<{ started: boolean }>('openSettings');
}

function identity(session: SessionRecord) {
	return { account: session.account_id, origin: session.origin || window.location.origin };
}

export function ensureAndroidPush(session: SessionRecord, vapid: string, server?: string) {
	return request<Registration>('ensure', {
		...identity(session),
		vapid,
		...(server ? { server } : {})
	});
}

export function markAndroidPushPublished(session: SessionRecord, endpoint: string) {
	return request<Registration>('published', { ...identity(session), endpoint });
}

export function removeAndroidPush(session: SessionRecord) {
	return request<Registration>('remove', identity(session));
}

/** Только чтение: есть ли у доставщика подписка для этого входа (без создания). */
export function androidPushRegistration(session: SessionRecord) {
	return request<Registration>('registration', identity(session));
}

/**
 * Установка Wynd Push из приложения (план 76, этап B). Состояния контроллера:
 * idle/checking/downloading/verifying/ready/permission/installing/success/error.
 * Страница опрашивает состояние, пока идёт проверка, скачивание или установка.
 */
export interface AndroidPushInstall {
	state: string;
	error: string;
	version: string;
	available: boolean;
	installed: boolean;
	installedVersion: string;
	permission: boolean;
	done: number;
	total: number;
}

/** Текущее состояние установки Wynd Push. */
export function androidPushInstallState() {
	return request<AndroidPushInstall>('installState');
}

/** Проверка выпуска и скачивание с проверкой суммы и подписи. */
export function androidPushInstallStart() {
	return request<AndroidPushInstall>('installStart');
}

/** Передача готового файла системному установщику. */
export function androidPushInstallApply() {
	return request<AndroidPushInstall>('installApply');
}

/** После возврата из системных настроек: если разрешение выдано — продолжить. */
export function androidPushInstallResume() {
	return request<AndroidPushInstall>('installResume');
}

/** Состояние встроенного канала (план 76): режим off/pull/fgs и разрешения. */
export interface AndroidBuiltinStatus {
	mode: 'off' | 'pull' | 'fgs';
	allowed: boolean;
	/** Wynd работает без ограничений батареи (иначе систему может убить службу). */
	batteryUnrestricted?: boolean;
}

/** Текущий режим встроенного канала уведомлений. */
export function androidBuiltinStatus() {
	return request<AndroidBuiltinStatus>('builtinStatus');
}

/** Сменить режим встроенного канала: off (выключено), pull (экономно), fgs (мгновенно). */
export function setAndroidBuiltinMode(mode: 'off' | 'pull' | 'fgs') {
	return request<AndroidBuiltinStatus>('builtinSetMode', { mode });
}

/** Открыть системный запрос «не ограничивать батарею» для Wynd. */
export function androidBuiltinBatterySettings() {
	return request<{
		started: boolean;
		/** Что именно открылось: диалог «Разрешить», список настроек, «уже разрешено» или ничего. */
		requested: 'dialog' | 'list' | 'already' | 'none';
	}>('builtinBatterySettings');
}
