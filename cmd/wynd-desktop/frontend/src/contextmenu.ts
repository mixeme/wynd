// Контекстное меню браузера в окне Настольного (план 80, шаг 1а).
// Оболочка — отдельный документ от клиента в iframe: подавляем меню здесь,
// не затрагивая поля ввода оболочки (адрес, поиск, пароль — системное меню правки).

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

export function installDesktopContextMenu(): () => void {
	if (typeof document === 'undefined') return () => {};
	const handler = (e: MouseEvent) => {
		if (isEditableTarget(e.target)) return;
		e.preventDefault();
	};
	document.addEventListener('contextmenu', handler);
	return () => document.removeEventListener('contextmenu', handler);
}
