// Подавление контекстного меню браузера в окне Настольного (план 80, шаг 1а).
// Вне окна (браузер, PWA, Android) ничего не меняется: там меню браузера
// остаётся, а длинное нажатие работает как прежде.

import { desktopBridge } from './bridge';

/** В окне ли мы (мост оболочки или класс `desktop-window` из app.html). */
export function isDesktopWindow(): boolean {
	if (typeof document === 'undefined') return false;
	if (document.documentElement.classList.contains('desktop-window')) return true;
	// Ранний кадр: класс ещё не поставлен, но мост уже есть.
	return desktopBridge() !== undefined;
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
