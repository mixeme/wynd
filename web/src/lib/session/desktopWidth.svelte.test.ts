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
	DESKTOP_WIDTH_KEY,
	desktopWidth,
	desktopWidthClass,
	initDesktopWidth,
	setDesktopWidth
} from './desktopWidth.svelte';

// C213: окно Настольного по умолчанию тянет интерфейс на всю ширину. Только
// явная настройка `readable` оставляет читаемую колонку 720; настройка живёт
// в общих AppSettings и дублируется в localStorage для первого кадра.
describe('desktop width', () => {
	beforeEach(() => {
		localStorage.clear();
		mocks.saveAppSettings.mockReset();
	});

	it('defaults to stretch before settings are read', () => {
		expect(desktopWidth()).toBe('stretch');
		expect(desktopWidthClass()).toBe('desktop-stretch');
	});

	it('reads readable from the saved settings and mirrors it for the first frame', async () => {
		mocks.getAppSettings.mockResolvedValue({ theme: 'system', desktop_width: 'readable' });

		await initDesktopWidth();

		expect(desktopWidth()).toBe('readable');
		expect(desktopWidthClass()).toBe('desktop-readable');
		expect(localStorage.getItem(DESKTOP_WIDTH_KEY)).toBe('readable');
	});

	it('saves the choice without dropping the other app settings', async () => {
		mocks.getAppSettings.mockResolvedValue({ theme: 'dark', avatar_shape: 'square' });

		await setDesktopWidth('readable');

		expect(desktopWidth()).toBe('readable');
		expect(mocks.saveAppSettings).toHaveBeenCalledWith({
			theme: 'dark',
			avatar_shape: 'square',
			desktop_width: 'readable'
		});
		expect(localStorage.getItem(DESKTOP_WIDTH_KEY)).toBe('readable');
	});
});
