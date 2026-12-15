// Версия оболочки Настольного для подвала «О приложении» (15.12): iframe зовёт
// Wails-метод App.Version() через window.parent, как автозапуск и обновления.
// В браузере и PWA метода нет — версия остаётся пустой, сегмента в подвале нет.

let version = $state('');

export function desktopVersion(): string {
	return version;
}

/** Читает версию оболочки один раз; без моста ничего не делает. */
export function loadDesktopVersion(): void {
	if (typeof window === 'undefined' || version) return;
	const top = window.parent as unknown as {
		go?: { main?: { App?: { Version(): Promise<string> } } };
	};
	const app = top.go?.main?.App;
	if (!app || typeof app.Version !== 'function') return;
	app.Version()
		.then((found) => {
			if (typeof found === 'string' && found) version = found;
		})
		.catch(() => {
			/* Оболочка ушла или ответила отказом — сегмент не показываем. */
		});
}
