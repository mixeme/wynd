<!-- Smoke-страница 82: карточка события идентичности и Lightbox по клику на фото -->
<script lang="ts">
	import CircleLayout from '$lib/layouts/CircleLayout.svelte';
	import FeedEventCard from '$ui/data/FeedEventCard.svelte';
	import FeedDayCard from '$ui/data/FeedDayCard.svelte';
	import EventDivider from '$ui/data/EventDivider.svelte';
	import Lightbox from '$ui/overlays/Lightbox.svelte';

	let lbUrl = '';
</script>

<CircleLayout
	title="Семья"
	identity="Мышь"
	avatar="М"
	onCommentSend={() => {}}
	onCommentCompose={() => {}}
	onCommentPhotos={() => {}}
>
	{#each [{ kind: 'identity.avatar_set', text: 'Новое фото: Аня', time: 'сегодня, 14:02', initial: 'А', color: '#58673A' }, { kind: 'identity.avatar_cleared', text: 'Фото убрано: Петя', time: 'сегодня, 13:40', initial: 'П', color: '#7c6a4a' }, { kind: 'identity.renamed', text: 'Аня теперь Анна', time: 'вчера, 21:44', initial: 'А', color: '#58673A' }, { kind: 'circle.renamed', text: 'Круг переименован в «Дом»', time: 'вчера, 18:10', initial: 'Д', color: '#9b4d3f' }, { kind: 'identity.avatar_set', text: 'Новое фото: Кот', time: 'пн, 17:02', initial: 'К', color: '#c98a2b' }] as ev (ev.kind + ev.time)}
		<FeedEventCard
			kind={ev.kind}
			text={ev.text}
			time={ev.time}
			initial={ev.initial}
			color={ev.color}
		/>
	{/each}

	<hr class="ev new" />
	<span class="ev">Аня убрала название для 30 июля</span>

	<FeedDayCard
		date="6 августа"
		title="Плёнки"
		hasCover
		caption="Мама назвала день и выбрала обложку · вчера, 21:44"
		onclick={() => {}}
	/>
	<FeedDayCard
		date="2 августа"
		title="Река"
		hasCover
		caption="Петя назвал день · вчера, 18:10"
		onclick={() => {}}
	/>
	<FeedDayCard
		date="30 июля"
		hasCover
		video
		caption="Кот выбрал обложку · вчера, 17:02"
		onclick={() => {}}
	/>
</CircleLayout>

{#if lbUrl}
	<Lightbox fixed onclose={() => (lbUrl = '')}>
		{#snippet media()}
			<img draggable="false" src={lbUrl} alt="" />
		{/snippet}
	</Lightbox>
{/if}
