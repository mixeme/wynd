import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	applyDesktopUpdate,
	checkDesktopUpdate,
	desktopUpdateNote,
	desktopUpdateSupported,
	type DesktopUpdateInfo
} from './update';

interface Bag {
	__wyndDesktop?: { origin: string };
	go?: { main?: { App?: { CheckSelfUpdate?: () => Promise<DesktopUpdateInfo> } } };
}

function bag(): Bag {
	return window as unknown as Bag;
}

function setApp(check?: () => Promise<DesktopUpdateInfo>): void {
	bag().__wyndDesktop = { origin: 'https://home.example.org' };
	bag().go = { main: { App: check ? { CheckSelfUpdate: check } : {} } };
}

afterEach(() => {
	delete bag().__wyndDesktop;
	delete bag().go;
	vi.restoreAllMocks();
});

describe('desktopUpdateSupported', () => {
	it('в браузере без моста строки нет', () => {
		expect(desktopUpdateSupported()).toBe(false);
	});

	it('со старым мостом без метода строки нет', () => {
		setApp();
		expect(desktopUpdateSupported()).toBe(false);
	});

	it('с мостом и методом строка есть', () => {
		setApp(async () => ({ available: false }));
		expect(desktopUpdateSupported()).toBe(true);
	});
});

describe('checkDesktopUpdate', () => {
	it('без моста возвращает null и ничего не шлёт', async () => {
		const post = vi.spyOn(window.parent, 'postMessage');
		expect(await checkDesktopUpdate()).toBeNull();
		expect(post).not.toHaveBeenCalled();
	});

	it('новая версия: возвращает выпуск и просит оболочку показать полосу', async () => {
		const found: DesktopUpdateInfo = {
			available: true,
			version: '0.5.23',
			notes: ['Исправление'],
			attestation: 'https://github.com/mixeme/wynd/attestations'
		};
		setApp(async () => found);
		const post = vi.spyOn(window.parent, 'postMessage');
		expect(await checkDesktopUpdate()).toEqual(found);
		expect(post).toHaveBeenCalledWith(
			{ type: 'wynd:show-update', update: found },
			window.location.origin
		);
	});

	it('новее нет: возвращает ответ и полосу не показывает', async () => {
		setApp(async () => ({ available: false }));
		const post = vi.spyOn(window.parent, 'postMessage');
		expect(await checkDesktopUpdate()).toEqual({ available: false });
		expect(post).not.toHaveBeenCalled();
	});

	it('проверка не удалась: возвращает failed и полосу не показывает', async () => {
		setApp(async () => ({ available: false, failed: true }));
		const post = vi.spyOn(window.parent, 'postMessage');
		expect(await checkDesktopUpdate()).toEqual({ available: false, failed: true });
		expect(post).not.toHaveBeenCalled();
	});

	it('выпуск без номера не показывает полосу', async () => {
		setApp(async () => ({ available: true }));
		const post = vi.spyOn(window.parent, 'postMessage');
		expect(await checkDesktopUpdate()).toEqual({ available: true });
		expect(post).not.toHaveBeenCalled();
	});

	it('пустой ответ моста — null', async () => {
		setApp((async () => null) as unknown as () => Promise<DesktopUpdateInfo>);
		expect(await checkDesktopUpdate()).toBeNull();
	});

	it('ошибка моста пробрасывается', async () => {
		setApp(async () => {
			throw new Error('нет связи');
		});
		await expect(checkDesktopUpdate()).rejects.toThrow('нет связи');
	});
});

describe('desktopUpdateNote', () => {
	it('состояния строки', () => {
		expect(desktopUpdateNote('idle')).toBe('Wynd проверяет обновления сам');
		expect(desktopUpdateNote('checking')).toBe('проверяем…');
		expect(desktopUpdateNote('latest')).toBe('это последняя версия');
		expect(desktopUpdateNote('failed')).toBe('не удалось проверить — попробуйте ещё раз');
		expect(desktopUpdateNote('available')).toBe('полоса обновления сверху');
	});
});

describe('applyDesktopUpdate', () => {
	it('«Обновить до X» просит оболочку поставить последний выпуск', () => {
		setApp(async () => ({ available: true, version: '0.5.23' }));
		const post = vi.spyOn(window.parent, 'postMessage');
		applyDesktopUpdate();
		expect(post).toHaveBeenCalledWith({ type: 'wynd:apply-update' }, window.location.origin);
	});

	it('без моста «Обновить» ничего не шлёт', () => {
		const post = vi.spyOn(window.parent, 'postMessage');
		applyDesktopUpdate();
		expect(post).not.toHaveBeenCalled();
	});
});
