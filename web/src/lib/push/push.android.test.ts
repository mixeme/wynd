import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
	androidPushAttention,
	androidPushBannerDismissed,
	androidPushCurrentServer,
	androidPushHasRegistration,
	dismissAndroidPushBanner,
	endpointServer,
	maybeAutoEnableAndroidPush,
	setAndroidPushEnabled,
	unsubscribePush,
	waitForAndroidRegistration
} from './push';
import type { SessionRecord } from '$lib/idb/db';

const fixture = vi.hoisted(() => {
	const sessions = [
		{
			origin: '',
			account_id: 'first',
			token: 'first-test',
			name: 'Первый',
			email: 'first@example.invalid',
			signed_in_at: '2026-11-01T00:00:00Z'
		},
		{
			origin: 'https://second.example.invalid',
			account_id: 'second',
			token: 'second-test',
			name: 'Второй',
			email: 'second@example.invalid',
			signed_in_at: '2026-11-01T00:00:00Z'
		}
	];
	return { sessions, failInstanceFor: null as string[] | null, noPushServer: false };
});

vi.mock('$lib/idb/db', () => ({
	listSessions: async () => fixture.sessions,
	getSession: async (origin: string) =>
		fixture.sessions.find((session) => session.origin === origin)
}));
vi.mock('$lib/api/client', () => ({
	apiJson: async (origin: string) => {
		if (fixture.failInstanceFor?.includes(origin)) throw new Error('server down');
		const key = origin ? 'vapid-second' : 'vapid-first';
		// Старый сервер Wynd не отдаёт push_server: мост не должен получить
		// поле server и обязан работать по умолчанию доставщика.
		if (fixture.noPushServer) return { vapid_public_key: key };
		return {
			vapid_public_key: key,
			push_server: origin ? 'https://second-push.example.invalid' : 'https://push.example.invalid'
		};
	},
	apiPath: (origin: string, path: string) => origin + '/api/v1' + path
}));

const endpoint = (account: string) => 'https://push.example.invalid/' + account;

function bridge(
	options: {
		failEnsureFor?: string;
		noRegistration?: boolean;
		/** Статус до включения: доставщик ещё выключен. */
		enabled?: boolean;
		/** Системное разрешение на уведомления отклонено. */
		permission?: boolean;
		/** Состояние доставщика для автовключения. */
		servers?: { installed?: boolean; selected?: boolean; active?: string };
		/** Endpoint подписки на вход: по умолчанию один сервер на всех. */
		endpointFor?: Record<string, string>;
		/** Первый ensure отвечает без подписки, registration — уже с endpoint. */
		endpointLater?: boolean;
	} = {}
) {
	const commands: Array<{
		op: string;
		account?: string;
		origin?: string;
		vapid?: string;
		endpoint?: string;
		server?: string;
	}> = [];
	const exchanges: Array<{
		method: string;
		path: string;
		token: string;
		body: { endpoint: string };
	}> = [];
	const target = {
		onmessage: null as ((event: { data: string }) => void) | null,
		postMessage(raw: string) {
			const request = JSON.parse(raw);
			commands.push(request);
			if (
				options.failEnsureFor &&
				request.op === 'ensure' &&
				request.account === options.failEnsureFor
			) {
				throw new Error('bridge refused');
			}
			let result: unknown;
			if (request.op === 'servers') {
				result = {
					installed: options.servers?.installed ?? true,
					selected: options.servers?.selected ?? true,
					active: options.servers?.active ?? 'https://push.example.invalid',
					servers: []
				};
			} else if (request.op === 'enable') {
				if (options.permission) {
					result = { enabled: false, allowed: false, reason: 'permission' };
				} else {
					// Мост запоминает включение: следующий status в
					// syncAndroidPush должен увидеть уже включённого доставщика.
					options.enabled = true;
					result = { enabled: true, allowed: true };
				}
			} else if (request.op === 'disable') {
				options.enabled = false;
				result = { enabled: false, allowed: true };
			} else if (request.op === 'status') {
				result = { enabled: options.enabled ?? true, allowed: !options.permission };
			} else if (request.op === 'registration' && options.noRegistration) {
				result = {};
			} else if (request.op === 'ensure' && options.endpointLater) {
				// bind только что создал сервер, NEW_ENDPOINT ещё в пути:
				// ensure возвращает запись без подписки.
				result = { published: '' };
			} else if (request.op === 'registration' && options.endpointLater) {
				result = {
					subscription: {
						endpoint: options.endpointFor?.[request.account] ?? endpoint(request.account),
						p256dh: request.account,
						auth: 'key'
					},
					published: ''
				};
			} else {
				result = {
					subscription: {
						endpoint: options.endpointFor?.[request.account] ?? endpoint(request.account),
						p256dh: request.account,
						auth: 'key'
					},
					published: request.account === 'first' ? endpoint('expired') : ''
				};
			}
			target.onmessage?.({ data: JSON.stringify({ id: request.id, result }) });
		}
	};
	(window as typeof window & { __wyndPush?: unknown }).__wyndPush = target;
	vi.stubGlobal(
		'fetch',
		vi.fn(
			async (
				path: string,
				init: { method: string; headers: { Authorization: string }; body: string }
			) => {
				exchanges.push({
					path,
					method: init.method,
					token: init.headers.Authorization,
					body: JSON.parse(init.body)
				});
				return new Response('{}');
			}
		)
	);
	return { commands, exchanges, options };
}

afterEach(() => {
	delete (window as typeof window & { __wyndPush?: unknown }).__wyndPush;
	fixture.failInstanceFor = null;
	fixture.noPushServer = false;
	vi.unstubAllGlobals();
});

beforeEach(() => {
	// Решение об автовключении живёт в localStorage и не должно
	// переходить из одного сценария в другой.
	localStorage.clear();
	// «Позже» первого раза живёт в sessionStorage — тоже очищаем.
	sessionStorage.clear();
});

it('автовключение включает уведомления при готовом доставщике и активном сервере', async () => {
	const { commands } = bridge({ enabled: false });
	expect(await maybeAutoEnableAndroidPush()).toBe(true);
	expect(commands.some((command) => command.op === 'enable')).toBe(true);
	expect(localStorage.getItem('wynd:android-push-auto')).toBe('done');
});

it('без активного push-сервера автовключение не включает доставщика', async () => {
	// Тема не создастся: включать нечего, случай остаётся баннеру с
	// подтверждением адреса в доставщике.
	const { commands } = bridge({ enabled: false, servers: { active: '' } });
	expect(await maybeAutoEnableAndroidPush()).toBe(false);
	expect(commands.some((command) => command.op === 'enable')).toBe(false);
});

it('без установленного доставщика автовключение ничего не делает', async () => {
	const { commands } = bridge({ enabled: false, servers: { installed: false } });
	expect(await maybeAutoEnableAndroidPush()).toBe(false);
	expect(commands.some((command) => command.op === 'enable')).toBe(false);
});

it('при чужом выбранном доставщике автовключение не подменяет его', async () => {
	const { commands } = bridge({ enabled: false, servers: { selected: false } });
	expect(await maybeAutoEnableAndroidPush()).toBe(false);
	expect(commands.some((command) => command.op === 'enable')).toBe(false);
});

it('отказ в разрешении запоминается и повторно не спрашивается', async () => {
	const { commands } = bridge({ enabled: false, permission: true });
	expect(await maybeAutoEnableAndroidPush()).toBe(false);
	expect(localStorage.getItem('wynd:android-push-auto')).toBe('declined');
	commands.length = 0;
	expect(await maybeAutoEnableAndroidPush()).toBe(false);
	expect(commands.some((command) => command.op === 'enable')).toBe(false);
});

it('после ручного выключения автовключение не возвращает уведомления', async () => {
	const { commands } = bridge();
	await setAndroidPushEnabled(false);
	expect(localStorage.getItem('wynd:android-push-auto')).toBe('declined');
	commands.length = 0;
	expect(await maybeAutoEnableAndroidPush()).toBe(false);
	expect(commands.some((command) => command.op === 'enable')).toBe(false);
});

it('регистрирует два входа с ключами своих серверов и заменяет прежний адрес', async () => {
	const { commands, exchanges } = bridge();
	await setAndroidPushEnabled(true);
	expect(commands.filter((command) => command.op === 'ensure')).toMatchObject([
		{ origin: window.location.origin, account: 'first', vapid: 'vapid-first' },
		{ origin: 'https://second.example.invalid', account: 'second', vapid: 'vapid-second' }
	]);
	for (const session of fixture.sessions as SessionRecord[]) {
		expect(exchanges).toContainEqual({
			path: session.origin + '/api/v1/push/subscribe',
			method: 'POST',
			token: 'Bearer ' + session.token,
			body: { endpoint: endpoint(session.account_id), p256dh: session.account_id, auth: 'key' }
		});
	}
	expect(exchanges).toContainEqual({
		path: '/api/v1/push/subscribe',
		method: 'DELETE',
		token: 'Bearer first-test',
		body: { endpoint: endpoint('expired') }
	});
	expect(commands.filter((command) => command.op === 'published')).toHaveLength(2);
});

it('при выходе снимает регистрацию телефона и адрес этой учётки на её сервере', async () => {
	const { commands, exchanges } = bridge();
	await unsubscribePush('https://second.example.invalid');
	expect(commands).toMatchObject([{ op: 'remove', account: 'second' }]);
	expect(commands.some((command) => command.op === 'disable')).toBe(false);
	expect(exchanges).toEqual([
		{
			path: 'https://second.example.invalid/api/v1/push/subscribe',
			method: 'DELETE',
			token: 'Bearer second-test',
			body: { endpoint: endpoint('second') }
		}
	]);
});

it('после выхода с одного сервера второй вход по-прежнему публикуется', async () => {
	const { commands, exchanges } = bridge();
	await unsubscribePush('https://second.example.invalid');
	commands.length = 0;
	exchanges.length = 0;
	await setAndroidPushEnabled(true);
	expect(commands.some((command) => command.op === 'disable')).toBe(false);
	expect(exchanges).toContainEqual({
		path: '/api/v1/push/subscribe',
		method: 'POST',
		token: 'Bearer first-test',
		body: { endpoint: endpoint('first'), p256dh: 'first', auth: 'key' }
	});
});

it('отказ моста возвращает причина «bridge», второй вход настраивается', async () => {
	// Повторный вход создаёт новую запись с signed_in_at — прежняя остаётся в
	// списке выходов (logout-guard) и синхронизацию не блокирует.
	fixture.sessions[1] = { ...fixture.sessions[1], signed_in_at: '2026-12-02T00:00:00Z' };
	const { commands, exchanges } = bridge({ failEnsureFor: 'second' });
	const status = await setAndroidPushEnabled(true);
	expect(status.enabled).toBe(true);
	expect(status.sync?.failures).toEqual([{ host: 'second.example.invalid', kind: 'bridge' }]);
	expect(status.sync?.anyRegistered).toBe(true);
	expect(commands.filter((command) => command.op === 'ensure')).toMatchObject([
		{ account: 'first' },
		{ account: 'second' }
	]);
	expect(exchanges).toContainEqual({
		path: '/api/v1/push/subscribe',
		method: 'POST',
		token: 'Bearer first-test',
		body: { endpoint: endpoint('first'), p256dh: 'first', auth: 'key' }
	});
});

it('недоступный сервер входа возвращает причина «server»', async () => {
	fixture.sessions[1] = { ...fixture.sessions[1], signed_in_at: '2026-12-02T00:00:00Z' };
	fixture.failInstanceFor = ['https://second.example.invalid'];
	const { commands } = bridge();
	const status = await setAndroidPushEnabled(true);
	expect(status.enabled).toBe(true);
	expect(status.sync?.failures).toEqual([{ host: 'second.example.invalid', kind: 'server' }]);
	expect(status.sync?.anyRegistered).toBe(true);
	// Мост для второго входа не спрашивался: сервер не ответил раньше.
	expect(commands.filter((command) => command.op === 'ensure')).toMatchObject([
		{ account: 'first' }
	]);
});

it('когда не ответили все серверы, настроенных входов нет', async () => {
	const { commands } = bridge();
	fixture.failInstanceFor = ['', 'https://second.example.invalid'];
	const status = await setAndroidPushEnabled(true);
	// Мост не спрашивался ни для одного входа: серверы не ответили раньше.
	expect(commands.filter((command) => command.op === 'ensure')).toEqual([]);
	expect(status.sync?.failures).toEqual([
		{ host: 'localhost:3000', kind: 'server' },
		{ host: 'second.example.invalid', kind: 'server' }
	]);
	expect(status.sync?.anyRegistered).toBe(false);
});

it('чтение подписки у доставщика не создаёт её', async () => {
	const { commands } = bridge();
	expect(await androidPushHasRegistration()).toBe(true);
	expect(commands.filter((command) => command.op === 'ensure')).toEqual([]);
});

it('без подписки у доставщика чтение возвращает false', async () => {
	const { commands } = bridge({ noRegistration: true });
	expect(await androidPushHasRegistration()).toBe(false);
	expect(commands.filter((command) => command.op === 'ensure')).toEqual([]);
});

it('ожидание подписки после подтверждения адреса: появляется со второго опроса', async () => {
	// Доставщик возвращает результат подтверждения раньше NEW_ENDPOINT;
	// чтение подписки сначала пусто, затем — с endpoint. Ждём её, а не
	// откатываем включение.
	bridge({ noRegistration: true });
	let reads = 0;
	const target = (window as typeof window & { __wyndPush?: unknown }).__wyndPush as {
		onmessage: ((event: { data: string }) => void) | null;
		postMessage(raw: string): void;
	};
	const original = target.postMessage.bind(target);
	target.postMessage = (raw: string) => {
		const request = JSON.parse(raw);
		if (request.op === 'registration') {
			reads += 1;
			const result =
				reads === 1
					? {}
					: {
							subscription: {
								endpoint: 'https://push.example.invalid/up',
								p256dh: 'a',
								auth: 'b'
							},
							published: ''
						};
			target.onmessage?.({ data: JSON.stringify({ id: request.id, result }) });
			return;
		}
		original(raw);
	};
	expect(await waitForAndroidRegistration(2000)).toBe(true);
	expect(reads).toBeGreaterThan(1);
});

it('endpointServer: origin endpoint, только https', () => {
	expect(endpointServer('https://push.example.invalid/upabc?up=1')).toBe(
		'https://push.example.invalid'
	);
	expect(endpointServer('https://push.example.invalid:8443/upabc')).toBe(
		'https://push.example.invalid:8443'
	);
	expect(endpointServer('http://push.example.invalid/upabc')).toBeNull();
	expect(endpointServer('')).toBeNull();
	expect(endpointServer(undefined)).toBeNull();
	expect(endpointServer('not a url')).toBeNull();
});

it('androidPushCurrentServer: сервер подписки, а не адрес по умолчанию', async () => {
	// Доставщик по умолчанию стоит на другом адресе: именно это и различает
	// многосерверность — строка показывает, куда идут уведомления приложения.
	bridge({ servers: { active: 'https://other.example.invalid' } });
	expect(await androidPushCurrentServer()).toBe('https://push.example.invalid');
});

it('androidPushCurrentServer: без подписки — null', async () => {
	bridge({ noRegistration: true });
	expect(await androidPushCurrentServer()).toBeNull();
});

it('androidPushCurrentServer: сервер подписки текущего входа', async () => {
	bridge({
		endpointFor: {
			first: 'https://push.first.example.invalid/upaaa',
			second: 'https://push.second.example.invalid/upbbb'
		}
	});
	expect(await androidPushCurrentServer('')).toBe('https://push.first.example.invalid');
	expect(await androidPushCurrentServer(window.location.origin)).toBe(
		'https://push.first.example.invalid'
	);
	expect(await androidPushCurrentServer('https://missing.example.invalid')).toBeNull();
	expect(await androidPushCurrentServer('https://second.example.invalid')).toBe(
		'https://push.second.example.invalid'
	);
});

it('ensure передаёт push_server входа в доставщик', async () => {
	const { commands } = bridge();
	await setAndroidPushEnabled(true);
	const servers = commands
		.filter((command) => command.op === 'ensure')
		.map((command) => command.server);
	expect(servers).toContain('https://push.example.invalid');
	expect(servers).toContain('https://second-push.example.invalid');
});

it('старый сервер без push_server: поле server не отправляется', async () => {
	// Совместимость: сервер Wynd прежних выпусков не знает push_server.
	// Мост должен получить запрос без server и оставить умолчание
	// доставщика — иначе старый сервер с новым APK сломал бы подписку.
	fixture.noPushServer = true;
	const { commands } = bridge();
	await setAndroidPushEnabled(true);
	const ensures = commands.filter((command) => command.op === 'ensure');
	expect(ensures.length).toBeGreaterThan(0);
	expect(ensures.every((command) => command.server === undefined)).toBe(true);
});

it('первое включение: без активного сервера регистрация ждёт подтверждения адреса', async () => {
	// Живой прогон 08.12: active до ensure пуст, а сервер входа назначает
	// push_server. Регистрация в этот момент отвечает «No default server» и
	// тратит ожидание впустую — адрес сначала подтверждают, и только
	// повторный проход (active уже задан) создаёт подписку.
	const { commands, options } = bridge({
		enabled: false,
		servers: { installed: true, selected: true, active: '' },
		endpointLater: true
	});
	const before = await setAndroidPushEnabled(true);
	expect(before.enabled).toBe(true);
	expect(before.sync?.anyRegistered).toBe(false);
	expect(before.sync?.failures).toEqual([]);
	expect(commands.some((command) => command.op === 'ensure')).toBe(false);
	// Подтверждение адреса состоялось: доставщик теперь активен.
	if (options.servers) options.servers.active = 'https://push.example.invalid';
	const after = await setAndroidPushEnabled(true);
	expect(after.sync?.anyRegistered).toBe(true);
	expect(commands.some((command) => command.op === 'registration')).toBe(true);
});

it('androidPushAttention: всё настроено — баннер не нужен', async () => {
	expect(await androidPushAttention()).toBeNull();
});

it('androidPushAttention: доставщик выключен', async () => {
	bridge({ enabled: false });
	expect(await androidPushAttention()).toBe('disabled');
});

it('androidPushAttention: нет системного разрешения', async () => {
	bridge({ enabled: true, permission: true });
	expect(await androidPushAttention()).toBe('permission');
});

it('androidPushAttention: доставщик не установлен', async () => {
	bridge({ enabled: true, servers: { installed: false } });
	expect(await androidPushAttention()).toBe('distributor');
});

it('androidPushAttention: выбран чужой доставщик', async () => {
	bridge({ enabled: true, servers: { selected: false } });
	expect(await androidPushAttention()).toBe('distributor');
});

it('androidPushAttention: нет активного push-сервера', async () => {
	bridge({ enabled: true, servers: { active: '' } });
	expect(await androidPushAttention()).toBe('server');
});

it('androidPushAttention: нет подписки у доставщика', async () => {
	bridge({ enabled: true, noRegistration: true });
	expect(await androidPushAttention()).toBe('disabled');
});

it('androidPushBannerDismissed: сначала false', () => {
	expect(androidPushBannerDismissed()).toBe(false);
});

it('androidPushBannerDismissed: первый «Позже» — до перезапуска, true', () => {
	dismissAndroidPushBanner();
	expect(androidPushBannerDismissed()).toBe(true);
});

it('androidPushBannerDismissed: после первого «Позже» новый запуск показывает баннер снова', () => {
	dismissAndroidPushBanner();
	sessionStorage.clear();
	expect(androidPushBannerDismissed()).toBe(false);
});

it('androidPushBannerDismissed: два «Позже» подряд — навсегда (localStorage)', () => {
	dismissAndroidPushBanner();
	dismissAndroidPushBanner();
	expect(androidPushBannerDismissed()).toBe(true);
	sessionStorage.clear();
	expect(androidPushBannerDismissed()).toBe(true);
});

it('C218: «Позже» в разных запусках становится постоянным', () => {
	// Первый запуск: нажали «Позже» — баннер скрыт до перезапуска.
	dismissAndroidPushBanner();
	expect(androidPushBannerDismissed()).toBe(true);
	// Перезапуск: sessionStorage пуст, баннер снова на месте.
	sessionStorage.clear();
	expect(androidPushBannerDismissed()).toBe(false);
	// Второй запуск: нажали «Позже» ещё раз — теперь навсегда.
	dismissAndroidPushBanner();
	// Третий запуск: баннер не возвращается.
	sessionStorage.clear();
	expect(androidPushBannerDismissed()).toBe(true);
});

it('dismissAndroidPushBanner: идемпотентен для «навсегда»', () => {
	dismissAndroidPushBanner();
	dismissAndroidPushBanner();
	dismissAndroidPushBanner();
	expect(androidPushBannerDismissed()).toBe(true);
});
