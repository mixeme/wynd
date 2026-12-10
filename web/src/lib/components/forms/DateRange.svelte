<script lang="ts">
	import Icon from '$ui/Icon.svelte';
	import DayPicker from '$ui/forms/DayPicker.svelte';
	import { formatRuDate } from '$lib/forms/dayGrid';

	// Период «с — по» двумя полями даты (2.19 «Период»; план 47, 2.11): поиск
	// в круге и по всем кругам. Выбор дня — своим пикером вместо нативного
	// <input type="date"> (план 80, шаг 5а; план 81).
	let {
		from = $bindable(''),
		to = $bindable('')
	}: {
		/** «2026-09-01»; пусто — без нижней границы. */
		from?: string;
		to?: string;
	} = $props();

	let fromOpen = $state(false);
	let toOpen = $state(false);
</script>

<div class="date-range">
	<label class="date-range-field" class:dated={Boolean(from)}>
		{#if !from}<span class="date-range-prefix" aria-hidden="true">с</span>{/if}
		<button type="button" class="date-range-btn" aria-label="с" onclick={() => (fromOpen = true)}>
			<span class="date-range-value">{from ? formatRuDate(from) : ''}</span>
		</button>
		<span class="date-range-icon" aria-hidden="true"><Icon name="day" /></span>
		<span class="date-range-chevron" aria-hidden="true"><Icon name="chev" size="sm" /></span>
	</label>
	<label class="date-range-field" class:dated={Boolean(to)}>
		{#if !to}<span class="date-range-prefix" aria-hidden="true">по</span>{/if}
		<button type="button" class="date-range-btn" aria-label="по" onclick={() => (toOpen = true)}>
			<span class="date-range-value">{to ? formatRuDate(to) : ''}</span>
		</button>
		<span class="date-range-icon" aria-hidden="true"><Icon name="day" /></span>
		<span class="date-range-chevron" aria-hidden="true"><Icon name="chev" size="sm" /></span>
	</label>
</div>

{#if fromOpen}
	<DayPicker bind:value={from} label="с" ondismiss={() => (fromOpen = false)} />
{/if}
{#if toOpen}
	<DayPicker bind:value={to} label="по" ondismiss={() => (toOpen = false)} />
{/if}
