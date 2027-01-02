import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CircleSettingsNav from './CircleSettingsNav.svelte';

const mocks = vi.hoisted(() => ({
	fetchSettings: vi.fn(),
	loadCached: vi.fn(),
	resolveOrigin: vi.fn(),
	registerRefetch: vi.fn()
}));

vi.mock('$app/state', () => ({
	page: { params: { id: 'circle' }, url: new URL('http://localhost/circles/circle/settings') }
}));
vi.mock('$app/navigation', () => ({
	goto: vi.fn(),
	beforeNavigate: vi.fn(),
	afterNavigate: vi.fn()
}));
vi.mock('$lib/circles/origin', () => ({ resolveCircleOrigin: mocks.resolveOrigin }));
vi.mock('$lib/circles/settings', () => ({
	fetchCircleSettings: mocks.fetchSettings,
	loadSettingsBundleCached: mocks.loadCached
}));
vi.mock('$lib/sync/sync', () => ({ registerRefetch: mocks.registerRefetch }));

const restricted = ['Пригласить', 'Живые ссылки', 'Место и архив', 'Перенести на другой сервер'];

describe('wide circle settings permissions', () => {
	let target: HTMLElement;
	let component: ReturnType<typeof mount> | undefined;
	let refresh: () => Promise<void>;
	const unregister = vi.fn();

	beforeEach(() => {
		vi.resetAllMocks();
		mocks.resolveOrigin.mockResolvedValue('');
		mocks.registerRefetch.mockImplementation(({ refetch }) => {
			refresh = refetch;
			return unregister;
		});
		target = document.createElement('div');
		document.body.append(target);
	});

	afterEach(async () => {
		if (component) await unmount(component);
		component = undefined;
		target.remove();
	});

	function visibleRestricted() {
		return restricted.filter((label) => target.textContent?.includes(label));
	}

	function open() {
		component = mount(CircleSettingsNav, { target });
		flushSync();
	}

	it.each([
		{ owner: false, policy: 'owner', status: 'active', expected: [] },
		{ owner: false, policy: 'all', status: 'active', expected: restricted.slice(0, 2) },
		{ owner: false, policy: 'all', status: 'left_with_access', expected: [] },
		{ owner: true, policy: 'owner', status: 'active', expected: restricted }
	])(
		'shows applicable actions for $status / $owner / $policy',
		async ({ owner, policy, status, expected }) => {
			mocks.fetchSettings.mockResolvedValue({ is_owner: owner, invite_who: policy, status });
			open();
			expect(visibleRestricted()).toEqual([]);
			await vi.waitFor(() => {
				expect(target.textContent).toContain('Кто вы в этом круге');
				expect(visibleRestricted()).toEqual(expected);
			});
			expect(mocks.fetchSettings).toHaveBeenCalledWith('', 'circle');
		}
	);

	it('updates the open menu when synced permissions change', async () => {
		mocks.fetchSettings.mockResolvedValue({ is_owner: false, invite_who: 'all', status: 'active' });
		open();
		await vi.waitFor(() => expect(visibleRestricted()).toEqual(restricted.slice(0, 2)));
		mocks.fetchSettings.mockResolvedValue({
			is_owner: false,
			invite_who: 'owner',
			status: 'active'
		});
		await refresh();
		flushSync();
		expect(visibleRestricted()).toEqual([]);
		await unmount(component!);
		component = undefined;
		expect(unregister).toHaveBeenCalledOnce();
	});
});
