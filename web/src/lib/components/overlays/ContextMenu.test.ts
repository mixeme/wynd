import { mount, unmount, flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ContextMenu from './ContextMenu.svelte';

// Своё контекстное меню (план 80, шаг 1): пункты, выбор, закрытие.
// Меню правки в полях ввода остаётся системным — здесь его нет.
describe('ContextMenu', () => {
	let target: HTMLElement | undefined;
	let instance: ReturnType<typeof mount> | undefined;

	const items = [
		{ id: 'copy-text', label: 'Копировать текст' },
		{ id: 'copy-link', label: 'Копировать ссылку' },
		{ id: 'delete', label: 'Удалить', danger: true },
		{ id: 'off', label: 'Недоступно', disabled: true }
	];

	function renderMenu(props: {
		items: { id: string; label: string; danger?: boolean; disabled?: boolean }[];
		open?: boolean;
		x?: number;
		y?: number;
		onselect?: (id: string) => void;
		ondismiss?: () => void;
	}): HTMLElement {
		target = document.createElement('div');
		document.body.append(target);
		instance = mount(ContextMenu, { target, props });
		flushSync();
		return target;
	}

	function menuItems(): HTMLButtonElement[] {
		return [...(target?.querySelectorAll<HTMLButtonElement>('.ctx-item') ?? [])];
	}

	afterEach(() => {
		if (instance) unmount(instance);
		target?.remove();
		instance = undefined;
		target = undefined;
	});

	it('закрытое меню ничего не рисует', () => {
		const root = renderMenu({ items, open: false });
		expect(root.querySelector('.ctx-menu')).toBeNull();
	});

	it('открытое меню рисует все пункты', () => {
		const root = renderMenu({ items, open: true, x: 10, y: 10 });
		expect(root.querySelector('.ctx-menu')).toBeTruthy();
		expect(menuItems().map((el) => el.textContent?.trim())).toEqual([
			'Копировать текст',
			'Копировать ссылку',
			'Удалить',
			'Недоступно'
		]);
	});

	it('выбор пункта зовёт onselect и закрывает меню', () => {
		const onselect = vi.fn();
		const ondismiss = vi.fn();
		const root = renderMenu({ items, open: true, x: 0, y: 0, onselect, ondismiss });
		menuItems()[0].click();
		flushSync();
		expect(onselect).toHaveBeenCalledWith('copy-text');
		expect(ondismiss).toHaveBeenCalled();
		expect(root.querySelector('.ctx-menu')).toBeNull();
	});

	it('опасный пункт помечен классом danger', () => {
		renderMenu({ items, open: true, x: 0, y: 0 });
		const del = menuItems().find((el) => el.textContent?.trim() === 'Удалить');
		expect(del?.className).toContain('danger');
	});

	it('выключенный пункт не выбирается', () => {
		const onselect = vi.fn();
		renderMenu({ items, open: true, x: 0, y: 0, onselect });
		const off = menuItems().find((el) => el.textContent?.trim() === 'Недоступно');
		expect(off?.disabled).toBe(true);
		off?.click();
		flushSync();
		expect(onselect).not.toHaveBeenCalled();
	});

	it('нажатие мимо меню закрывает его', () => {
		const ondismiss = vi.fn();
		const root = renderMenu({ items, open: true, x: 0, y: 0, ondismiss });
		const backdrop = root.querySelector<HTMLButtonElement>('.ctx-backdrop');
		backdrop?.click();
		flushSync();
		expect(ondismiss).toHaveBeenCalled();
	});

	it('Escape закрывает меню', () => {
		const ondismiss = vi.fn();
		renderMenu({ items, open: true, x: 0, y: 0, ondismiss });
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		flushSync();
		expect(ondismiss).toHaveBeenCalled();
	});

	it('меню не выходит за правый край вьюпорта', () => {
		const root = renderMenu({ items, open: true, x: 5000, y: 10 });
		const menu = root.querySelector<HTMLElement>('.ctx-menu');
		const left = Number.parseFloat(menu?.style.left ?? '0');
		expect(left).toBeLessThan(window.innerWidth);
		expect(left).toBeGreaterThanOrEqual(0);
	});

	it('меню не выходит за нижний край вьюпорта', () => {
		const root = renderMenu({ items, open: true, x: 10, y: 5000 });
		const menu = root.querySelector<HTMLElement>('.ctx-menu');
		const top = Number.parseFloat(menu?.style.top ?? '0');
		expect(top).toBeLessThan(window.innerHeight);
		expect(top).toBeGreaterThanOrEqual(0);
	});
});
