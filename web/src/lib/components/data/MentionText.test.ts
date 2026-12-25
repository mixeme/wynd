import { mount, unmount } from 'svelte';
import { describe, expect, it } from 'vitest';
import MentionText from './MentionText.svelte';

function makeTarget() {
	return document.createElement('div');
}

describe('MentionText', () => {
	// 1. simple text without mentions — рендер на месте, без лишних переносов.
	// Пробелы шаблона в этой позиции компилятор выбрасывает: разметка может
	// быть многострочной (prettier), видимого whitespace это не добавляет.
	it('renders plain text without extra whitespace from template markup', () => {
		const target = makeTarget();
		const instance = mount(MentionText, { target, props: { body: 'привет, мир' } });
		const span = target.querySelector('span.mention-text');
		expect(span).not.toBeNull();
		expect(span?.textContent).toBe('привет, мир');
		// Нет начального или конечного пробела/переноса от шаблона
		expect(span?.textContent).not.toMatch(/^[\s\uFEFF]+|[\s\uFEFF]+$/);
		unmount(instance);
	});

	// 2. mention — @имя в span.men
	it('renders @mention inside <span class="men">', () => {
		const target = makeTarget();
		const instance = mount(MentionText, { target, props: { body: 'привет @мама!' } });
		const men = target.querySelector('span.men');
		expect(men).not.toBeNull();
		expect(men?.textContent).toBe('@мама');
		unmount(instance);
	});

	// 3. multiline — переносы строк текста сохранены (pre-wrap)
	it('preserves line breaks typed by user (pre-wrap)', () => {
		const target = makeTarget();
		const instance = mount(MentionText, {
			target,
			props: { body: 'первая строка\nвторая строка' }
		});
		const span = target.querySelector('span.mention-text');
		expect(span?.textContent).toBe('первая строка\nвторая строка');
		unmount(instance);
	});

	// 4. empty body — компонент рендерится без ошибок
	it('renders empty body without crashing', () => {
		const target = makeTarget();
		const instance = mount(MentionText, { target, props: { body: '' } });
		const span = target.querySelector('span.mention-text');
		expect(span).not.toBeNull();
		expect(span?.textContent).toBe('');
		unmount(instance);
	});

	// 5. body with only mentions
	it('renders multiple mentions', () => {
		const target = makeTarget();
		const instance = mount(MentionText, { target, props: { body: '@мама @папа' } });
		const menSpans = target.querySelectorAll('span.men');
		expect(menSpans.length).toBe(2);
		expect(menSpans[0].textContent).toBe('@мама');
		expect(menSpans[1].textContent).toBe('@папа');
		unmount(instance);
	});
});
