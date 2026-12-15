<script lang="ts">
	import { navigateBack } from '$lib/navigation/up';
	import PostByline from '$ui/data/PostByline.svelte';
	import PullRefreshBand from '$ui/data/PullRefresh.svelte';
	import { PullRefresh } from '$lib/gestures/pullRefresh.svelte';
	import MentionText from '$ui/data/MentionText.svelte';
	import { pageOrigin } from '$lib/desktop/bridge';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { getContext, onDestroy, onMount } from 'svelte';
	import DayHeader from '$ui/data/DayHeader.svelte';
	import Button from '$ui/forms/Button.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import Loading from '$ui/Loading.svelte';
	import Input from '$ui/forms/Input.svelte';
	import TextButton from '$ui/forms/TextButton.svelte';
	import MediaTile from '$ui/data/MediaTile.svelte';
	import AttachmentList from '$ui/data/AttachmentList.svelte';
	import PostCard from '$ui/data/PostCard.svelte';
	import CircleLayout from '$lib/layouts/CircleLayout.svelte';
	import { authErrorHint } from '$lib/auth/auth';
	import { isAccessError } from '$lib/api/client';
	import { formatEntryDate, formatPostTime } from '$lib/format/time';
	import { CIRCLE_CTX, type CircleContext } from '$lib/journal/context';
	import {
		clearDayTitle,
		loadDay,
		loadDayCached,
		loadDays,
		loadDaysCached,
		setDayTitle
	} from '$lib/journal/days';
	import { paintFromSnapshots } from '$lib/journal/snapshot-first';
	import {
		attachmentMedia,
		authorInitial,
		coverMedia,
		dayCoverTileId,
		locationLabel,
		mediaCount,
		photoMedia,
		tileBlobId,
		albumHref
	} from '$lib/journal/present';
	import type { DaySummary, FeedPost } from '$lib/journal/types';
	import { getMediaUrl } from '$lib/media/objectUrl';
	import { registerRefetch } from '$lib/sync/sync';

	const circle = getContext<CircleContext>(CIRCLE_CTX);
	const entryDate = $derived(page.params.date ?? '');

	let posts = $state<FeedPost[]>([]);
	let dayTitle = $state('');
	let titleDraft = $state('');
	let hasCustomTitle = $state(false);
	let coverBlobId = $state<string | undefined>();
	let loading = $state(true);
	let savingTitle = $state(false);
	let editingTitle = $state(false);
	let error = $state('');
	let coverUrl = $state('');
	let mediaUrls = $state<Record<string, string>>({});
	let authorAvatarUrls = $state<Record<string, string>>({});
	// Свежий ответ сети уже на экране — поздний снимок его не перетирает (C100).
	let freshApplied = false;
	let cachedRequested = false;

	// Окна правок у названия нет: убрать — такая же запись журнала, как назвать.
	const canClearTitle = $derived(hasCustomTitle);
	// Вышедший с доступом читает, но не пишет: подсказка и правка названия ему
	// не показываются — сервер ответил бы forbidden (план 42, SCR-2).
	// Название и обложку меняет тот, у кого есть запись за этот день
	// (wynd.html, «Дни»). Без своей записи сервер ответил бы forbidden —
	// поэтому ни подсказки «нажмите», ни входа в правку.
	// Места нет (C42) — название и обложку дня тоже не сменить: это запись в журнал.
	const canEditDay = $derived(
		circle.canWrite && !circle.spaceFull && posts.some((p) => p.identity_id === circle.identityId)
	);
	// Дата дня уже стоит справа в шапке — под названием её не повторяем (C44).
	const titleSubtitle = $derived(canEditDay ? 'нажмите, чтобы изменить' : undefined);

	function authorAvatarSrc(post: FeedPost): string | undefined {
		if (post.identity_id === circle.identityId && circle.avatarUrl) return circle.avatarUrl;
		return authorAvatarUrls[post.identity_id];
	}

	async function resolveMedia(feedPosts: FeedPost[]) {
		const next: Record<string, string> = { ...mediaUrls };
		const avatars: Record<string, string> = { ...authorAvatarUrls };
		for (const post of feedPosts) {
			const avatarBlob = post.author_avatar_blob_id;
			if (avatarBlob && !avatars[post.identity_id]) {
				try {
					avatars[post.identity_id] = await getMediaUrl(circle.origin, avatarBlob);
				} catch {
					/* skip */
				}
			}
			// Обложки звуков — для AttachmentList, как в ленте.
			const covers = attachmentMedia(post.media)
				.map((a) => a.audio_cover_blob_id)
				.filter((id): id is string => !!id);
			// Лента дня рисует только обложку записи — остальное откроет альбом.
			const cover = coverMedia(post.media);
			for (const blobId of [...(cover ? [tileBlobId(cover)] : []), ...covers]) {
				if (!next[blobId]) {
					try {
						next[blobId] = await getMediaUrl(circle.origin, blobId);
					} catch {
						/* skip */
					}
				}
			}
		}
		authorAvatarUrls = avatars;
		mediaUrls = next;
	}

	// Снимки дня и сводки дней — первый кадр (C100-3): записи дня, название и
	// обложка на месте до ответа сети; свежесть приходит следом.
	async function loadCached() {
		if (cachedRequested) return;
		cachedRequested = true;
		let meta: DaySummary | undefined;
		const painted = await paintFromSnapshots(
			() => freshApplied,
			async () => {
				const snap = await loadDayCached(circle.origin, circle.circleId, entryDate);
				if (!snap) return undefined;
				return () => {
					posts = snap.posts;
				};
			},
			async () => {
				const snap = await loadDaysCached(circle.origin, circle.circleId);
				meta = snap?.days.find((d) => d.entry_date === entryDate);
				if (!meta) return undefined;
				return () => {
					hasCustomTitle = Boolean(meta?.title);
					dayTitle = meta?.title || formatEntryDate(entryDate);
					titleDraft = meta?.title ?? '';
					coverBlobId = meta?.cover_blob_id ?? meta?.fallback_cover_blob_id;
				};
			}
		);
		if (!painted) return;
		loading = false;
		const coverTileId = dayCoverTileId(meta);
		if (coverTileId) {
			void getMediaUrl(circle.origin, coverTileId)
				.then((url) => {
					if (!freshApplied) coverUrl = url;
				})
				.catch(() => {
					/* обложку дорисует ответ сети */
				});
		}
		void resolveMedia(posts);
	}

	async function loadData() {
		error = '';
		try {
			const [daySnap, daysSnap] = await Promise.all([
				loadDay(circle.origin, circle.circleId, entryDate),
				loadDays(circle.origin, circle.circleId)
			]);
			freshApplied = true;
			posts = daySnap.posts;
			const meta = daysSnap.days.find((d) => d.entry_date === entryDate);
			hasCustomTitle = Boolean(meta?.title);
			dayTitle = meta?.title || formatEntryDate(entryDate);
			titleDraft = meta?.title ?? '';
			// Запасную считает сервер: первая запись дня с фото, видео или звуком (C17).
			coverBlobId = meta?.cover_blob_id ?? meta?.fallback_cover_blob_id;
			const coverTileId = dayCoverTileId(meta);
			if (coverTileId) {
				try {
					coverUrl = await getMediaUrl(circle.origin, coverTileId);
				} catch {
					coverUrl = '';
				}
			} else {
				coverUrl = '';
			}
			await resolveMedia(posts);
		} catch (err) {
			error = isAccessError(err) ? 'Нет доступа' : 'Не удалось загрузить день';
		} finally {
			loading = false;
		}
	}

	// Обновление жестом (3.5), как в ленте: тянешь экран от верха.
	let listEl: HTMLDivElement | undefined = $state();
	const ptr = new PullRefresh(
		() => listEl?.scrollTop ?? 0,
		() => loadData()
	);
	onDestroy(() => ptr.destroy());

	onMount(() => {
		void (async () => {
			await loadCached();
			await loadData();
		})();
		const unsub = registerRefetch({
			origin: circle.origin,
			circleId: circle.circleId,
			refetch: loadData
		});
		return unsub;
	});

	// День открывают откуда угодно: с открытки (?from=feed) и будильника дня
	// в ленте, из хитов поиска (круга и глобального), списка дней. «Назад»
	// ведёт туда, откуда открыли, если это вкладка круга или глобальный
	// поиск (план 46, C13 и C29); пришли иначе (пуш, ссылка) — с открытки
	// (?from=feed) — в ленту, иначе во «Дни».

	function goBack() {
		void navigateBack();
	}

	function openPost(postId: string) {
		goto(`/circles/${circle.circleId}/posts/${postId}`);
	}

	function openAlbum(postId: string) {
		const post = posts.find((p) => p.id === postId);
		goto(albumHref(circle.circleId, postId, photoMedia(post?.media).length));
	}

	function openDayAlbum() {
		goto(`/circles/${circle.circleId}/days/${entryDate}/album${page.url.search}`);
	}

	function startEditTitle() {
		titleDraft = hasCustomTitle ? dayTitle : '';
		editingTitle = true;
	}

	function cancelEditTitle() {
		titleDraft = hasCustomTitle ? dayTitle : '';
		editingTitle = false;
	}

	async function saveTitle() {
		const title = titleDraft.trim();
		if (!title) return;
		savingTitle = true;
		error = '';
		try {
			await setDayTitle(circle.origin, circle.circleId, entryDate, title);
			// Форму убираем после перечитывания: иначе на её месте успевало
			// мелькнуть старое название.
			await loadData();
			editingTitle = false;
		} catch (err) {
			error = authErrorHint(err);
		} finally {
			savingTitle = false;
		}
	}

	async function removeTitle() {
		error = '';
		try {
			await clearDayTitle(circle.origin, circle.circleId, entryDate);
			await loadData();
			editingTitle = false;
		} catch (err) {
			error = authErrorHint(err);
		}
	}
</script>

<CircleLayout
	app
	color={circle.color}
	title={formatEntryDate(entryDate)}
	tabs
	active={'Дни'}
	atTab={false}
	commentBar={false}
	onback={goBack}
>
	<PullRefreshBand pull={ptr.state} />
	<div
		class="feed"
		role="feed"
		aria-label="День"
		bind:this={listEl}
		ontouchstart={ptr.start}
		ontouchmove={ptr.move}
		ontouchend={ptr.end}
	>
		{#if loading}
			<Loading />
		{:else if error && !posts.length}
			<Hint class="gutter">{error}</Hint>
		{:else}
			<DayHeader
				coverUrl={coverUrl || undefined}
				empty={!coverBlobId}
				title={editingTitle || !hasCustomTitle ? undefined : dayTitle}
				subtitle={editingTitle ? undefined : titleSubtitle}
				oncover={canEditDay && coverBlobId ? openDayAlbum : undefined}
				ontitle={editingTitle || !canEditDay ? undefined : startEditTitle}
			/>

			{#if editingTitle}
				<Input
					class="mt-16"
					bind:value={titleDraft}
					active
					placeholder={formatEntryDate(entryDate)}
				/>
				<div class="rowin mt-8">
					<Button
						class="grow"
						variant="colored"
						keepFocus
						disabled={savingTitle || !titleDraft.trim()}
						loading={savingTitle}
						loadingLabel="Сохраняем…"
						onclick={saveTitle}
					>
						Сохранить
					</Button>
					<Button class="grow-flat" variant="ghost" keepFocus onclick={cancelEditTitle}
						>Отмена</Button
					>
				</div>
				{#if canClearTitle}
					<Hint centered class="mt-8">
						<TextButton onclick={removeTitle}>убрать название</TextButton>
					</Hint>
				{/if}
			{/if}

			{#each posts as post (post.id)}
				{#snippet postText()}
					<MentionText body={post.body} />
				{/snippet}
				{#snippet postMedia()}
					{@const cover = coverMedia(post.media)}
					{@const count = mediaCount(post.media)}
					{@const loc = locationLabel(cover)}
					{#if cover}
						<MediaTile
							variant="feed"
							src={mediaUrls[tileBlobId(cover)]}
							kind={cover.kind === 'video' ? 'video' : 'photo'}
							durationMs={cover.video_duration_ms}
							crop={cover.crop}
							{count}
							locationLabel={loc || undefined}
							onclick={() => openAlbum(post.id)}
						/>
					{/if}
					<AttachmentList
						items={attachmentMedia(post.media)}
						origin={circle.origin}
						circleId={circle.circleId}
						circleName={circle.name}
						color={circle.colorHex}
						postId={post.id}
						coverUrls={mediaUrls}
					/>
				{/snippet}
				<PostCard
					onclick={() => openPost(post.id)}
					text={post.body ? postText : undefined}
					copyTextValue={post.body || undefined}
					copyLink={`${pageOrigin()}/circles/${circle.circleId}?post=${post.id}`}
					media={coverMedia(post.media) || attachmentMedia(post.media).length
						? postMedia
						: undefined}
				>
					{#snippet author()}
						<PostByline
							initial={authorInitial(post.author_name)}
							color={circle.colorHex}
							src={authorAvatarSrc(post)}
							name={post.author_name}
							time={formatPostTime(post.created_at)}
						/>
					{/snippet}
				</PostCard>
			{/each}
			{#if !posts.length}
				<Hint class="gutter">В этот день записей нет</Hint>
			{/if}
			{#if error}
				<Hint class="gutter-8">{error}</Hint>
			{/if}
		{/if}
	</div>
</CircleLayout>
