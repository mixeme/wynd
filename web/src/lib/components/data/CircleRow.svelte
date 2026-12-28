<script lang="ts">
	import Icon from '$ui/Icon.svelte';

	let {
		initial,
		avatarSrc,
		name,
		preview,
		time,
		badge,
		dot = false,
		silent,
		closed,
		color,
		card = false,
		/** Открытый справа круг на широком окне (план 75): подложка и полоска цвета. */
		selected = false,
		actionLabel,
		onaction,
		actionLabel2,
		onaction2,
		onclick,
		onmouseenter,
		onfocus,
		onblur,
		onmousedown,
		onmouseup,
		onmouseleave,
		ontouchstart,
		ontouchend,
		ontouchcancel,
		oncontextmenu,
		class: className = '',
		style = ''
	}: {
		initial: string;
		avatarSrc?: string;
		name: string;
		preview: string;
		time: string;
		badge?: number | string;
		/** Новые отклики без новых записей (2.1): точка, а не число. */
		dot?: boolean;
		/** Сервер круга молчит (7.40): вместо последней строки — какой, круг приглушён. */
		silent?: string;
		/** На сервере круга кончилась подписка (10.16): какой, круг приглушён. */
		closed?: string;
		color?: string;
		card?: boolean;
		selected?: boolean;
		actionLabel?: string;
		onaction?: () => void;
		actionLabel2?: string;
		onaction2?: () => void;
		onclick?: () => void;
		onmouseenter?: (e: MouseEvent) => void;
		onfocus?: (e: FocusEvent) => void;
		onblur?: (e: FocusEvent) => void;
		onmousedown?: (e: MouseEvent) => void;
		onmouseup?: (e: MouseEvent) => void;
		onmouseleave?: (e: MouseEvent) => void;
		ontouchstart?: (e: TouchEvent) => void;
		ontouchend?: (e: TouchEvent) => void;
		ontouchcancel?: (e: TouchEvent) => void;
		oncontextmenu?: (e: MouseEvent) => void;
		class?: string;
		style?: string;
	} = $props();

	const rowStyle = $derived(color ? `--rc:${color};${style}` : style);
	const showAction = $derived(card && actionLabel && onaction);
	const showAction2 = $derived(card && actionLabel2 && onaction2);
</script>

<!-- Содержимое строки — один сниппет вместо четырёх копий (карточка ×
     нажимаемая); с onclick строка — <button> с жестами длинного нажатия,
     без — <div> (план 42, UI-5). -->
{#snippet inner()}
	<div class="sq">
		{#if avatarSrc}<img draggable="false" src={avatarSrc} alt="" />{:else}{initial}{/if}
	</div>
	<div class="m">
		<div class="n">{name}</div>
		{#if closed}
			<div class="p with-ic">
				<Icon name="key" size="xs" /><span>{closed}: подписка закончилась</span>
			</div>
		{:else if silent}
			<div class="p with-ic"><Icon name="clock" size="xs" /><span>{silent} не отвечает</span></div>
		{:else}
			<div class="p">{preview}</div>
		{/if}
	</div>
	<div class="rt">
		<span>{time}</span>
		{#if badge !== undefined}
			<span class="bdg">{badge}</span>
		{:else if dot}
			<span class="rdot" role="img" aria-label="новые отклики"></span>
		{/if}
	</div>
{/snippet}

{#snippet row(rowClass: string)}
	{#if onclick}
		<button
			type="button"
			class={`${rowClass}${selected ? ' sel' : ''}`}
			style={rowStyle}
			aria-current={selected ? 'page' : undefined}
			{onclick}
			{onmouseenter}
			{onfocus}
			{onblur}
			{onmousedown}
			{onmouseup}
			{onmouseleave}
			{ontouchstart}
			{ontouchend}
			{ontouchcancel}
			{oncontextmenu}
		>
			{@render inner()}
		</button>
	{:else}
		<div
			class={`${rowClass}${selected ? ' sel' : ''}`}
			style={rowStyle}
			aria-current={selected ? 'page' : undefined}
		>
			{@render inner()}
		</div>
	{/if}
{/snippet}

{#if card}
	<div class="circle-row-card {className}">
		{@render row(silent || closed ? 'r silent' : 'r')}
		{#if showAction}
			<button type="button" class="circle-row-action" onclick={() => onaction?.()}>
				{actionLabel}
			</button>
		{/if}
		{#if showAction2}
			<button type="button" class="circle-row-action" onclick={() => onaction2?.()}>
				{actionLabel2}
			</button>
		{/if}
	</div>
{:else}
	{@render row(`r ${silent || closed ? 'silent ' : ''}${className}`)}
{/if}
