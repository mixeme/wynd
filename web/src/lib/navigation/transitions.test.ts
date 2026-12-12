import { describe, expect, it, vi } from 'vitest';

// Узкий экран (splitLayout false) — поведение по умолчанию.
vi.mock('$lib/session/layout.svelte', () => ({
	splitLayout: () => false,
	layoutMode: () => 'phone',
	initLayoutMode: () => () => {}
}));

import { isCircleTabPath, shouldAnimateScreenTransition } from './transitions';

describe('shouldAnimateScreenTransition', () => {
	it('анимирует реальную смену экрана', () => {
		expect(shouldAnimateScreenTransition({ pathname: '/' }, { pathname: '/settings' })).toBe(true);
	});

	it('не анимирует при первом входе (нет исходного адреса)', () => {
		expect(shouldAnimateScreenTransition(undefined, { pathname: '/' })).toBe(false);
	});

	it('не анимирует при отсутствии цели', () => {
		expect(shouldAnimateScreenTransition({ pathname: '/' }, undefined)).toBe(false);
	});

	it('не анимирует, если путь не поменялся (фильтры, ?post=)', () => {
		expect(
			shouldAnimateScreenTransition({ pathname: '/circles/abc' }, { pathname: '/circles/abc' })
		).toBe(false);
	});

	it('не анимирует при переключении вкладок круга', () => {
		expect(
			shouldAnimateScreenTransition({ pathname: '/circles/abc' }, { pathname: '/circles/abc/days' })
		).toBe(false);
		expect(
			shouldAnimateScreenTransition(
				{ pathname: '/circles/abc/grid' },
				{ pathname: '/circles/abc/map' }
			)
		).toBe(false);
	});

	it('анимирует переход между разными кругами (узкий экран)', () => {
		expect(
			shouldAnimateScreenTransition({ pathname: '/circles/abc' }, { pathname: '/circles/xyz' })
		).toBe(true);
	});
});

describe('shouldAnimateScreenTransition (широкий интерфейс)', () => {
	vi.resetModules();
	vi.doMock('$lib/session/layout.svelte', () => ({
		splitLayout: () => true,
		layoutMode: () => 'full',
		initLayoutMode: () => () => {}
	}));

	it('не анимирует смену круга — список слева остаётся на месте', async () => {
		const mod = await import('./transitions');
		expect(
			mod.shouldAnimateScreenTransition({ pathname: '/circles/abc' }, { pathname: '/circles/xyz' })
		).toBe(false);
	});

	it('анимирует переход на другой экран', async () => {
		const mod = await import('./transitions');
		expect(
			mod.shouldAnimateScreenTransition({ pathname: '/circles/abc' }, { pathname: '/settings' })
		).toBe(true);
	});
});

describe('isCircleTabPath', () => {
	it('узнаёт пути вкладок круга', () => {
		expect(isCircleTabPath('/circles/abc')).toBe(true);
		expect(isCircleTabPath('/circles/abc/days')).toBe(true);
		expect(isCircleTabPath('/circles/abc/responses')).toBe(true);
	});
	it('отсекает чужие пути', () => {
		expect(isCircleTabPath('/')).toBe(false);
		expect(isCircleTabPath('/circles/abc/settings')).toBe(false);
		expect(isCircleTabPath('/settings')).toBe(false);
	});
});
