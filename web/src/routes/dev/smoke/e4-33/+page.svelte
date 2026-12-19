<!-- Smoke preview: своя карточка профиля (кнопка смены обложки). -->
<script lang="ts">
	import ProfileCard from '$ui/overlays/ProfileCard.svelte';
	import CircleLayout from '$lib/layouts/CircleLayout.svelte';
	import OverlayLayout from '$lib/layouts/OverlayLayout.svelte';

	const profile = {
		identity_id: 'identity-me',
		name: 'Вы',
		email: 'you@example.com',
		avatar_blob_id: 'avatar-me',
		cover_blob_id: 'cover-me',
		joined_at: '2026-08-15T10:00:00Z',
		post_count: 12,
		last_post_at: '2026-12-18T09:00:00Z',
		is_self: true
	};

	const avatar =
		'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzMjAiIGhlaWdodD0iMzIwIj48cmVjdCB3aWR0aD0iMzIwIiBoZWlnaHQ9IjMyMCIgZmlsbD0iIzM1NzA3NyIvPjxjaXJjbGUgY3g9IjE2MCIgY3k9IjEyMCIgcj0iNDYiIGZpbGw9IiNmZmYiIHN0cm9rZT0iI2ZmZiIgc3Ryb2tlLXdpZHRoPSIxMiIvPjwvc3ZnPg==';
	const cover =
		'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI4MDAiIGhlaWdodD0iMzIwIj48cmVjdCB3aWR0aD0iODAwIiBoZWlnaHQ9IjMyMCIgZmlsbD0iI0YxRTFEQSIvPjx0ZXh0IHg9IjUwJSIgeT0iNTAlIiBkb21pbmluYWwtYmFzZWxpbmU9Im1pZGRsZSIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9IkdvbG9zIFRleHQiIGZvbnQtc2l6ZT0iMjAiIGZpbGw9IiNGQTYxOTAiPk9iYmxvYiBwcm9maWxlPC90ZXh0Pjwvc3ZnPg==';
</script>

<CircleLayout title="Семья" identity="Мышь" avatar="М" commentBar={false}>
	<OverlayLayout grip={false} label="Профиль">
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
	</OverlayLayout>
</CircleLayout>
