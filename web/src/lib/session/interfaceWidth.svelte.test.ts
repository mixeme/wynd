import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	getAppSettings: vi.fn(),
	saveAppSettings: vi.fn()
}));

vi.mock('$lib/idb/db', () => ({
	getAppSettings: mocks.getAppSettings,
	saveAppSettings: mocks.saveAppSettings
}));

import {
	INTERFACE_WIDTH_KEY,
	initInterfaceWidth,
	interfaceWidth,
	interfaceWidthClass,
	setInterfaceWidth
} from './interfaceWidth.svelte';

// C213, план 82: по умолчанию интерфейс тянется на всю ширину — теперь везде,
// где включился широкий каркас, а не только в окне Настольного. Только явная
// настройка `readable` возвращает принятый вид плана 76 (каркас 1060 по
// центру, панель 720). Настройка живёт в общих AppSettings и дублируется в
// localStorage для первого кадра.
describe('interface width', () => {
	beforeEach(() => {
		localStorage.clear();
		mocks.saveAppSettings.mockReset();
	});

	it('defaults to stretch before settings are read', () => {
		expect(interfaceWidth()).toBe('stretch');
		expect(interfaceWidthClass()).toBe('wide-stretch');
	});

	it('reads readable from the saved settings and mirrors it for the first frame', async () => {
		mocks.getAppSettings.mockResolvedValue({ theme: 'system', desktop_width: 'readable' });

		await initInterfaceWidth();

		expect(interfaceWidth()).toBe('readable');
		expect(interfaceWidthClass()).toBe('wide-readable');
		expect(localStorage.getItem(INTERFACE_WIDTH_KEY)).toBe('readable');
	});

	it('saves the choice without dropping the other app settings', async () => {
		mocks.getAppSettings.mockResolvedValue({ theme: 'dark', avatar_shape: 'square' });

		await setInterfaceWidth('readable');

		expect(interfaceWidth()).toBe('readable');
		expect(mocks.saveAppSettings).toHaveBeenCalledWith({
			theme: 'dark',
			avatar_shape: 'square',
			desktop_width: 'readable'
		});
		expect(localStorage.getItem(INTERFACE_WIDTH_KEY)).toBe('readable');
	});
});
