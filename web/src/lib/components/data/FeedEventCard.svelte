<script lang="ts">
	// Карточка события смены идентичности (82): имя, фото, переименование
	// круга. Отличается от открытки дня (dayc): бумага + рамка, аватар слева,
	// без обложки. Клик по аватару открывает фото крупнее (Lightbox) — сама
	// карточка некликабельна: у события нет «экрана».
	let {
		kind = '',
		text,
		time,
		initial = '',
		color,
		avatarUrl,
		onavatarclick,
		class: className = '',
		style = ''
	}: {
		kind?: string;
		text: string;
		time?: string;
		initial?: string;
		color?: string;
		avatarUrl?: string;
		onavatarclick?: () => void;
		class?: string;
		style?: string;
	} = $props();

	const kicker = $derived(
		kind === 'identity.avatar_set'
			? 'Новое фото'
			: kind === 'identity.avatar_cleared'
				? 'Фото убрано'
				: kind === 'identity.renamed'
					? 'Новое имя'
					: kind === 'circle.renamed'
						? 'Переименование круга'
						: 'Событие'
	);
</script>

<div class="idc {className}" {style}>
	<button
		type="button"
		class="idc-av"
		disabled={!avatarUrl || !onavatarclick}
		aria-label={avatarUrl ? 'Открыть фото крупнее' : undefined}
		onclick={() => onavatarclick?.()}
	>
		{#if avatarUrl}
			<img draggable="false" src={avatarUrl} alt="" />
		{:else}
			<span style:background={color}>{initial}</span>
		{/if}
	</button>
	<div class="idc-tx">
		<span class="idc-kicker">{kicker}</span>
		<span class="idc-text">{text}</span>
		{#if time}
			<span class="idc-time">{time}</span>
		{/if}
	</div>
</div>
