import { mount, unmount } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import DayCard from './DayCard.svelte';

function makeTarget() {
	return document.createElement('div');
}

describe('DayCard', () => {
	// 1. coverUrl — нормальный случай: img рендерится при валидном URL
	it('renders PhotoPlaceholder with img when coverUrl is provided', () => {
		const target = makeTarget();
		const onClick = vi.fn();
		const instance = mount(DayCard, {
			target,
			props: {
				title: 'Тестовая дата',
				subtitle: 'Автор',
				onclick: onClick,
				coverUrl: 'https://example.com/cover.jpg'
			}
		});
		const placeholder = target.querySelector('.ph-empty');
		expect(placeholder).toBeNull(); // нет пустой placeholder — есть картинка
		const img = target.querySelector('img');
		expect(img).not.toBeNull();
		expect(img!.getAttribute('src')).toBe('https://example.com/cover.jpg');
		unmount(instance);
	});

	// 2. coverUrl — пустая строка: img НЕ рендерится, render `empty` placeholder
	it('renders PhotoPlaceholder empty variant when coverUrl is empty', () => {
		const target = makeTarget();
		const onClick = vi.fn();
		const instance = mount(DayCard, {
			target,
			props: {
				title: 'Тестовая дата',
				subtitle: 'Автор',
				onclick: onClick,
				coverUrl: ''
			}
		});
		const placeholder = target.querySelector('.ph-empty');
		expect(placeholder).not.toBeNull(); // пустая placeholder
		const img = target.querySelector('img');
		expect(img).toBeNull(); // img нет
		unmount(instance);
	});

	// 3. coverUrl — пробелы: img НЕ рендерится
	it('renders PhotoPlaceholder empty variant when coverUrl is whitespace', () => {
		const target = makeTarget();
		const onClick = vi.fn();
		const instance = mount(DayCard, {
			target,
			props: {
				title: 'Тестовая дата',
				subtitle: 'Автор',
				onclick: onClick,
				coverUrl: '   '
			}
		});
		const placeholder = target.querySelector('.ph-empty');
		expect(placeholder).not.toBeNull(); // пустая placeholder
		const img = target.querySelector('img');
		expect(img).toBeNull(); // img нет
		unmount(instance);
	});

	// 4. coverUrl — валидный URL с пробелами внутри: img рендерится (trim оставляет содержимое)
	it('renders PhotoPlaceholder with img when coverUrl has non-whitespace content after trim', () => {
		const target = makeTarget();
		const onClick = vi.fn();
		const instance = mount(DayCard, {
			target,
			props: {
				title: 'Тестовая дата',
				subtitle: 'Автор',
				onclick: onClick,
				coverUrl: '  https://example.com/cover.jpg  '
			}
		});
		const placeholder = target.querySelector('.ph-empty');
		expect(placeholder).toBeNull(); // нет пустой placeholder
		const img = target.querySelector('img');
		expect(img).not.toBeNull();
		expect(img!.getAttribute('src')).toBe('  https://example.com/cover.jpg  ');
		unmount(instance);
	});

	// 5. cover и coverUrl оба отсутствуют: render `empty` placeholder
	it('renders PhotoPlaceholder empty variant when cover and coverUrl are undefined', () => {
		const target = makeTarget();
		const onClick = vi.fn();
		const instance = mount(DayCard, {
			target,
			props: {
				title: 'Тестовая дата',
				subtitle: 'Автор',
				onclick: onClick
			}
		});
		const placeholder = target.querySelector('.ph-empty');
		expect(placeholder).not.toBeNull(); // пустая placeholder
		const img = target.querySelector('img');
		expect(img).toBeNull(); // img нет
		unmount(instance);
	});

	// 6. cover (без coverUrl): render PhotoPlaceholder variant={cover}
	it('renders PhotoPlaceholder with variant when cover is provided', () => {
		const target = makeTarget();
		const onClick = vi.fn();
		const instance = mount(DayCard, {
			target,
			props: {
				title: 'Тестовая дата',
				subtitle: 'Автор',
				onclick: onClick,
				cover: 'some_cover_variant_value'
			}
		});
		// Поскольку PhotoPlaceholder с `variant` не классом и не явным д классом —
		// проверяем наличие `.pic` с содержимым variant, без `img` и без `.ph-empty`
		const variantPlaceholder = target.querySelector('.pic');
		expect(variantPlaceholder).not.toBeNull(); // есть .pic с variant
		const emptyPlaceholder = target.querySelector('.ph-empty');
		expect(emptyPlaceholder).toBeNull(); // нет пустой
		const img = target.querySelector('img');
		expect(img).toBeNull(); // нет img
		unmount(instance);
	});
});
