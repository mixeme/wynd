import { describe, expect, it, vi } from 'vitest';
import { ctrlEnterSubmit, enterSubmit } from './enter';

function key(init: KeyboardEventInit): KeyboardEvent {
	return new KeyboardEvent('keydown', { cancelable: true, ...init });
}

// Инвариант: Enter в поле отправляет действие, остальные клавиши и ввод IME —
// нет. Без этого Enter на экране входа молча ничего не делал (26.11).
describe('enterSubmit', () => {
	it('зовёт действие по Enter и гасит браузерную отправку', () => {
		const fn = vi.fn();
		const event = key({ key: 'Enter' });
		enterSubmit(fn)(event);
		expect(fn).toHaveBeenCalledOnce();
		expect(event.defaultPrevented).toBe(true);
	});

	it('не трогает другие клавиши', () => {
		const fn = vi.fn();
		for (const name of ['Tab', 'a', 'NumpadEnter', 'Escape']) {
			enterSubmit(fn)(key({ key: name }));
		}
		expect(fn).not.toHaveBeenCalled();
	});

	it('не отправляет во время ввода IME', () => {
		const fn = vi.fn();
		enterSubmit(fn)(key({ key: 'Enter', isComposing: true }));
		const legacy = key({ key: 'Enter' });
		Object.defineProperty(legacy, 'keyCode', { value: 229 });
		enterSubmit(fn)(legacy);
		expect(fn).not.toHaveBeenCalled();
	});
});

// Инвариант Ctrl+Enter: в многострочном поле он отправляет, а обычный Enter
// остаётся переносом строки (правило wynd.html). В окне Настольного отправки
// с клавиатуры не было вовсе (владелец, 03.12).
describe('ctrlEnterSubmit', () => {
	it('зовёт действие по Ctrl+Enter и гасит вставку переноса', () => {
		const fn = vi.fn();
		const event = key({ key: 'Enter', ctrlKey: true });
		ctrlEnterSubmit(fn)(event);
		expect(fn).toHaveBeenCalledOnce();
		expect(event.defaultPrevented).toBe(true);
	});

	it('на Mac то же делает Cmd+Enter (metaKey)', () => {
		const fn = vi.fn();
		const event = key({ key: 'Enter', metaKey: true });
		ctrlEnterSubmit(fn)(event);
		expect(fn).toHaveBeenCalledOnce();
		expect(event.defaultPrevented).toBe(true);
	});

	it('обычный Enter не трогает — это перенос строки', () => {
		const fn = vi.fn();
		const event = key({ key: 'Enter' });
		ctrlEnterSubmit(fn)(event);
		expect(fn).not.toHaveBeenCalled();
		expect(event.defaultPrevented).toBe(false);
	});

	it('Shift+Enter и Enter с Alt — тоже перенос строки', () => {
		const fn = vi.fn();
		ctrlEnterSubmit(fn)(key({ key: 'Enter', shiftKey: true }));
		ctrlEnterSubmit(fn)(key({ key: 'Enter', altKey: true }));
		expect(fn).not.toHaveBeenCalled();
	});

	it('другие клавиши с Ctrl не отправляют', () => {
		const fn = vi.fn();
		for (const name of ['Tab', 'a', 'NumpadEnter', 'Escape']) {
			ctrlEnterSubmit(fn)(key({ key: name, ctrlKey: true }));
		}
		expect(fn).not.toHaveBeenCalled();
	});

	it('не отправляет во время ввода IME', () => {
		const fn = vi.fn();
		ctrlEnterSubmit(fn)(key({ key: 'Enter', ctrlKey: true, isComposing: true }));
		const legacy = key({ key: 'Enter', ctrlKey: true });
		Object.defineProperty(legacy, 'keyCode', { value: 229 });
		ctrlEnterSubmit(fn)(legacy);
		expect(fn).not.toHaveBeenCalled();
	});
});
