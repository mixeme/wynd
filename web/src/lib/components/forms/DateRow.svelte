<script lang="ts">
	import SettingsRow from '$ui/data/SettingsRow.svelte';
	import DayPicker from '$ui/forms/DayPicker.svelte';
	import type { IconName } from '$ui/Icon.svelte';
	import { formatRuDate } from '$lib/forms/dayGrid';

	// Строка с датой — выбор дня своим пикером, а не системным
	// <input type="date"> (план 80, шаг 5а; план 81). Пикер открывается
	// поверх Scrim по нажатию на строку.
	let {
		value = $bindable(''),
		title,
		subtitle,
		icon,
		divided,
		class: className = ''
	}: {
		/** «2026-10-01». */
		value?: string;
		title: string;
		subtitle?: string;
		icon?: IconName;
		divided?: 'top' | 'bottom' | 'both';
		class?: string;
	} = $props();

	let open = $state(false);
	const displaySubtitle = $derived(value ? formatRuDate(value) : subtitle);
</script>

<div class="date-row">
	<SettingsRow
		{icon}
		{title}
		subtitle={displaySubtitle}
		{divided}
		class={className}
		onclick={() => (open = true)}
	/>
</div>

{#if open}
	<DayPicker bind:value label={title} ondismiss={() => (open = false)} />
{/if}
