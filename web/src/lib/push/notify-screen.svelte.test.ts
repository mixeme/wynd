import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { mount, unmount } from 'svelte';
import NotifyPage from '../../routes/settings/app/notify/+page.svelte';
import { androidPushServers } from '$lib/android/push';

vi.mock('$app/navigation', () => ({
	goto: vi.fn(),
	beforeNavigate: vi.fn(),
	afterNavigate: vi.fn()
}));
vi.mock('$lib/navigation/up', () => ({ closePanel: vi.fn(), navigateBack: vi.fn() }));
vi.mock('$lib/desktop/bridge', () => ({ desktopBridge: () => undefined }));
vi.mock('$lib/android/bridge', () => ({ androidPort: () => undefined }));
vi.mock('$lib/session/session.svelte', () => ({
	loadSessions: async () => [],
	isDark: () => false
}));
vi.mock('$lib/instance/serverCard', () => ({
	loadServerCard: async () => ({ info: undefined }),
	loadServerCardCached: async () => ({ info: undefined })
}));
vi.mock('$lib/android/push', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/android/push')>();
	return {
		...actual,
		androidPushAvailable: () => true,
		androidPushStatus: async () => ({ enabled: true, allowed: true, reason: '' }),
		androidPushServers: vi.fn(),
		androidBuiltinStatus: async () => ({ mode: 'off' }),
		androidPushInstallState: async () => ({ state: 'idle' })
	};
});
vi.mock('$lib/push/push', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/push/push')>();
	return {
		...actual,
		androidPushHasRegistration: async () => true,
		androidPushCurrentServer: async () => 'https://push.example.invalid'
	};
});

let instance: ReturnType<typeof mount> | undefined;
let root: HTMLElement;

afterEach(async () => {
	if (instance) await unmount(instance);
	root?.remove();
	instance = undefined;
});

it('C228: сохранённая подписка без адреса показывает пояснение при выключенном тумблере', async () => {
	const address = 'https://push.example.invalid';
	vi.mocked(androidPushServers).mockResolvedValue({
		installed: true,
		selected: true,
		servers: [{ address, active: false }]
	});
	root = document.createElement('div');
	document.body.append(root);
	instance = mount(NotifyPage, { target: root });
	await vi.waitFor(() => expect(root.textContent).toContain('Сервер уведомлений не выбран'));
	expect(root.textContent).toContain('Не выбран');
	expect(root.textContent).not.toContain('включено');
	vi.mocked(androidPushServers).mockResolvedValue({
		installed: true,
		selected: true,
		active: address,
		servers: [{ address, active: true }]
	});
	window.dispatchEvent(new Event('wynd:android-resume'));
	await vi.waitFor(() => expect(root.textContent).toContain('включено'));
	expect(root.textContent).not.toContain('Сервер уведомлений не выбран');
});
