// Общие Wynd UI читают состояние страницы SvelteKit из `$app/state`. Оболочка
// Настольного — не SvelteKit: маршрутов нет, переходами управляет App.svelte.
// Заглушка нужна проверке типов и сборке, чтобы `$app/state` разрешался так же,
// как `$app/navigation` (см. app-navigation.ts).
export type ReadonlyURL = URL;
export type ReadonlyURLSearchParams = URLSearchParams;

const initial = typeof location === 'undefined' ? 'http://wynd.local/' : location.href;

export const page = {
	url: new URL(initial),
	params: {} as Record<string, string | undefined>,
	state: {} as Record<string, unknown>
};
