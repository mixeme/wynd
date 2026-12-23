<!-- Smoke-превью двух дефектов аватара (23.12): форма лица в карточке события
     и поведение при отозванном blob:-адресе. Живая картинка — data URI,
     мёртвая — несуществующий blob:, как адрес, отозванный кэшем медиа. -->
<script lang="ts">
	import FeedEventCard from '$ui/data/FeedEventCard.svelte';
	import PostByline from '$ui/data/PostByline.svelte';
	import PostCard from '$ui/data/PostCard.svelte';
	import CircleLayout from '$lib/layouts/CircleLayout.svelte';

	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320">
<rect width="320" height="320" fill="#58673A"/>
<circle cx="160" cy="118" r="52" fill="#F4F0E9"/>
<path d="M60 320c0-62 45-110 100-110s100 48 100 110z" fill="#F4F0E9"/>
</svg>`;
	const photo = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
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
			<PostByline initial="О" color="#58673A" name="Olga" time="сегодня, 14:02" src={photo} />
		{/snippet}
		{#snippet text()}
			Живое фото в шапке записи.
		{/snippet}
	</PostCard>

	<FeedEventCard
		kind="identity.avatar_set"
		text="Новая фотография"
		name="Olga"
		bold="Olga"
		time="сегодня, 14:05"
		initial="О"
		color="#58673A"
		avatarUrl={photo}
	/>

	<PostCard>
		{#snippet author()}
			<PostByline
				initial="О"
				color="#58673A"
				name="Olga"
				time="сегодня, 14:02"
				src="blob:revoked-by-cache"
			/>
		{/snippet}
		{#snippet text()}
			Отозванный кэшем медиа адрес — тут не должно быть битой картинки.
		{/snippet}
	</PostCard>
</CircleLayout>
