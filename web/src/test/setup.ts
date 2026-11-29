import 'fake-indexeddb/auto';
import { afterEach, beforeEach, vi } from 'vitest';
import { closeDb } from '$lib/idb/db';

function mockMatchMedia(matches = false) {
	return {
		matches,
		media: '',
		onchange: null,
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
		addListener: vi.fn(),
		removeListener: vi.fn(),
		dispatchEvent: vi.fn()
	};
}

function installMatchMedia() {
	const media = mockMatchMedia();
	const fn = vi.fn(() => media);
	vi.stubGlobal('matchMedia', fn);
	Object.defineProperty(window, 'matchMedia', {
		writable: true,
		configurable: true,
		value: fn
	});
}

installMatchMedia();

beforeEach(() => {
	vi.stubGlobal('navigator', { ...navigator, onLine: false });
	installMatchMedia();
	// jsdom 30.1 сам объявляет createObjectURL, но его реализация не принимает
	// Blob из Node («Cannot read properties of undefined (_buffer)»): в тестах
	// адреса всегда подставные.
	URL.createObjectURL = vi.fn(() => 'blob:mock');
	URL.revokeObjectURL = vi.fn();
});

afterEach(async () => {
	await closeDb();
	vi.unstubAllGlobals();
	installMatchMedia();
	vi.resetModules();
});
