import { afterEach, describe, expect, it } from 'vitest';
import { isDesktopWindow, isEditableTarget, shouldSuppressContextMenu } from './contextmenu';

function setDesktopWindow(on: boolean) {
	if (on) document.documentElement.classList.add('desktop-window');
	else document.documentElement.classList.remove('desktop-window');
}

afterEach(() => {
	document.documentElement.classList.remove('desktop-window');
	delete (window as unknown as { __wyndDesktop?: { origin: string } }).__wyndDesktop;
});

describe('contextmenu в окне Настольного', () => {
	it('вне окна подавление не работает', () => {
		const div = document.createElement('div');
		document.body.appendChild(div);
		expect(isDesktopWindow()).toBe(false);
		expect(shouldSuppressContextMenu(div)).toBe(false);
		document.body.removeChild(div);
	});

	it('в окне подавление работает на обычном элементе', () => {
		setDesktopWindow(true);
		const div = document.createElement('div');
		document.body.appendChild(div);
		expect(isDesktopWindow()).toBe(true);
		expect(shouldSuppressContextMenu(div)).toBe(true);
		document.body.removeChild(div);
	});

	it('мост оболочки тоже считается окном', () => {
		(window as unknown as { __wyndDesktop?: { origin: string } }).__wyndDesktop = { origin: 'https://home.example.org' };
		const div = document.createElement('div');
		document.body.appendChild(div);
		expect(isDesktopWindow()).toBe(true);
		document.body.removeChild(div);
	});

	it('поле ввода не подавляется', () => {
		setDesktopWindow(true);
		const input = document.createElement('input');
		const textarea = document.createElement('textarea');
		document.body.append(input, textarea);
		expect(isEditableTarget(input)).toBe(true);
		expect(isEditableTarget(textarea)).toBe(true);
		expect(shouldSuppressContextMenu(input)).toBe(false);
		expect(shouldSuppressContextMenu(textarea)).toBe(false);
		document.body.removeChild(input);
		document.body.removeChild(textarea);
	});

	it('contenteditable подавление не работает', () => {
		setDesktopWindow(true);
		const div = document.createElement('div');
		div.setAttribute('contenteditable', 'true');
		document.body.appendChild(div);
		expect(isEditableTarget(div)).toBe(true);
		expect(shouldSuppressContextMenu(div)).toBe(false);
		document.body.removeChild(div);
	});

	it('input внутри контейнера: shouldSuppress смотрит ближайший input', () => {
		setDesktopWindow(true);
		const wrap = document.createElement('div');
		const input = document.createElement('input');
		wrap.appendChild(input);
		document.body.appendChild(wrap);
		expect(shouldSuppressContextMenu(input)).toBe(false);
		expect(shouldSuppressContextMenu(wrap)).toBe(true);
		document.body.removeChild(wrap);
	});
});
