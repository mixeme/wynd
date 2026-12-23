<script lang="ts">
	let {
		initial,
		color,
		src,
		size = 'md',
		class: className = '',
		style = ''
	}: {
		initial: string;
		color?: string;
		src?: string;
		/** lg — крупный, по центру: «Кто вы в этом круге» (план 47, 1.9). */
		size?: 'md' | 'lg';
		class?: string;
		style?: string;
	} = $props();

	// Адрес blob: живёт, пока его держит кэш медиа. Кэш может отозвать адрес
	// под бюджетом (MED-1) или смена фото убирает прежний — тогда <img>
	// показывает битую картинку навсегда. Показываем инициалы, как без фото.
	let failed = $state(false);
</script>

<div
	class="av {size === 'lg' ? 'av-lg ' : ''}{className}"
	style:background={src && !failed ? undefined : color}
	{style}
>
	{#if src && !failed}
		<img draggable="false" {src} alt="" onerror={() => (failed = true)} />
	{:else}
		{initial}
	{/if}
</div>

<style>
	.av img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		border-radius: inherit;
		display: block;
	}
</style>
