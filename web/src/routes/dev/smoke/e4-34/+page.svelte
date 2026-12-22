<!-- Smoke preview: своя карточка профиля без обложки (кнопка «Добавить обложку»). -->
<script lang="ts">
	import ProfileCard from '$ui/overlays/ProfileCard.svelte';
	import PostCard from '$ui/data/PostCard.svelte';
	import PostByline from '$ui/data/PostByline.svelte';
	import CircleLayout from '$lib/layouts/CircleLayout.svelte';

	const profile = {
		identity_id: 'identity-me',
		name: 'Вы',
		email: 'you@example.com',
		avatar_blob_id: 'avatar-me',
		cover_blob_id: undefined,
		joined_at: '2026-08-15T10:00:00Z',
		post_count: 12,
		last_post_at: '2026-12-18T09:00:00Z',
		is_self: true
	};

	const avatar =
		'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzMjAiIGhlaWdodD0iMzIwIj48cmVjdCB3aWR0aD0iMzIwIiBoZWlnaHQ9IjMyMCIgZmlsbD0iIzM1NzA3NyIvPjxjaXJjbGUgY3g9IjE2MCIgY3k9IjEyMCIgcj0iNDYiIGZpbGw9IiNmZmYiIHN0cm9rZT0iI2ZmZiIgc3Ryb2tlLXdpZHRoPSIxMiIvPjwvc3ZnPg==';
</script>

<CircleLayout app title="Семья" identity="Мышь" avatar="М" commentBar={false}>
	<PostCard onclick={() => {}}>
		{#snippet author()}
			<PostByline initial="В" color="#357077" name="Вы" time="сегодня, 09:00" src={avatar} />
		{/snippet}
		{#snippet text()}
			Проверяем карточку профиля поверх ленты.
		{/snippet}
	</PostCard>
</CircleLayout>

<!-- Карточка — после оболочки, как в экране круга: внутри .ph она наследует
     --c и прячет отсутствие своего цвета. -->
<ProfileCard
	{profile}
	color="ochre"
	avatarUrl={avatar}
	coverUrl={undefined}
	loading={false}
	error=""
	saving={false}
	oncover={() => {}}
	ondismiss={() => {}}
/>
