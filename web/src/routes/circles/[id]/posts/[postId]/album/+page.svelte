<script lang="ts">
	import { navigateBack } from '$lib/navigation/up';
	import { afterNavigate, goto } from '$app/navigation';
	import { resolveMediaUrls } from '$lib/media/batch';
	import { numberParam, withParam, withoutParam } from '$lib/nav/url';
	import { page } from '$app/state';
	import { getContext, onMount, untrack } from 'svelte';
	import BylineParts from '$ui/data/BylineParts.svelte';
	import MediaTile from '$ui/data/MediaTile.svelte';
	import PhotoGrid from '$ui/data/PhotoGrid.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import Loading from '$ui/Loading.svelte';
	import Lightbox from '$ui/overlays/Lightbox.svelte';
	import TextButton from '$ui/forms/TextButton.svelte';
	import CircleLayout from '$lib/layouts/CircleLayout.svelte';
	import { formatBytes } from '$lib/format/bytes';
	import { formatPostTime, pluralPhotos } from '$lib/format/time';
	import { CIRCLE_CTX, type CircleContext } from '$lib/journal/context';
	import { findPostDeep, loadFeed, loadFeedCached } from '$lib/journal/feed';
	import { paintFromSnapshots } from '$lib/journal/snapshot-first';
	import {
		albumCompressionHint,
		albumDownloadFilename,
		findPost,
		lightboxCaption,
		postBylineParts,
		photoMedia,
		tileBlobId
	} from '$lib/journal/present';
	import type { FeedPost, MediaSummary } from '$lib/journal/types';
	import type { MediaSize } from '$lib/journal/present';
	import { downloadBlob, getMediaUrl } from '$lib/media/objectUrl';
	import { keepLocalPoster } from '$lib/media/videoPoster';
	import { registerRefetch } from '$lib/sync/sync';

	const circle = getContext<CircleContext>(CIRCLE_CTX);
	const postId = $derived(page.params.postId ?? '');
	const lightboxIndex = $derived(numberParam(page.url, 'lb'));

	let post = $state<FeedPost | undefined>();
	let photos = $state<MediaSummary[]>([]);
	let urls = $state<Record<string, string>>({});
	// Размер снимка знает только сам файл: берём его, когда он открылся.
	let sizes = $state<Record<string, MediaSize>>({});
	let loading = $state(true);
	// Свежий ответ сети уже на экране — поздний снимок его не перетирает (C100).
	let freshApplied = false;
	let cachedRequested = false;

	const currentItem = $derived(photos[lightboxIndex]);
	const albumTitle = $derived(post ? pluralPhotos(photos.length) : '');
	// Запись этого альбома — для «Готово» и ссылки времени подписи (план 61, В-2).
	const postHref = $derived(`/circles/${circle.circleId}/posts/${postId}`);

	onMount(() => {
		void (async () => {
			await loadCached();
			await load();
		})();
		return registerRefetch({
			origin: circle.origin,
			circleId: circle.circleId,
			refetch: load
		});
	});

	// Плитки альбома: у ролика — его кадр; сам ролик качается, когда открыли.
	async function resolveTiles() {
		// Пачками: прежний цикл ждал ответа на каждый снимок по очереди.
		await resolveMediaUrls(
			circle.origin,
			photos.map((p) => tileBlobId(p)),
			(blobId, url) => {
				urls = { ...urls, [blobId]: url };
			}
		);
	}

	// Снимок ленты — первый кадр альбома записи (C100-6): фото и подпись на месте
	// до ответа сети, обложки подтягиваются следом.
	async function loadCached() {
		if (cachedRequested) return;
		cachedRequested = true;
		const painted = await paintFromSnapshots(
			() => freshApplied,
			async () => {
				const snap = await loadFeedCached(circle.origin, circle.circleId);
				const found = snap && findPost(snap.posts, postId);
				if (!found) return undefined;
				return () => {
					post = found;
					photos = photoMedia(found.media);
				};
			}
		);
		if (!painted) return;
		loading = false;
		void resolveTiles();
	}

	async function load() {
		try {
			const snap = await loadFeed(circle.origin, circle.circleId);
			freshApplied = true;
			// Запись может быть старше первой порции ленты — добираем её одну.
			post =
				findPost(snap.posts, postId) ??
				(await findPostDeep(circle.origin, circle.circleId, postId, snap.posts));
			photos = post ? photoMedia(post.media) : [];
			urls = {};
			videoAsked.clear();
			await resolveTiles();
		} finally {
			loading = false;
		}
	}

	// Ролик качается целиком — на медленной связи подпись говорит, сколько уже есть.
	let videoNote = $state<Record<string, string>>({});
	// Не $state: эффект ниже не должен перезапускаться от собственной работы.
	const videoAsked = new Set<string>();

	async function loadVideo(item: MediaSummary) {
		if (videoAsked.has(item.blob_id)) return;
		videoAsked.add(item.blob_id);
		videoNote = { ...videoNote, [item.blob_id]: 'загрузка…' };
		try {
			const url = await getMediaUrl(circle.origin, item.blob_id, {
				onProgress: (received, total) => {
					if (!total) return;
					const note = `загрузка · ${formatBytes(received)} из ${formatBytes(total)}`;
					videoNote = { ...videoNote, [item.blob_id]: note };
				}
			});
			urls = { ...urls, [item.blob_id]: url };
		} catch {
			videoAsked.delete(item.blob_id);
			videoNote = { ...videoNote, [item.blob_id]: 'не загрузилось' };
		}
	}

	$effect(() => {
		const item = currentItem;
		if (lightboxIndex < 0 || item?.kind !== 'video') return;
		untrack(() => void loadVideo(item));
	});

	// Ролик отправили без кадра: снимаем его здесь, раз файл уже скачан, —
	// плитки на этом устройстве дальше рисуют картинку.
	async function keepPoster(item: MediaSummary) {
		if (item.video_poster_blob_id || urls[tileBlobId(item)]) return;
		const url = await keepLocalPoster(circle.origin, item.blob_id, urls[item.blob_id]);
		if (url) urls = { ...urls, [tileBlobId(item)]: url };
	}

	function noteSize(blobId: string, width: number, height: number) {
		if (width > 0 && height > 0) sizes = { ...sizes, [blobId]: { width, height } };
	}

	// Просмотр фото — состояние экрана, а не шаг: открытие и закрытие заменяют
	// запись истории. Иначе «Назад» после закрытия открывал фото снова (C89).
	function openLightbox(index: number) {
		goto(withParam(page.url.pathname, 'lb', index), { replaceState: true, reset: false });
	}

	// Один снимок открывают сразу во весь экран (albumHref, ?single): альбом
	// под ним не нужен — закрытие возвращает туда, откуда открыли.
	const single = $derived(page.url.searchParams.has('single'));
	let openedFrom = '';
	afterNavigate(({ from }) => {
		if (!openedFrom && from) openedFrom = from.url.pathname + from.url.search;
	});

	function closeLightbox() {
		if (single) {
			void navigateBack();
			return;
		}
		const back = withoutParam(page.url, 'lb');
		if (back) goto(back, { replaceState: true, reset: false });
	}

	function downloadCurrent() {
		const item = photos[lightboxIndex];
		if (!item) return;
		void downloadBlob(circle.origin, item.blob_id, albumDownloadFilename(item, lightboxIndex));
	}
</script>

{#snippet photoCaption()}
	{#if post && currentItem}
		{@const parts = lightboxCaption(post, currentItem, formatPostTime, sizes[currentItem.blob_id])}
		<!-- Время публикации — ссылка на запись (план 61, В-2): альбом
		     открывают и из «Сетки», минуя саму запись. -->
		{#if parts.length > 1}
			{parts[0].text}{' · '}<TextButton onclick={() => goto(postHref)}>{parts[1].text}</TextButton
			>{#if parts.length > 2}{' · '}{/if}<BylineParts parts={parts.slice(2)} />
		{:else}
			<BylineParts {parts} />
		{/if}
	{/if}
{/snippet}

{#snippet albumSubtitle()}
	{#if post}<BylineParts parts={postBylineParts(post, formatPostTime)} />{/if}
{/snippet}

<!-- Шапка альбома с правым действием «К записи» (план 61, В-2): из фото,
     открытого с «Сетки», до записи один тап, без шага «Назад». -->
<CircleLayout
	app
	color={circle.color}
	title={loading ? '…' : albumTitle || 'Альбом'}
	subtitle={post ? albumSubtitle : undefined}
	tabs={false}
	commentBar={false}
	action="К записи"
	onaction={() => goto(postHref)}
	onback={navigateBack}
>
	{#if loading}
		<Loading />
	{:else if !post}
		<Hint class="gutter">Запись не найдена</Hint>
	{:else}
		<PhotoGrid class="mt-2 gap-4" album>
			{#each photos as photo, i (photo.blob_id)}
				<MediaTile
					variant="album"
					src={urls[tileBlobId(photo)]}
					kind={photo.kind === 'video' ? 'video' : 'photo'}
					durationMs={photo.video_duration_ms}
					coverLabel={photo.is_cover ? 'обложка' : undefined}
					onclick={() => openLightbox(i)}
				/>
			{/each}
		</PhotoGrid>
		{#if post}
			<Hint class="m-16-16-0 ctr-text">
				{albumCompressionHint(post)}
			</Hint>
		{/if}
	{/if}
</CircleLayout>

{#if lightboxIndex >= 0 && currentItem && post}
	{@const item = currentItem}
	<Lightbox
		fixed
		counter="{lightboxIndex + 1} из {photos.length}"
		caption={item.kind === 'video' && !urls[item.blob_id] ? videoNote[item.blob_id] : photoCaption}
		dotCount={photos.length}
		dotIndex={lightboxIndex}
		onDotSelect={openLightbox}
		onclose={closeLightbox}
		ondownload={item.kind === 'photo' || item.kind === 'video' ? downloadCurrent : undefined}
		onprev={lightboxIndex > 0 ? () => openLightbox(lightboxIndex - 1) : undefined}
		onnext={lightboxIndex < photos.length - 1 ? () => openLightbox(lightboxIndex + 1) : undefined}
	>
		{#snippet media()}
			{#if item.kind === 'video'}
				{#if urls[item.blob_id]}
					<!-- playsinline: на iPhone видео играет в лайтбоксе, а не уходит в полноэкранный плеер.
					     Без <track>: пустая дорожка субтитров держала Safari на readyState 2 —
					     ролик не играл (C26, найдено страницей диагностики, подтверждено
					     с iPhone 2026-10-23). Дорожку не возвращать. -->
					<!-- svelte-ignore a11y_media_has_caption -->
					<video
						src={urls[item.blob_id]}
						poster={urls[tileBlobId(item)]}
						controls
						playsinline
						preload="metadata"
						onloadedmetadata={(e) =>
							noteSize(item.blob_id, e.currentTarget.videoWidth, e.currentTarget.videoHeight)}
						onloadeddata={() => void keepPoster(item)}
					></video>
				{:else if urls[tileBlobId(item)]}
					<img draggable="false" src={urls[tileBlobId(item)]} alt="" />
				{/if}
			{:else}
				<img
					draggable="false"
					src={urls[item.blob_id]}
					alt=""
					onload={(e) => {
						const img = e.currentTarget as HTMLImageElement;
						noteSize(item.blob_id, img.naturalWidth, img.naturalHeight);
					}}
				/>
			{/if}
		{/snippet}
	</Lightbox>
{/if}
