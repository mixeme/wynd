<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { navigateBack } from '$lib/navigation/up';
	import { detailEntryOptions } from '$lib/navigation/detailEntry';
	import { plural, WORD } from '$lib/format/plural';
	import AboutFooter from '$ui/data/AboutFooter.svelte';
	import { onMount } from 'svelte';
	import SettingsRow from '$ui/data/SettingsRow.svelte';
	import FormLayout from '$lib/layouts/FormLayout.svelte';
	import { loadSourceUrl } from '$lib/instance/source.svelte';
	import { loadSessions } from '$lib/session/session.svelte';
	import { appUpdate, applyAppUpdate, checkAppUpdate } from '$lib/session/appUpdate.svelte';
	import { desktopBridge } from '$lib/desktop/bridge';
	import {
		applyDesktopUpdate,
		checkDesktopUpdate,
		desktopUpdateNote,
		type DesktopUpdateState
	} from '$lib/desktop/update';
	import {
		androidUpdate,
		androidUpdateNote,
		applyAndroidUpdate,
		checkAndroidUpdate
	} from '$lib/android/update.svelte';

	// План 76: на широком окне это левая колонка настроек, на телефоне —
	// сам экран «Настройки». Содержимое одно и то же.
	let subtitle = $state('нет серверов');

	const path = $derived(page.url.pathname.replace(/\/+$/, '') || '/');
	const hasDetail = $derived(path !== '/settings');
	const inServers = $derived(path === '/settings/servers' || path.startsWith('/settings/servers/'));
	const inApp = $derived(path === '/settings/app' || path.startsWith('/settings/app/'));
	const inNews = $derived(path === '/settings/news' || path.startsWith('/settings/news/'));

	onMount(async () => {
		// Ссылку на исходники даёт сервер, с которого открыт клиент (LIC-2).
		loadSourceUrl();
		// Только число: имена серверов — на экране «Серверы» (C44).
		const sessions = await loadSessions();
		if (sessions.length) subtitle = plural(sessions.length, WORD.server);
	});

	// Обновить приложение сразу, не дожидаясь следующего запуска (C19).
	let checking = $state(false);
	let result = $state<'available' | 'latest' | 'failed' | 'downloading' | ''>('');
	async function check() {
		checking = true;
		result = '';
		result = await checkAppUpdate(() => (result = 'downloading'));
		checking = false;
	}
	// Ход установки нового воркера: сколько файлов оболочки уже в кэше.
	// Проценты показываем только пока идёт загрузка, иначе строка «Проверить
	// обновления» осталась бы с прежним счётом после сбоя установки.
	const updatePercent = $derived(
		appUpdate.total > 0 ? Math.min(100, Math.round((appUpdate.done / appUpdate.total) * 100)) : 0
	);
	// Строка отвечает на месте своей подписью (кадры 7.1–7.5).
	const updateNote = $derived(
		result === 'downloading'
			? appUpdate.total > 0
				? `скачиваем ${updatePercent} %…`
				: 'загружаем новую версию…'
			: checking
				? 'проверяем…'
				: result === 'latest'
					? 'это последняя версия'
						: result === 'failed'
							? 'не удалось проверить — попробуйте ещё раз'
							: 'Wynd проверяет обновления сам'
	);

	// Настольное окно: ручная проверка обновления (план 77). Строка живёт в
	// общем списке настроек, как у Android и PWA: нажатие проверяет, а при
	// готовом обновлении запускает установку; ход показывает полоса оболочки.
	const desktop = desktopBridge();
	let desktopState = $state<DesktopUpdateState>('idle');
	let desktopVersion = $state('');
	const desktopChecking = $derived(desktopState === 'checking');
	const desktopTitle = $derived(
		desktopState === 'available' && desktopVersion
			? `Обновить до ${desktopVersion}`
			: 'Проверить обновления'
	);
	const desktopNote = $derived(desktopUpdateNote(desktopState));

	async function checkDesktop() {
		if (desktopChecking) return;
		desktopState = 'checking';
		desktopVersion = '';
		try {
			const found = await checkDesktopUpdate();
			if (!found || found.failed) {
				desktopState = 'failed';
				return;
			}
			if (found.available && found.version) {
				desktopVersion = found.version;
				desktopState = 'available';
				return;
			}
			desktopState = 'latest';
		} catch {
			// Мост ответил отказом: строка говорит «не удалось», полосы нет.
			desktopState = 'failed';
		}
	}

	function goBack() {
		void navigateBack();
	}

	// Раздел из левого списка: первый открывает новую запись истории, смена
	// раздела заменяет — «Назад» не мотает открытые разделы.
	function openSection(target: string) {
		if (path === target) return;
		goto(target, detailEntryOptions(hasDetail));
	}
</script>

<FormLayout shell app title="Настройки" onback={goBack}>
	<SettingsRow
		class="mt-8"
		icon="key"
		title="Серверы"
		{subtitle}
		selected={inServers}
		onclick={() => openSection('/settings/servers')}
	/>
	<SettingsRow
		icon="bell"
		title="Приложение"
		subtitle="уведомления, место, тема"
		selected={inApp}
		onclick={() => openSection('/settings/app')}
	/>
	<SettingsRow
		icon="day"
		title="Что нового в Wynd"
		selected={inNews}
		onclick={() => openSection('/settings/news')}
	/>
	{#if androidUpdate.supported}
		<SettingsRow
			icon="download"
			title={androidUpdate.available
				? `Обновить до ${androidUpdate.nextVersion}`
				: 'Проверить обновления'}
			subtitle={androidUpdateNote()}
			chevron={false}
			opacity={androidUpdate.busy || androidUpdate.installing || androidUpdate.blocked
				? 0.55
				: undefined}
			onclick={androidUpdate.busy || androidUpdate.installing || androidUpdate.blocked
				? undefined
				: () => void (androidUpdate.available ? applyAndroidUpdate() : checkAndroidUpdate())}
		/>
	{:else if desktop}
		<SettingsRow
			icon="download"
			title={desktopTitle}
			subtitle={desktopNote}
			chevron={false}
			opacity={desktopChecking ? 0.55 : undefined}
			onclick={desktopChecking
				? undefined
				: () =>
						void (desktopState === 'available' ? applyDesktopUpdate() : checkDesktop())}
		/>
	{:else if appUpdate.supported}
		{#if appUpdate.pending}
			<SettingsRow
				icon="download"
				title="Обновить до новой версии"
				subtitle={appUpdate.applying ? 'перезагружаемся…' : 'Wynd откроется заново'}
				chevron={false}
				opacity={appUpdate.applying ? 0.55 : undefined}
				onclick={appUpdate.applying ? undefined : () => void applyAppUpdate()}
			/>
		{:else}
			<SettingsRow
				icon="download"
				title="Проверить обновления"
				subtitle={updateNote}
				chevron={false}
				opacity={checking ? 0.55 : undefined}
				onclick={checking ? undefined : () => void check()}
			/>
		{/if}
	{/if}
	<AboutFooter wrap class="mt-16" />
</FormLayout>
