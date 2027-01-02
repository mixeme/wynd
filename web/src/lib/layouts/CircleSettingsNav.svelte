<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { navigateBack } from '$lib/navigation/up';
	import { detailEntryOptions } from '$lib/navigation/detailEntry';
	import { resolveCircleOrigin } from '$lib/circles/origin';
	import {
		fetchCircleSettings,
		loadSettingsBundleCached,
		type CircleSettings
	} from '$lib/circles/settings';
	import { isTransportError } from '$lib/queue/transport';
	import { registerRefetch } from '$lib/sync/sync';
	import Loading from '$ui/Loading.svelte';
	import SettingsRow from '$ui/data/SettingsRow.svelte';
	import FormLayout from '$lib/layouts/FormLayout.svelte';

	// План 76: на широком окне настройки круга — левая колонка; справа
	// открывается выбранный раздел. В меню только пункты, ведущие на экран.
	// Значения (ссылки, имя в круге, участники, архив) остаются в разделах.
	const id = $derived(page.params.id ?? '');
	const path = $derived(page.url.pathname.replace(/\/+$/, '') || '/');
	const root = $derived(`/circles/${id}/settings`);
	const hasDetail = $derived(path !== root);
	let permissions = $state<{ circleId: string; settings: CircleSettings | null } | null>(null);
	const ready = $derived(permissions?.circleId === id);
	const isOwner = $derived(ready && permissions?.settings?.is_owner === true);
	const canInvite = $derived(
		isOwner ||
			(ready &&
				permissions?.settings?.status === 'active' &&
				permissions.settings.invite_who === 'all')
	);

	// Права принадлежат конкретному кругу. При переходе между кругами не
	// показываем меню по предыдущему ответу, а при синхронизации сверяем права.
	$effect(() => {
		const circleId = id;
		let active = true;
		let generation = 0;
		let unregister = () => {};
		permissions = null;
		function apply(settings: CircleSettings | null, revision: number) {
			if (active && revision === generation) permissions = { circleId, settings };
		}
		void (async () => {
			try {
				const origin = await resolveCircleOrigin(circleId);
				if (!active) return;
				if (origin === null) {
					apply(null, generation);
					return;
				}
				const refresh = async () => {
					const revision = ++generation;
					try {
						apply(await fetchCircleSettings(origin, circleId), revision);
					} catch (error) {
						const cached = isTransportError(error)
							? await loadSettingsBundleCached(origin, circleId).catch(() => undefined)
							: undefined;
						apply(cached?.settings ?? null, revision);
					}
				};
				unregister = registerRefetch({ origin, circleId, refetch: refresh });
				await refresh();
			} catch {
				apply(null, generation);
			}
		})();
		return () => {
			active = false;
			unregister();
		};
	});

	function under(base: string): boolean {
		return path === base || path.startsWith(`${base}/`);
	}

	function open(target: string) {
		if (path === target) return;
		goto(target, detailEntryOptions(hasDetail));
	}

	function goBack() {
		// Левая колонка — выход из настроек в сам круг; верхняя стрелка
		// раздела справа остаётся шагом на уровень выше.
		if (id) void goto(`/circles/${id}`, { replaceState: true });
		else void navigateBack();
	}
</script>

<FormLayout shell app title="Настройки круга" onback={goBack}>
	{#if !ready}
		<Loading compact />
	{:else}
		<SettingsRow
			class="mt-8"
			icon="gear"
			title="Настройки круга"
			selected={path === root}
			onclick={() => open(root)}
		/>
		{#if canInvite}
			<SettingsRow
				icon="user-plus"
				title="Пригласить"
				selected={under(`${root}/invite`)}
				onclick={() => open(`${root}/invite`)}
			/>
			<SettingsRow
				icon="link"
				title="Живые ссылки"
				selected={under(`${root}/invites`)}
				onclick={() => open(`${root}/invites`)}
			/>
		{/if}
		<SettingsRow
			icon="user"
			title="Кто вы в этом круге"
			selected={under(`${root}/identity`)}
			onclick={() => open(`${root}/identity`)}
		/>
		<SettingsRow
			icon="bell"
			title="Уведомления"
			selected={under(`${root}/notify`)}
			onclick={() => open(`${root}/notify`)}
		/>
		{#if isOwner}
			<SettingsRow
				icon="archive"
				title="Место и архив"
				selected={under(`/circles/${id}/quota`)}
				onclick={() => open(`/circles/${id}/quota`)}
			/>
		{/if}
		<SettingsRow
			icon="download"
			title="Свой архив"
			selected={path === `/circles/${id}/archive`}
			onclick={() => open(`/circles/${id}/archive`)}
		/>
		<SettingsRow
			icon="split"
			title="Отделиться"
			selected={path === `/circles/${id}/split`}
			onclick={() => open(`/circles/${id}/split`)}
		/>
		<SettingsRow
			icon="users"
			title="Участники"
			selected={under(`${root}/members`)}
			onclick={() => open(`${root}/members`)}
		/>
		{#if isOwner}
			<SettingsRow
				icon="server"
				title="Перенести на другой сервер"
				selected={path === `/circles/${id}/move`}
				onclick={() => open(`/circles/${id}/move`)}
			/>
		{/if}
	{/if}
</FormLayout>
