// Версия оболочки Настольного для подвала «О приложении» (15.12): iframe зовёт
// Wails-метод App.Version() через window.parent, как автозапуск и обновления.
// В браузере и PWA метода нет — версия остаётся пустой, сегмента в подвале нет.

let version = $state('');

export function desktopVersion(): string {
	return version;
}

interface DesktopVersionApp {
	Version(): Promise<string>;
}

/** Метод версии оболочки из window.parent; нет моста — undefined. */
export function desktopVersionApp(): DesktopVersionApp | undefined {
	if (typeof window === 'undefined') return undefined;
	const top = window.parent as unknown as { go?: { main?: { App?: DesktopVersionApp } } };
	const app = top.go?.main?.App;
	return app && typeof app.Version === 'function' ? app : undefined;
}

/** Читает версию оболочки один раз; без моста и после ответа — ничего. */
export function loadDesktopVersion(): void {
	if (version) return;
	const app = desktopVersionApp();
	if (!app) return;
	app
		.Version()
		.then((found) => {
			if (typeof found === 'string' && found) version = found;
		})
		.catch(() => {
			/* Оболочка ушла или ответила отказом — сегмент не показываем. */
		});
}
