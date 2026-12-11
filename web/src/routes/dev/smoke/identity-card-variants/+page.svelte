<!-- Smoke-страница 82: итоговый вариант A (бумага + рамка), подписи «фотография», зачёркивание -->
<script lang="ts">
	import CircleLayout from '$lib/layouts/CircleLayout.svelte';
	import FeedEventCard from '$ui/data/FeedEventCard.svelte';
	import FeedDayCard from '$ui/data/FeedDayCard.svelte';
	import EventDivider from '$ui/data/EventDivider.svelte';

	const EVENTS = [
		{
			kind: 'identity.avatar_set',
			text: 'Новая фотография',
			name: 'Аня',
			time: 'сегодня, 14:02',
			initial: 'А',
			color: '#58673A'
		},
		{
			kind: 'identity.avatar_cleared',
			text: 'Фотография убрана',
			name: 'Петя',
			time: 'сегодня, 13:40',
			initial: 'П',
			color: '#7c6a4a'
		},
		{
			kind: 'identity.renamed',
			text: 'Аня теперь Анна',
			time: 'вчера, 21:44',
			initial: 'А',
			color: '#58673A',
			strikethrough: 'Аня'
		},
		{
			kind: 'circle.renamed',
			text: 'Круг «Семья» теперь «Дом»',
			time: 'вчера, 18:10',
			initial: 'А',
			color: '#58673A',
			strikethrough: '«Семья»'
		}
	];
</script>

<CircleLayout
	title="Семья"
	identity="Мышь"
	avatar="М"
	onCommentSend={() => {}}
	onCommentCompose={() => {}}
	onCommentPhotos={() => {}}
>
	<div class="hint">Вариант A — бумага + рамка (принят)</div>
	{#each EVENTS as ev (ev.kind + ev.time)}
		<FeedEventCard
			kind={ev.kind}
			text={ev.text}
			time={ev.time}
			initial={ev.initial}
			color={ev.color}
			name={ev.name}
		/>
	{/each}

	<div class="hint">Для сравнения — открытка дня (3.20) и тонкая строка</div>
	<EventDivider text="Аня убрала название для 30 июля" />
	<FeedDayCard
		date="6 августа"
		title="Плёнки"
		hasCover
		caption="Мама назвала день и выбрала обложку · вчера, 21:44"
		onclick={() => {}}
	/>

	<div class="hint">С зачёркиванием прежнего имени (переименование)</div>
	<FeedEventCard
		kind="identity.renamed"
		text="Аня теперь Анна"
		time="вчера, 21:44"
		initial="А"
		color="#58673A"
		strikethrough="Аня"
	/>
	<FeedEventCard
		kind="circle.renamed"
		text="Круг «Семья» теперь «Дом»"
		time="вчера, 18:10"
		initial="А"
		color="#58673A"
		strikethrough="«Семья»"
	/>
</CircleLayout>
