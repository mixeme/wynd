import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Модуль хранит версию один на файл: изолируем тесты через resetModules
// и динамический импорт (как archive.test.ts). Динамический импорт в холодном
// кеше идёт секунды — таймаут теста поднят до 15 с.
function setApp(app: unknown): void {
	(window as unknown as { go?: unknown }).go = app ? { main: { App: app } } : undefined;
}

describe('Версия Настольного для подвала', () => {
	beforeEach(() => {
		vi.resetModules();
		setApp(undefined);
	});

	afterEach(() => {
		setApp(undefined);
	});

	it(
		'без оболочки версия остаётся пустой',
		async () => {
			const { desktopVersion, loadDesktopVersion } = await import('./version.svelte');
			loadDesktopVersion();
			expect(desktopVersion()).toBe('');
		},
		15_000
	);

	it(
		'метод оболочки отвечает — версия показана',
		async () => {
			const { desktopVersion, loadDesktopVersion } = await import('./version.svelte');
			const Version = vi.fn(() => Promise.resolve('0.5.28'));
			setApp({ Version });
			loadDesktopVersion();
			await vi.waitFor(() => expect(desktopVersion()).toBe('0.5.28'));
			expect(Version).toHaveBeenCalledTimes(1);
		},
		15_000
	);

	it(
		'повторный вызов не перечитывает версию',
		async () => {
			const { desktopVersion, loadDesktopVersion } = await import('./version.svelte');
			const Version = vi.fn(() => Promise.resolve('0.5.28'));
			setApp({ Version });
			loadDesktopVersion();
			await vi.waitFor(() => expect(desktopVersion()).toBe('0.5.28'));
			loadDesktopVersion();
			expect(Version).toHaveBeenCalledTimes(1);
		},
		15_000
	);

	it(
		'отказ оболочки не показывает сегмент',
		async () => {
			const { desktopVersion, loadDesktopVersion } = await import('./version.svelte');
			setApp({ Version: vi.fn(() => Promise.reject(new Error('gone'))) });
			loadDesktopVersion();
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect(desktopVersion()).toBe('');
		},
		15_000
	);
});
