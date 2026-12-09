import { mount, tick, unmount } from 'svelte';
import { describe, expect, it } from 'vitest';
import SearchField from './SearchField.svelte';

function mountField(props: { value?: string; placeholder?: string } = {}) {
	const target = document.createElement('div');
	document.body.appendChild(target);
	const instance = mount(SearchField, {
		target,
		props: { placeholder: 'Поиск', ...props }
	});
	return {
		target,
		instance,
		done: () => {
			unmount(instance);
			target.remove();
		}
	};
}

describe('SearchField', () => {
	it('пустое поле — без крестика очистки', () => {
		const f = mountField();
		expect(f.target.querySelector('.sfield-clear')).toBeNull();
		f.done();
	});

	it('с текстом — крестик есть и подписан', () => {
		const f = mountField({ value: 'яблон' });
		const clear = f.target.querySelector('.sfield-clear');
		expect(clear).not.toBeNull();
		expect(clear?.getAttribute('aria-label')).toBe('Очистить поле поиска');
		f.done();
	});

	it('крестик очищает поле и исчезает', async () => {
		const f = mountField({ value: 'яблон' });
		const input = f.target.querySelector<HTMLInputElement>('.sfield input');
		expect(input?.value).toBe('яблон');
		f.target.querySelector<HTMLButtonElement>('.sfield-clear')?.click();
		// DOM обновляется на микрозадаче Svelte, а не в самом обработчике.
		await tick();
		expect(input?.value).toBe('');
		expect(f.target.querySelector('.sfield-clear')).toBeNull();
		f.done();
	});

	it('нативный крестик Chromium скрыт стилями', () => {
		// Само правило живёт в ui.css; здесь — что поле остаётся type=search
		// (иначе снимать декорации было бы нечего).
		const f = mountField({ value: 'текст' });
		expect(f.target.querySelector<HTMLInputElement>('.sfield input')?.type).toBe('search');
		f.done();
	});
});
