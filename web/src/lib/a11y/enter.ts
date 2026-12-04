/**
 * Enter в поле запускает главное действие экрана: вход по почте, регистрацию,
 * смену адреса. После набора почты Enter — привычный способ, целиться в кнопку
 * мышью или Tab'ом не нужно (владелец, 26.11: в окне Настольного Enter не
 * отправлял код).
 *
 * `isComposing` — Enter подтверждает ввод иероглифа в IME; отправлять рано.
 * `keyCode === 229` — то же в старых WebView, где `isComposing` не выставлен.
 */
export function enterSubmit(fn: () => void) {
	return (event: KeyboardEvent) => {
		if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
		event.preventDefault();
		fn();
	};
}

/**
 * Ctrl+Enter (на Mac — Cmd+Enter) отправляет из многострочного поля: в полосе
 * ленты, в комментарии, в новой записи и в правке. Обычный Enter там переносит
 * строку, и отправка была только кнопкой — в окне Настольного с клавиатуры
 * приходилось целиться мышью (владелец, 03.12: «нет отправки по Ctrl+Enter»).
 *
 * Барьеры IME те же, что у `enterSubmit`: сочетание во время набора иероглифа
 * не отправляет. `metaKey` — та же привычка на Mac, где Ctrl заменяет Cmd.
 */
export function ctrlEnterSubmit(fn: () => void) {
	return (event: KeyboardEvent) => {
		if (event.key !== 'Enter' || (!event.ctrlKey && !event.metaKey)) return;
		if (event.isComposing || event.keyCode === 229) return;
		event.preventDefault();
		fn();
	};
}
