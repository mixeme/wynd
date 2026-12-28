<script lang="ts">
	import Icon from '$ui/Icon.svelte';
	import { lazyOnce } from '$lib/media/lazy-visible';

	// Открытка дня в ленте (3.20): день, каким он стал после записи журнала.
	// Названия нет — на его месте дата. Обложку не выбирали — сервер ставит ту
	// же фотографию, что у дня на «Днях» (3.22); снимков в дне нет — нет и места под него.
	let {
		date,
		title,
		coverUrl,
		hasCover = false,
		video = false,
		caption,
		onclick,
		oncoverview,
		oncovererror,
		class: className = '',
		style = ''
	}: {
		date: string;
		title?: string;
		coverUrl?: string;
		/** Обложка выбрана — место под снимок есть сразу, картинка доедет. */
		hasCover?: boolean;
		video?: boolean;
		/** Кто, что и когда: «Мама назвала день · вчера, 21:44». */
		caption: string;
		onclick: () => void;
		/** Запрос адреса обложки при подходе карточки к экрану (ленивая загрузка). */
		oncoverview?: () => void;
		oncovererror?: (url: string) => void;
		class?: string;
		style?: string;
	} = $props();
	let failedCoverUrl = $state<string>();
	const visibleCover = $derived(coverUrl && coverUrl !== failedCoverUrl ? coverUrl : undefined);

	function coverFailed(event: Event) {
		const url = (event.currentTarget as HTMLImageElement).getAttribute('src');
		if (!url || url !== coverUrl) return;
		failedCoverUrl = url;
		oncovererror?.(url);
	}
</script>

<button
	type="button"
	class="dayc {className}"
	{style}
	{onclick}
	use:lazyOnce={coverUrl ? undefined : oncoverview}
>
	{#if hasCover}
		<span class="pic" style={!visibleCover ? 'background:var(--tint)' : undefined}>
			{#if visibleCover}
				<img
					draggable="false"
					loading="lazy"
					decoding="async"
					src={visibleCover}
					onerror={coverFailed}
					alt=""
				/>
			{/if}
			{#if video}
				<Icon name="play" class="vid-mark" />
			{/if}
		</span>
	{/if}
	<span class="dayc-tx">
		{#if title}
			<span class="dayc-date">{date}</span>
		{/if}
		<span class="dayc-name">{title || date}</span>
		<span class="dayc-who">{caption}</span>
	</span>
</button>
