// Контекстное меню в Wynd (план 80, шаг 1; уточнение владельца 08.12 —
// единый опыт на ПК): в окне Настольного меню браузера подавляется целиком
// (вне полей ввода); в браузере и PWA на компьютере меню браузера остаётся
// везде, кроме элементов со своим меню — на них правый щелчок открывает
// меню приложения. На тач-устройствах всё как прежде: меню по удержанию.

import { desktopBridge } from './bridge';

/** В окне ли мы (мост оболочки или класс `desktop-window` из app.html). */
export function isDesktopWindow(): boolean {
	if (typeof document === 'undefined') return false;
	if (document.documentElement.classList.contains('desktop-window')) return true;
	// Ранний кадр: класс ещё не поставлен, но мост уже есть.
	return desktopBridge() !== undefined;
}

/** Мышь на ПК: есть точный указатель и наведение (браузер/PWA, не телефон). */
export function finePointer(): boolean {
	if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
	try {
		return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
	} catch {
		return false;
	}
}

/**
 * Правый щелчок открывает меню «длинного нажатия»:
 * - в окне Настольного (как было);
 * - в браузере и PWA на ПК (fine pointer).
 * Тач-устройства: как прежде, меню по удержанию.
 */
export function rightClickMenusEnabled(): boolean {
	return isDesktopWindow() || finePointer();
}

/** Поле ввода или выделяемый текст — системное меню правки остаётся (решение 4). */
export function isEditableTarget(target: EventTarget | null): boolean {
	if (!(target instanceof Element)) return false;
	const editable = target.closest('input, textarea, [contenteditable]');
	if (!editable) return false;
	if (editable instanceof HTMLInputElement || editable instanceof HTMLTextAreaElement) {
		return true;
	}
	const value = editable.getAttribute('contenteditable');
	return value === '' || value === 'true' || value === 'plaintext-only';
}

/** Подавлять ли меню браузера для этого события. */
export function shouldSuppressContextMenu(target: EventTarget | null): boolean {
	if (!isDesktopWindow()) return false;
	return !isEditableTarget(target);
}

/** Обработчик `contextmenu`: отменяет меню браузера вне полей ввода. */
export function suppressContextMenu(e: MouseEvent): void {
	if (!shouldSuppressContextMenu(e.target)) return;
	e.preventDefault();
}

/** Подписка на `contextmenu` документа. Возвращает функцию отписки. */
export function installDesktopContextMenu(): () => void {
	if (typeof document === 'undefined') return () => {};
	const handler = (e: MouseEvent) => suppressContextMenu(e);
	document.addEventListener('contextmenu', handler);
	return () => document.removeEventListener('contextmenu', handler);
}
