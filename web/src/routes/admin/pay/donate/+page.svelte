<script lang="ts">
	import SwitchRow from '$ui/admin/SwitchRow.svelte';
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import AdminSection from '$ui/admin/AdminSection.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import Loading from '$ui/Loading.svelte';
	import Icon from '$ui/Icon.svelte';
	import Input from '$ui/forms/Input.svelte';
import DayPicker from '$ui/forms/DayPicker.svelte';
	import SectionLabel from '$ui/data/SectionLabel.svelte';
	import TextArea from '$ui/forms/TextArea.svelte';
	import TextButton from '$ui/forms/TextButton.svelte';
	import AdminWideLayout from '$lib/layouts/AdminWideLayout.svelte';
	import { authErrorHint } from '$lib/auth/auth';
import { formatRuDate } from '$lib/forms/dayGrid';
	import {
		fetchPayDonate,
		savePayDonate,
		serverCaption,
		type PayDonateSettings
	} from '$lib/admin/admin';

	let settings = $state<PayDonateSettings | undefined>();
	let server = $state('');
	let error = $state('');
let loading = $state(true);
	let ready = $state(false);
	let lastSaved = '';
	let persistTimer: ReturnType<typeof setTimeout> | undefined;
	let untilOpen = $state(false);

	async function persist() {
		if (!settings) return;
		try {
			await savePayDonate(settings);
		} catch (err) {
			error = authErrorHint(err);
		}
	}

	onMount(async () => {
		try {
			const [data, caption] = await Promise.all([fetchPayDonate(), serverCaption()]);
			settings = data;
			server = caption;
		} catch (err) {
			error = authErrorHint(err);
		} finally {
			loading = false;
			ready = true;
			lastSaved = JSON.stringify(settings);
		}
	});

	$effect(() => {
		if (!ready || !settings) return;
		const json = JSON.stringify(settings);
		if (json === lastSaved) return;
		clearTimeout(persistTimer);
		persistTimer = setTimeout(() => {
			lastSaved = json;
			void persist();
		}, 500);
		return () => clearTimeout(persistTimer);
	});
</script>

<AdminWideLayout app active="Оплата" {server}>
	<AdminSection>
		<TextButton
			variant="admin"
			class="sz-11 faint mb-8 flex-mid gap-8"
			onclick={() => goto('/admin/pay')}
		>
			<Icon name="back" size="sm" />
			Оплата
		</TextButton>
		<h4 class="mb-8">Сбор</h4>
		{#if loading}
			<Loading compact />
		{:else if error && !settings}
			<Hint>{error}</Hint>
		{:else if settings}
			<div class="cols">
				<div>
					<SectionLabel class="mt-0 mx-0 mb-8">Баннер в списке кругов</SectionLabel>
					<TextArea class="m-0 h-88 ink" bind:value={settings.text} />
				</div>
				<div>
					<SwitchRow bind:checked={settings.show} title="Показывать" />
					<SwitchRow bind:checked={settings.dismissible} title="Можно скрыть" class="mt-16">
						Каждый сможет скрыть баннер у себя. Скрытый не вернётся, пока не выйдет новый.
					</SwitchRow>
					<div class="flex-mid gap-10 mt-16">
						<span class="sz-12">До</span>
						<button
							type="button"
							class="inp w180"
							onclick={() => (untilOpen = true)}
						>
							{settings.until ? formatRuDate(settings.until) : 'без срока'}
						</button>
						{#if untilOpen}
							<DayPicker
								bind:value={settings.until}
								label="Баннер до"
								ondismiss={() => (untilOpen = false)}
							/>
						{/if}
						<!-- Поле даты на телефоне не очищается — срок снимает своя ссылка. -->
						{#if settings.until}
							<TextButton class="sz-12" onclick={() => settings && (settings.until = '')}
								>убрать срок</TextButton
							>
						{:else}
							<span class="note">без срока</span>
						{/if}
					</div>
				</div>
			</div>
			{#if error}
				<Hint class="mt-8">{error}</Hint>
			{/if}
		{/if}
	</AdminSection>
</AdminWideLayout>
