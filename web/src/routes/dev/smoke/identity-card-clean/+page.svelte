<!-- Smoke-страница 82: чистый вид ленты с карточками событий (для приёмки) -->
<script lang="ts">
	import Avatar from '$ui/data/Avatar.svelte';
	import FeedEventCard from '$ui/data/FeedEventCard.svelte';
	import PostCard from '$ui/data/PostCard.svelte';
	import CircleLayout from '$lib/layouts/CircleLayout.svelte';
</script>

<CircleLayout
	title="Семья"
	identity="Мышь"
	avatar="М"
	onCommentSend={() => {}}
	onCommentCompose={() => {}}
	onCommentPhotos={() => {}}
>
	<PostCard>
		{#snippet author()}
			<Avatar initial="А" color="#58673A" />
			<div>
				<div class="n">Аня</div>
				<div class="tm">сегодня, 14:02</div>
			</div>
		{/snippet}
		{#snippet text()}
			Были на даче, все живы. Яблони в этом году как с ума сошли.
		{/snippet}
	</PostCard>

	<FeedEventCard
		kind="identity.avatar_set"
		text="Новая фотография"
		name="Аня"
		bold="Аня"
		time="сегодня, 14:05"
		initial="А"
		color="#58673A"
	/>

	<PostCard>
		{#snippet author()}
			<Avatar initial="П" color="#7C6A4A" />
			<div>
				<div class="n">Петя</div>
				<div class="tm">сегодня, 13:40</div>
			</div>
		{/snippet}
		{#snippet text()}
			Нашёл ту самую коробку с плёнками.
		{/snippet}
	</PostCard>

	<FeedEventCard
		kind="identity.avatar_cleared"
		text="Фотография убрана"
		name="Петя"
		bold="Петя"
		time="сегодня, 13:44"
		initial="П"
		color="#7c6a4a"
	/>

	<FeedEventCard
		kind="identity.renamed"
		text="Аня теперь Анна"
		bold="Анна"
		time="вчера, 21:44"
		initial="А"
		color="#58673A"
		strikethrough="Аня"
	/>

	<FeedEventCard
		kind="circle.renamed"
		text="Круг «Семья» теперь «Дом»"
		bold="«Дом»"
		time="вчера, 18:10"
		initial="А"
		color="#58673A"
		strikethrough="«Семья»"
	/>
</CircleLayout>
