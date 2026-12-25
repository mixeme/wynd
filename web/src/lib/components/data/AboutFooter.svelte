<script lang="ts">
	import Hint from '$ui/forms/Hint.svelte';
	import { appVersion } from '$lib/appinfo';
	import { sourceUrl } from '$lib/instance/source.svelte';
	import { androidUpdate } from '$lib/android/update.svelte';
	import { desktopVersion, loadDesktopVersion } from '$lib/desktop/version.svelte';

	// Подвал «Wynd x.y · AGPL-3.0 · исходный код · лицензии» (план 47, 2.21):
	// низ настроек приложения и панели администратора. Адрес исходников
	// экран загружает сам (loadSourceUrl) — подвал его только показывает.
	// Версия оболочки («приложение 0.1.26» у Android и «приложение 0.5.28»
	// у Настольного, 15.12) появляется после ответа моста; в браузере и PWA
	// сегмента нет. У панели администратора (не у настроек) версию берёт
	// сервер — GET /api/v1/instance — потому что клиентская сборка может
	// быть устаревше, а сервер уже на новой версии; без prop останется
	// версия, вшитая в клиента.
	let {
		wrap = false,
		class: className = '',
		serverVersion
	}: {
		/** Ссылки второй строкой (узкий экран телефона). */
		wrap?: boolean;
		class?: string;
		/** Версия сервера из /api/v1/instance: показывается вместо версии клиента. */
		serverVersion?: string;
	} = $props();

	loadDesktopVersion();
</script>

<Hint centered class={className}>
	{#if serverVersion}
		Wynd {serverVersion}
	{:else}
		Wynd {appVersion}{#if androidUpdate.version}{' · приложение '}{androidUpdate.version}{/if}{#if desktopVersion()}{' · приложение '}{desktopVersion()}{/if}
	{/if}
	· AGPL-3.0{#if wrap}<br />{:else}{' · '}{/if}
	<a class="under" href={sourceUrl()}>исходный код</a> ·
	<a class="under" href="/THIRD_PARTY_LICENSES.txt">лицензии компонентов</a>
</Hint>
