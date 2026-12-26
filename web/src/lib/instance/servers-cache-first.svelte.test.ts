import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount, type Component } from 'svelte';
import { getDb, putSnapshot, snapshotKey, type SessionRecord } from '$lib/idb/db';
import { fetchInstance, type InstanceInfo } from '$lib/auth/auth';
import { fetchCircles, type CircleListItem } from '$lib/circles/circles';
import { loadSessions, removeSession } from '$lib/session/session.svelte';
import ServersPage from '../../routes/settings/servers/+page.svelte';

// C100, «Серверы»: сессии и снимки локальны — экран не ждёт сеть. Первый
// кадр строит строки из снимков, ответы сети уточняют имена, GDPR и счёт
// кругов следом.
vi.mock('$app/navigation', () => ({
	goto: vi.fn(async () => {}),
	replaceState: vi.fn(),
	beforeNavigate: vi.fn(),
	afterNavigate: vi.fn()
}));
vi.mock('$app/state', async () => {
	return { page: { url: new URL('http://localhost/settings/servers') } };
});
vi.mock('$lib/navigation/up', () => ({ navigateBack: vi.fn(), closePanel: vi.fn() }));
vi.mock('$lib/desktop/bridge', () => ({ desktopBridge: () => undefined }));
vi.mock('$lib/android/bridge', () => ({ androidPort: () => undefined }));
const earlyLogout = vi.hoisted(() => vi.fn());
vi.mock('$lib/auth/auth', () => ({
	fetchInstance: vi.fn(),
	logoutSession: earlyLogout,
	authErrorHint: () => 'Не получилось'
}));
vi.mock('$lib/session/session.svelte', () => ({
	loadSessions: vi.fn(),
	removeSession: vi.fn(),
	// PhoneFrame спрашивает тему — светлая детерминированна.
	isDark: () => false
}));
vi.mock('$lib/sync/sync', () => ({ stopSync: vi.fn() }));
vi.mock('$lib/circles/circles', async (importOriginal) => {
	const real = await importOriginal<typeof import('$lib/circles/circles')>();
	return { ...real, fetchCircles: vi.fn() };
});

const INSTANCE: InstanceInfo = {
	name: 'Дом Ани',
	version: '0.64.0',
	registration_mode: 'invite',
	loopback: false,
	bootstrapped: true,
	allow_name_erasure: true
};

const CIRCLE = {
	id: 'c1',
	name: 'Семья',
	status: 'active',
	unread: 0,
	last_read_seq: 0
};

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((r) => (resolve = r));
	return { promise, resolve };
}

let close: (() => Promise<void>) | undefined;
let target: HTMLElement;

async function show() {
	await close?.();
	target = document.createElement('div');
	document.body.append(target);
	const component = mount(ServersPage as unknown as Component, { target });
	flushSync();
	close = async () => {
		await unmount(component);
		target.remove();
	};
	return target;
}

/** Первый кадр асинхронен (loadSessions, снимки из IndexedDB) — ждём текст. */
async function waitForText(text: string) {
	await vi.waitFor(() => expect(target.textContent).toContain(text));
}

function localSession(origin: string): SessionRecord {
	return {
		origin,
		name: '',
		email: 'anya@example.org',
		token: 't',
		account_id: 'a1',
		signed_in_at: '2026-11-30T10:00:00Z'
	};
}

beforeEach(async () => {
	const db = await getDb();
	const stores = ['sessions', 'snapshots', 'settings', 'groups', 'pins', 'street_ops'] as const;
	for (const store of stores) await db.clear(store);
	vi.mocked(fetchInstance).mockReset();
	vi.mocked(fetchCircles).mockReset();
	vi.mocked(loadSessions).mockReset();
	vi.mocked(removeSession).mockReset();
	earlyLogout.mockClear();
});

afterEach(async () => {
	await close?.();
	close = undefined;
});

describe('servers screen cache first', () => {
	it('рисует строки из снимков сразу, сеть уточняет следом', async () => {
		await putSnapshot(snapshotKey('https://one.example', 'instance', ''), {
			data: INSTANCE,
			fetched_at: Date.now()
		});
		await putSnapshot(snapshotKey('https://one.example', 'circles', '_list'), {
			data: { circles: [CIRCLE] },
			fetched_at: Date.now()
		});
		vi.mocked(loadSessions).mockResolvedValue([localSession('https://one.example')]);
		const networkInfo = deferred<InstanceInfo>();
		vi.mocked(fetchInstance).mockImplementation(() => networkInfo.promise);
		const networkCircles = deferred<CircleListItem[]>();
		vi.mocked(fetchCircles).mockImplementation(() => networkCircles.promise);

		await show();
		await waitForText('Дом Ани');
		expect(target.textContent).toContain('one.example');
		expect(target.textContent).toContain('1 круг');
		expect(target.textContent).not.toContain('Число кругов неизвестно');

		networkInfo.resolve({ ...INSTANCE, name: 'Новое имя', allow_name_erasure: false });
		networkCircles.resolve([CIRCLE, { ...CIRCLE, id: 'c2' }]);
		await vi.waitFor(() => expect(target.textContent).toContain('Новое имя'));
		await vi.waitFor(() => expect(target.textContent).toContain('2 круга'));
		expect(target.textContent).not.toContain('Дом Ани');
	});

	it('без снимков строка рисуется по сессии, круги остаются неизвестными', async () => {
		vi.mocked(loadSessions).mockResolvedValue([localSession('https://bare.example')]);
		vi.mocked(fetchInstance).mockImplementation(() => new Promise<InstanceInfo>(() => {}));
		vi.mocked(fetchCircles).mockImplementation(() => new Promise<CircleListItem[]>(() => {}));

		await show();
		await waitForText('bare.example');
		expect(target.textContent).toContain('Число кругов неизвестно');
		expect(target.textContent).not.toContain('Дом Ани');
	});

	it('при выходе отдаёт удаление подписки и отзыв токена общей операции', async () => {
		const first = localSession('https://one.example');
		const second = localSession('https://two.example');
		vi.mocked(loadSessions).mockResolvedValue([first, second]);
		vi.mocked(fetchInstance).mockResolvedValue(INSTANCE);
		vi.mocked(fetchCircles).mockResolvedValue([]);
		vi.mocked(removeSession).mockImplementation(async () => {
			vi.mocked(loadSessions).mockResolvedValue([second]);
		});
		await show();
		await waitForText('one.example');
		const button = [...target.querySelectorAll('button')].find((item) =>
			item.textContent?.includes('Выйти на этом устройстве')
		);
		expect(button).toBeTruthy();
		button?.click();
		await vi.waitFor(() => expect(removeSession).toHaveBeenCalledWith(first.origin));
		expect(earlyLogout).not.toHaveBeenCalled();
		await vi.waitFor(() => expect(target.textContent).not.toContain('one.example'));
		expect(target.textContent).toContain('two.example');
	});

});
