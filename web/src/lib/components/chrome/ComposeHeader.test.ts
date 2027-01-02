import { existsSync, readFileSync } from 'node:fs';
import { flushSync, mount, unmount } from 'svelte';
import { describe, expect, it } from 'vitest';
import ComposeHeader from './ComposeHeader.svelte';

function render(props: Record<string, unknown> = {}): HTMLElement {
	const target = document.createElement('div');
	const instance = mount(ComposeHeader, {
		target,
		props: { title: 'Кадр', publishLabel: 'Готово', ...props }
	});
	flushSync();
	const copy = target.cloneNode(true) as HTMLElement;
	unmount(instance);
	return copy;
}

describe('ComposeHeader', () => {
	// Правило C98: однострочная шапка — 48 px (4 + 40 + 4), без нижней распорки.
	it('компактная полоса — одна строка без запаса снизу', () => {
		const bar = render().querySelector('.cbar');
		expect(bar).not.toBeNull();
		expect(bar?.querySelectorAll(':scope > div')).toHaveLength(1);
		expect(bar?.querySelector('.top.compose-top')).not.toBeNull();
	});

	it('некомпактная полоса (правка, очередь) сохраняет нижний запас', () => {
		const bar = render({ compact: false }).querySelector('.cbar');
		expect(bar?.querySelectorAll(':scope > div')).toHaveLength(2);
	});

	it('название и действия на месте', () => {
		const el = render({ canPublish: true });
		expect(el.querySelector('.t')?.textContent).toBe('Кадр');
		expect(el.querySelector('.act')?.textContent).toBe('Отмена');
		expect(el.querySelector('.rt')?.textContent).toBe('Готово');
		expect(el.querySelector('.rt')?.hasAttribute('disabled')).toBe(false);
	});

	it('без готового кадра действие выключено', () => {
		expect(render().querySelector('.rt')?.hasAttribute('disabled')).toBe(true);
	});
});

describe('ComposeHeader: промежуток при крупном системном шрифте (остаток C98)', () => {
	const cssPath = existsSync('src/lib/styles/ui.css')
		? 'src/lib/styles/ui.css'
		: 'web/src/lib/styles/ui.css';
	const css = readFileSync(cssPath, 'utf8');
	it('полоса редактора — flex с зазором 8 px и несклеиваемыми кнопками, высота по правилу C98', () => {
		const block = css.match(/\.cbar \.top\.compose-top \{[^}]*\}/)?.[0] ?? '';
		expect(block).toContain('display: flex');
		expect(block).toContain('gap: 8px');
		expect(block).not.toContain('gap: 0');
		const rt = css.match(/\.cbar \.top\.compose-top \.rt \{[^}]*\}/)?.[0] ?? '';
		expect(rt).toContain('white-space: nowrap');
		const t = css.match(/\.cbar \.top\.compose-top \.t \{[^}]*\}/)?.[0] ?? '';
		expect(t).toContain('min-width: 0');
		expect(t).toContain('text-overflow: ellipsis');
	});
});
