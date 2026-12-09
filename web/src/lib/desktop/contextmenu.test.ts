import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	isDesktopWindow,
	isEditableTarget,
	rightClickMenusEnabled,
	shouldSuppressContextMenu
} from './contextmenu';

function setDesktopWindow(on: boolean) {
	if (on) document.documentElement.classList.add('desktop-window');
	else document.documentElement.classList.remove('desktop-window');
}

function setMatchMedia(matches: boolean) {
	vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches }));
}

afterEach(() => {
	document.documentElement.classList.remove('desktop-window');
	delete (window as unknown as { __wyndDesktop?: { origin: string } }).__wyndDesktop;
	vi.unstubAllGlobals();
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
		(window as unknown as { __wyndDesktop?: { origin: string } }).__wyndDesktop = {
			origin: 'https://home.example.org'
		};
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

describe('rightClickMenusEnabled (plan 80, шаг 1 — ПК-браузер)', () => {
	it('true в окне Настольного', () => {
		setDesktopWindow(true);
		expect(rightClickMenusEnabled()).toBe(true);
	});

	it('false вне окна без fine pointer', () => {
		setMatchMedia(false);
		expect(rightClickMenusEnabled()).toBe(false);
	});

	it('true в браузере/PWA на ПК (fine pointer)', () => {
		setMatchMedia(true);
		expect(rightClickMenusEnabled()).toBe(true);
	});

	it('окно имеет приоритет над matchMedia', () => {
		setDesktopWindow(true);
		setMatchMedia(false);
		expect(rightClickMenusEnabled()).toBe(true);
	});
});
