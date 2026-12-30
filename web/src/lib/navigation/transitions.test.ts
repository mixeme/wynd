import { describe, expect, it, vi } from 'vitest';

// Узкий экран (splitLayout false) — поведение по умолчанию.
vi.mock('$lib/session/layout.svelte', () => ({
	splitLayout: () => false,
	layoutMode: () => 'phone',
	initLayoutMode: () => () => {}
}));

import {
	isCircleTabPath,
	shouldAnimateScreenTransition,
	skipAuthorScreenTransition
} from './transitions';

describe('skipAuthorScreenTransition (C263)', () => {
	it('пропускает свой переход при системной анимации жеста iOS (hasUAVisualTransition)', () => {
		expect(
			skipAuthorScreenTransition({
				type: 'popstate',
				event: { hasUAVisualTransition: true }
			})
		).toBe(true);
	});

	it('не пропускает обычный popstate без системной анимации', () => {
		expect(
			skipAuthorScreenTransition({
				type: 'popstate',
				event: { hasUAVisualTransition: false }
			})
		).toBe(false);
		expect(skipAuthorScreenTransition({ type: 'popstate' })).toBe(false);
	});

	it('не применяет флаг системной анимации к программным переходам (goto/ссылка)', () => {
		expect(
			skipAuthorScreenTransition({
				type: 'goto',
				event: { hasUAVisualTransition: true }
			})
		).toBe(false);
	});

	it('не анимирует служебный откат отменённого шага истории', () => {
		expect(
			skipAuthorScreenTransition({
				type: 'popstate',
				event: { hasUAVisualTransition: false },
				rollback: true
			})
		).toBe(true);
	});
});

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

describe('isCirclePanelTransition (C255, широкий интерфейс)', () => {
	it('для разных кругов — true (включая вкладки и настройки A → круг B), для одного круга и не-кругов — false', async () => {
		vi.resetModules();
		vi.doMock('$lib/session/layout.svelte', () => ({
			splitLayout: () => true,
			layoutMode: () => 'full',
			initLayoutMode: () => () => {}
		}));
		const mod = await import('./transitions');
		// Смена кругов — панельный переход, а не root.
		expect(
			mod.isCirclePanelTransition({ pathname: '/circles/a' }, { pathname: '/circles/b' })
		).toBe(true);
		expect(
			mod.isCirclePanelTransition({ pathname: '/circles/a/days' }, { pathname: '/circles/b/map' })
		).toBe(true);
		expect(
			mod.isCirclePanelTransition({ pathname: '/circles/a/settings' }, { pathname: '/circles/b' })
		).toBe(true);
		expect(mod.isCirclePanelTransition({ pathname: '/circles' }, { pathname: '/circles/b' })).toBe(
			true
		);
		expect(
			mod.shouldAnimateScreenTransition({ pathname: '/circles/a' }, { pathname: '/circles/b' })
		).toBe(false);
		expect(
			mod.shouldAnimateScreenTransition(
				{ pathname: '/circles/a/settings' },
				{ pathname: '/circles/b' }
			)
		).toBe(false);

		// Внутри одного круга или вне широкого каркаса — обычные правила.
		expect(
			mod.isCirclePanelTransition({ pathname: '/circles/a' }, { pathname: '/circles/a/days' })
		).toBe(false);
		expect(
			mod.isCirclePanelTransition({ pathname: '/circles/a' }, { pathname: '/circles/a/settings' })
		).toBe(false);
		expect(
			mod.isCirclePanelTransition({ pathname: '/circles/a' }, { pathname: '/circles/new' })
		).toBe(false);
		expect(mod.isCirclePanelTransition({ pathname: '/circles/a' }, { pathname: '/settings' })).toBe(
			false
		);
		expect(mod.isCirclePanelTransition({ pathname: '/circles/a' }, undefined)).toBe(false);
	});

	it('на узком окне (splitLayout false) панельного перехода нет', async () => {
		vi.resetModules();
		vi.doMock('$lib/session/layout.svelte', () => ({
			splitLayout: () => false,
			layoutMode: () => 'phone',
			initLayoutMode: () => () => {}
		}));
		const mod = await import('./transitions');
		expect(
			mod.isCirclePanelTransition({ pathname: '/circles/a' }, { pathname: '/circles/b' })
		).toBe(false);
	});
});
