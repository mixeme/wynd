// Подставная страница для моков $app/state: настоящий page — реактивный
// объект Svelte 5, поэтому тесты не могут подменить его стором. Меняем url
// здесь, компонент перерисовывается.
export const page = $state<{
	url: URL;
	params: Record<string, string>;
	state: Record<string, unknown>;
}>({
	url: new URL('http://localhost/'),
	params: {},
	state: {}
});

export function setPageUrl(url: URL): void {
	page.url = url;
}
