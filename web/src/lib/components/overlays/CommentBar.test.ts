import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CommentBar from './CommentBar.svelte';

// Ctrl+Enter отправляет из полосы комментария, обычный Enter — переносит
// строку (правило wynd.html). Владелец 03.12: в окне Настольного отправки с
// клавиатуры не было — приходилось целиться в кнопку «Отправить».

let target: HTMLElement | undefined;
let instance: ReturnType<typeof mount> | undefined;

function render(props: Record<string, unknown> = {}): HTMLTextAreaElement {
	target = document.createElement('div');
	document.body.append(target);
	instance = mount(CommentBar, { target, props: { placeholder: 'Написать в журнал…', ...props } });
	flushSync();
	const field = target.querySelector('textarea');
	if (!field) throw new Error('поля ввода нет');
	return field;
}

function press(field: HTMLTextAreaElement, init: KeyboardEventInit): KeyboardEvent {
	const event = new KeyboardEvent('keydown', {
		key: 'Enter',
		bubbles: true,
		cancelable: true,
		...init
	});
	field.dispatchEvent(event);
	return event;
}

afterEach(async () => {
	if (instance) await unmount(instance);
	instance = undefined;
	target?.remove();
	target = undefined;
});

describe('CommentBar — отправка с клавиатуры', () => {
	it('Ctrl+Enter отправляет набранное', () => {
		const onsend = vi.fn();
		const field = render({ value: 'Привет', onsend });
		const event = press(field, { key: 'Enter', ctrlKey: true });
		expect(onsend).toHaveBeenCalledTimes(1);
		// Перенос строки в поле не вставляется: сочетание — действие, а не текст.
		expect(event.defaultPrevented).toBe(true);
	});

	it('Cmd+Enter на Mac тоже отправляет', () => {
		const onsend = vi.fn();
		const field = render({ value: 'Привет', onsend });
		press(field, { key: 'Enter', metaKey: true });
		expect(onsend).toHaveBeenCalledTimes(1);
	});

	it('обычный Enter не отправляет — это перенос строки', () => {
		const onsend = vi.fn();
		const field = render({ value: 'Привет', onsend });
		const event = press(field, { key: 'Enter' });
		expect(onsend).not.toHaveBeenCalled();
		expect(event.defaultPrevented).toBe(false);
	});

	it('пустое поле не отправляет, даже с вложением нет', () => {
		const onsend = vi.fn();
		const field = render({ value: '', onsend });
		press(field, { key: 'Enter', ctrlKey: true });
		expect(onsend).not.toHaveBeenCalled();
	});

	it('вложение без слов отправляется так же, как кнопкой', () => {
		const onsend = vi.fn();
		const field = render({ value: '', pending: [{ key: 'k1', name: 'note.txt' }], onsend });
		press(field, { key: 'Enter', ctrlKey: true });
		expect(onsend).toHaveBeenCalledTimes(1);
	});

	it('пока идёт отправка, второе сочетание не создаёт вторую запись', () => {
		const onsend = vi.fn();
		const field = render({ value: 'Привет', busy: true, onsend });
		press(field, { key: 'Enter', ctrlKey: true });
		expect(onsend).not.toHaveBeenCalled();
	});

	it('другие клавиши с Ctrl ничего не делают', () => {
		const onsend = vi.fn();
		const field = render({ value: 'Привет', onsend });
		press(field, { key: 'a', ctrlKey: true });
		expect(onsend).not.toHaveBeenCalled();
	});
});
