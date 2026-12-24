<!-- Smoke preview: карточка профиля участника (план профиля) поверх ленты.
     ProfileCard — ПОСЛЕ CircleLayout, как в настоящем экране круга
     (circles/[id]/+page.svelte:1237): оверлей вне .ph, иначе метрики строк
     отличаются от приложения (высоты строк 24.65/18.13 против 20/15.5). -->
<script lang="ts">
	import ProfileCard from '$ui/overlays/ProfileCard.svelte';
	import PostCard from '$ui/data/PostCard.svelte';
	import PostByline from '$ui/data/PostByline.svelte';
	import CircleLayout from '$lib/layouts/CircleLayout.svelte';

	const profile = {
		identity_id: 'identity-1',
		name: 'Аня',
		email: 'anya@example.com',
		avatar_blob_id: 'avatar-1',
		cover_blob_id: 'cover-1',
		joined_at: '2026-08-15T10:00:00Z',
		post_count: 7,
		last_post_at: '2026-12-10T14:30:00Z',
		is_self: false
	};

	const avatar =
		'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzMjAiIGhlaWdodD0iMzIwIj48cmVjdCB3aWR0aD0iMzIwIiBoZWlnaHQ9IjMyMCIgZmlsbD0iIzlDNkI0RiIvPjxjaXJjbGUgY3g9IjE2MCIgY3k9IjEyMCIgcj0iNDYiIGZpbGw9IiNFOEQ4Q0IiLz48cGF0aCBkPSJNNzAgMzIwYzAtNTggNDAtOTYgOTAtOTZzOTAgMzggOTAgOTZ6IiBmaWxsPSIjRThEOENCIi8+PC9zdmc+';
	const cover =
		'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI4MDAiIGhlaWdodD0iMzIwIj48cmVjdCB3aWR0aD0iODAwIiBoZWlnaHQ9IjMyMCIgZmlsbD0iIzhGQTZBOCIvPjxjaXJjbGUgY3g9IjYyMCIgY3k9IjkwIiByPSI1MiIgZmlsbD0iI0U5RUZGMCIgb3BhY2l0eT0iLjU1Ii8+PHBhdGggZD0iTTAgMjUwYzEyMC03MCAyMjAtNDAgMzIwLThzMjYwIDMwIDQ4MC0zMHYxMjBIMHoiIGZpbGw9IiM2RjhBOEMiLz48L3N2Zz4=';
</script>

<CircleLayout app title="Семья" identity="Мышь" avatar="М" commentBar={false}>
	<PostCard onclick={() => {}}>
		{#snippet author()}
			<PostByline initial="А" color="#70571B" name="Аня" time="сегодня, 14:02" src={avatar} />
		{/snippet}
		{#snippet text()}
			Были на даче, все живы. Яблони в этом году как с ума сошли.
		{/snippet}
	</PostCard>
</CircleLayout>

<ProfileCard
	{profile}
	color="ochre"
	avatarUrl={avatar}
	coverUrl={cover}
	loading={false}
	error=""
	saving={false}
	oncover={() => {}}
	ondismiss={() => {}}
/>
