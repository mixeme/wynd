<script lang="ts">
	import Button from '$ui/forms/Button.svelte';
	import Icon from '$ui/Icon.svelte';
	import Scrim from '$ui/overlays/Scrim.svelte';
	import Dialog from '$ui/overlays/Dialog.svelte';
	import {
		parseISODate,
		formatISODate,
		monthLabel,
		shiftMonth,
		monthGrid
	} from '$lib/forms/dayGrid';

	// Выбор дня (план 80, шаг 5а; план 81): свой пикер вместо узнаваемого
	// системного <input type="date">. Сетка 7×6, навигация по месяцам,
	// выбор одной даты. Появляется в модальном диалоге поверх Scrim;
	// вычисления сетки — в `$lib/forms/dayGrid`.
	let {
		value = $bindable(''),
		label = 'Выберите дату',
		min = '',
		max = '',
		ondismiss,
		onpick
	}: {
		/** «2026-10-01» или пусто. */
		value?: string;
		/** Имя для читалки и заголовка. */
		label?: string;
		/** Нижняя граница «YYYY-MM-DD», включительно. */
		min?: string;
		/** Верхняя граница «YYYY-MM-DD», включительно. */
		max?: string;
		/** Закрыть диалог. */
		ondismiss?: () => void;
		/** Выбран день — отдаём строку «YYYY-MM-DD». */
		onpick?: (date: string) => void;
	} = $props();

	const todayStr = formatISODate(new Date());
	const init = parseISODate(value || todayStr);

	let viewYear = $state(init.getFullYear());
	let viewMonth = $state(init.getMonth());

	const month = $derived(monthLabel(viewYear, viewMonth));
	const cells = $derived(monthGrid(viewYear, viewMonth, value || '', min, max, todayStr));

	function prevMonth() {
		const [y, m] = shiftMonth(viewYear, viewMonth, -1);
		viewYear = y;
		viewMonth = m;
	}
	function nextMonth() {
		const [y, m] = shiftMonth(viewYear, viewMonth, 1);
		viewYear = y;
		viewMonth = m;
	}
	function pick(date: string) {
		value = date;
		onpick?.(date);
		ondismiss?.();
	}
	function cancel() {
		ondismiss?.();
	}
</script>

<Scrim onclick={cancel} />
<Dialog {label} ondismiss={cancel}>
	<div class="day-picker">
		<div class="day-picker-head">
			<button
				type="button"
				class="day-picker-nav prev"
				aria-label="Предыдущий месяц"
				onclick={prevMonth}
			>
				<Icon name="chevr" size="sm" />
			</button>
			<div class="day-picker-title">{month}</div>
			<button type="button" class="day-picker-nav" aria-label="Следующий месяц" onclick={nextMonth}>
				<Icon name="chevr" size="sm" />
			</button>
		</div>
		<div class="day-picker-week">
			{#each ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'] as wd (wd)}
				<div class="day-picker-wd">{wd}</div>
			{/each}
		</div>
		<div class="day-picker-grid">
			{#each cells as cell, i (i)}
				{#if cell.kind === 'empty'}
					<div class="day-picker-empty"></div>
				{:else}
					<button
						type="button"
						class="day-picker-day"
						class:sel={cell.selected}
						class:today={cell.isToday}
						disabled={cell.disabled}
						onclick={() => pick(cell.date)}
					>
						{cell.day}
					</button>
				{/if}
			{/each}
		</div>
		<div class="day-picker-foot">
			<Button variant="ghost" onclick={cancel}>Отмена</Button>
			<Button
				onclick={() => pick(todayStr)}
				disabled={(!!min && todayStr < min) || (!!max && todayStr > max)}>Сегодня</Button
			>
		</div>
	</div>
</Dialog>
