import { afterEach, expect, it, vi } from 'vitest';
import { applyAppearance, postAndroidAppearance } from './appearance';

afterEach(() => {
	delete (window as unknown as { __wyndAppearance?: unknown }).__wyndAppearance;
});

it('работает без дополнительной возможности оболочки', () => {
	expect(() => postAndroidAppearance('#F4F0E9', '#211E1C')).not.toThrow();
});

it('передаёт только пару непрозрачных RGB без иных команд', () => {
	const postMessage = vi.fn();
	(window as unknown as { __wyndAppearance: unknown }).__wyndAppearance = { postMessage };
	postAndroidAppearance('#F4F0E9', '#211E1C');
	expect(JSON.parse(postMessage.mock.calls[0][0])).toEqual({
		status: '#F4F0E9',
		navigation: '#211E1C'
	});
	for (const color of ['transparent', '#fff', '#12345678', 'red', '#FFFFFF\n'])
		postAndroidAppearance(color, '#211E1C');
	expect(postMessage).toHaveBeenCalledTimes(1);
});

it('применяет цвет к метке theme-color и мосту оболочки', () => {
	const meta = document.createElement('meta');
	meta.setAttribute('name', 'theme-color');
	document.head.appendChild(meta);
	const postMessage = vi.fn();
	(window as unknown as { __wyndAppearance: unknown }).__wyndAppearance = { postMessage };
	applyAppearance('#3C4D83', '#F4F0E9');
	expect(meta.getAttribute('content')).toBe('#3C4D83');
	expect(JSON.parse(postMessage.mock.calls[0][0])).toEqual({
		status: '#3C4D83',
		navigation: '#F4F0E9'
	});
	meta.remove();
});

	it('без метки theme-color не падает', () => {
		document.querySelector('meta[name="theme-color"]')?.remove();
		expect(() => applyAppearance('#F4F0E9', '#211E1C')).not.toThrow();
	});

	it('с длительностью шлёт перелив на мосту оболочки', () => {
		const postMessage = vi.fn();
		(window as unknown as { __wyndAppearance: unknown }).__wyndAppearance = { postMessage };
		applyAppearance('#3C4D83', '#211E1C', 240);
		expect(JSON.parse(postMessage.mock.calls[0][0])).toEqual({
			status: '#3C4D83',
			navigation: '#211E1C',
			duration: 240
		});
	});

	it('длительность ограничена сверху и ноль не шлёт ключ duration', () => {
		const postMessage = vi.fn();
		(window as unknown as { __wyndAppearance: unknown }).__wyndAppearance = { postMessage };
		applyAppearance('#3C4D83', '#211E1C', 9999);
		expect(JSON.parse(postMessage.mock.calls[0][0])).toEqual({
			status: '#3C4D83',
			navigation: '#211E1C',
			duration: 1000
		});
		postAndroidAppearance('#3C4D83', '#211E1C', 0);
		expect(JSON.parse(postMessage.mock.calls[1][0])).toEqual({
			status: '#3C4D83',
			navigation: '#211E1C'
		});
	});
