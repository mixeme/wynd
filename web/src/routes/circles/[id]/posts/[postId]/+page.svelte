<script lang="ts">
	import { spaceNotice } from '$lib/circles/space';
	import { navigateBack, markBack } from '$lib/navigation/up';
	import { ctrlEnterSubmit } from '$lib/a11y/enter';
	import PostByline from '$ui/data/PostByline.svelte';
	import PullRefreshBand from '$ui/data/PullRefresh.svelte';
	import { PullRefresh } from '$lib/gestures/pullRefresh.svelte';
	import ReactionsSheet from '$ui/overlays/ReactionsSheet.svelte';
	import ConfirmDialog from '$ui/overlays/ConfirmDialog.svelte';
	import AttachmentList from '$ui/data/AttachmentList.svelte';
	import MentionText from '$ui/data/MentionText.svelte';
	import { pageOrigin } from '$lib/desktop/bridge';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { getContext, onDestroy, onMount, tick } from 'svelte';
	import Thread from '$ui/data/Thread.svelte';
	import CommentMedia from '$ui/data/CommentMedia.svelte';
	import CommentRow from '$ui/data/CommentRow.svelte';
	import Lightbox from '$ui/overlays/Lightbox.svelte';
	import Button from '$ui/forms/Button.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import Loading from '$ui/Loading.svelte';
	import TextArea from '$ui/forms/TextArea.svelte';
	import CommentMediaEdit from '$ui/forms/CommentMediaEdit.svelte';
	import FilePicker from '$ui/forms/FilePicker.svelte';
	import MediaTile from '$ui/data/MediaTile.svelte';
	import PostCard from '$ui/data/PostCard.svelte';
	import ReactionBar from '$ui/data/ReactionBar.svelte';
	import Icon from '$ui/Icon.svelte';
	import IconButton from '$ui/forms/IconButton.svelte';
	import CircleLayout from '$lib/layouts/CircleLayout.svelte';
	import { authErrorHint } from '$lib/auth/auth';
	import { fetchMembers, type MemberInfo } from '$lib/circles/settings';
	import {
		formatClock,
		formatEntryDate,
		formatPostTime,
		formatSessionDay,
		isEditableActive
	} from '$lib/format/time';
	import { isPostArchiveLocked } from '$lib/journal/archive';
	import { CIRCLE_CTX, type CircleContext } from '$lib/journal/context';
	import { fetchPost, findPostDeep } from '$lib/journal/feed';
	import { circleReading } from '$lib/journal/reading.svelte';
	import {
		attachmentMedia,
		authorInitial,
		coverMedia,
		findPost,
		groupReactions,
		isAttachedToOtherDay,
		ownReaction,
		reactionEmoji,
		REACTION_OPTIONS,
		albumHref,
		commentMediaItems,
		commentPhotoIds,
		photoMedia,
		tileBlobId,
		type CommentMediaItem
	} from '$lib/journal/present';
	import { applyOwnReaction, canReact } from '$lib/journal/reactions';
	import {
		createComment,
		deleteComment,
		editComment,
		fetchCompression,
		removeReaction,
		setReaction,
		uploadBlob
	} from '$lib/journal/posts';
	import type { Comment, FeedPost, MediaSummary } from '$lib/journal/types';
	import { downloadBlob, getMediaUrl } from '$lib/media/objectUrl';
	import { avatarFor, ensureAvatar } from '$lib/session/avatars.svelte';
	import { resolveMediaUrls } from '$lib/media/batch';
	import {
		compressAudio,
		compressImage,
		fileToQueueBuffer,
		isImageFile
	} from '$lib/media/compress';
	import { audioMime } from '$lib/media/audioTags';
	import { stripGeoQueueFile } from '$lib/media/stripGeo';
	import type { VoiceTake } from '$lib/media/voiceRecorder.svelte';
	import type { CommentQueuePayload, QueueFile, QueueMediaMeta } from '$lib/idb/db';
	import { formatBytes } from '$lib/format/bytes';
	import { numberParam } from '$lib/nav/url';
	import { uuid } from '$lib/uuid';
	import {
		enqueueComment,
		enqueueReaction,
		enqueueReactionRemove,
		listQueuedComments,
		loadQueuedComment,
		queuedTimeLabel,
		removeQueueItem,
		updateQueuedComment,
		subscribeQueue,
		subscribeQueueProgress,
		type QueuedCommentView
	} from '$lib/queue/queue';
	import { isTransportError } from '$lib/queue/transport';
	import { registerRefetch } from '$lib/sync/sync';

	const circle = getContext<CircleContext>(CIRCLE_CTX);
	// Лента круга — та же, что у экрана ленты (C95-1): запись открывается из
	// загруженного, обновления идут фоном через общий контроллер.
	const shared = circleReading(circle.origin, circle.circleId, () => circle.lastReadSeq);
	// Места нет (C42): ни ответить, ни поправить, ни реакции (3.10).
	const canSay = $derived(circle.canWrite && !circle.spaceFull);
	const notice = $derived(spaceNotice(circle));
	const postId = $derived(page.params.postId ?? '');

	let post = $state<FeedPost | undefined>();
	let coverUrl = $state('');
	let audioCoverUrls = $state<Record<string, string>>({});
	let loading = $state(true);
	let error = $state('');
	let draft = $state('');
	// Флаги «идёт отправка»: защита от второго нажатия (GUI-8).
	let sending = $state(false);
	let reacting = $state(false);
	let editingCommentId = $state('');
	let editingCommentBody = $state('');
	let savingCommentEdit = $state(false);
	let deleteCommentOpen = $state(false);
	let deleteCommentId = $state('');
	// Правка вложений (C53): оставшиеся с сервера и добавленные при правке.
	let editingKept = $state<MediaSummary[]>([]);
	let editingAdded = $state.raw<PendingMedia[]>([]);
	let editingOriginalCount = 0;
	let editPicker: FilePicker | undefined = $state();
	let editPhotoPicker: FilePicker | undefined = $state();
	// Правка реплики, которая ещё в очереди: её файлы — на устройстве.
	let editingQueueId = $state<number | null>(null);
	let editingQueuePayload: CommentQueuePayload | undefined;
	let deleteQueuedOpen = $state(false);
	let deleteQueuedId = $state<number | null>(null);
	let activeMemberCount = $state(2);
	let members = $state<MemberInfo[]>([]);
	let queuedComments = $state<QueuedCommentView[]>([]);
	let pickerOpen = $state(false);

	// Себя не упоминают: в списке — остальные участники круга.
	const commentMembers = $derived(
		members.filter((m) => m.status === 'active' && m.identity_id !== circle.identityId)
	);

	const soloCircle = $derived(activeMemberCount === 1);
	const reactionActor = $derived({
		identityId: circle.identityId,
		identityName: circle.identityName
	});
	const reactionsOpen = $derived(page.url.searchParams.has('reactions'));

	const postLocked = $derived(
		post
			? isPostArchiveLocked(
					Boolean(circle.archiveCycle?.active),
					circle.archiveCycle?.cutoff_date,
					post.created_at
				)
			: false
	);

	// Запись старше отсечки: полоса на месте поля комментария — когда она
	// удалится и что комментировать нельзя (владелец, 2026-10-15).
	const lockedNote = $derived(
		postLocked && circle.canWrite && circle.archiveCycle?.deadline
			? `Запись удалится ${formatSessionDay(circle.archiveCycle.deadline)} — комментировать нельзя`
			: ''
	);

	// Снимки реплик в очереди ещё на устройстве: адреса живут, пока они в ней.
	let queuedUrls = $state<Record<string, string>>({});
	// Доля ушедших байт у реплики, которая отправляется сейчас.
	let sendProgress = $state<Record<number, number>>({});

	// Ключ снимка — вместе с файлом, а не только номером: после правки реплики
	// в очереди на том же месте другой снимок, и старый адрес показал бы прежний.
	function queuedMediaKey(id: number, i: number, m: { name: string; size: number }): string {
		return `${id}:${i}:${m.name}:${m.size}`;
	}

	function refreshQueued() {
		void listQueuedComments(circle.origin, circle.circleId, postId).then((items) => {
			// Реплика ушла из очереди — она уже на сервере, перечитываем нить.
			const left = items.length < queuedComments.length;
			const next: Record<string, string> = {};
			for (const item of items) {
				item.media.forEach((m, i) => {
					if (!m.preview) return;
					const key = queuedMediaKey(item.id, i, m);
					next[key] =
						queuedUrls[key] ??
						URL.createObjectURL(new Blob([m.preview.data], { type: m.preview.type }));
				});
			}
			for (const [key, url] of Object.entries(queuedUrls)) {
				if (!next[key]) URL.revokeObjectURL(url);
			}
			queuedUrls = next;
			queuedComments = items;
			if (left) void load();
		});
	}

	function queuedMediaItems(item: QueuedCommentView): CommentMediaItem[] {
		return item.media.map((m, i) => {
			const key = queuedMediaKey(item.id, i, m);
			if (m.kind === 'photo') return { key, kind: 'photo', url: queuedUrls[key] };
			if (m.voice) return { key, kind: 'voice', peaks: m.peaks, durationMs: m.duration_ms };
			return { key, kind: 'file', name: m.name, size: m.size };
		});
	}

	// Вложения комментария (4.20): выбранное ждёт отправки полоской над полем.
	const MAX_COMMENT_MEDIA = 10;
	interface PendingMedia {
		key: string;
		file: QueueFile;
		meta: QueueMediaMeta;
		url?: string;
	}
	// $state.raw: файлы уходят в IndexedDB, а реактивную обёртку она не клонирует.
	let pending = $state.raw<PendingMedia[]>([]);
	let preparing = $state('');
	// Адреса снимков из комментариев по blob id.
	let mediaUrls = $state<Record<string, string>>({});

	function takeRoom(files: File[]): File[] {
		const room = MAX_COMMENT_MEDIA - pending.length;
		if (files.length > room) error = `В комментарии не больше ${MAX_COMMENT_MEDIA} вложений`;
		return files.slice(0, Math.max(0, room));
	}

	// C22: «Место со снимков» выключено — координаты не идут в круг и в байтах
	// вложения; GPS в EXIF оригинала стирается до отправки.
	function placeless(q: QueueFile): QueueFile {
		return circle.sharePlace ? q : stripGeoQueueFile(q);
	}

	async function addPhotos(files: File[]) {
		error = '';
		const picked = takeRoom(files.filter(isImageFile));
		if (!picked.length) return;
		// Сжатие снимка — секунда-другая: говорим, что выбор принят.
		preparing = 'Готовим фото…';
		try {
			const compression = await fetchCompression(circle.origin).catch(() => undefined);
			for (const file of picked) {
				const image = placeless(
					await compressImage(file, compression).catch(() => fileToQueueBuffer(file))
				);
				pending = [
					...pending,
					{
						key: uuid(),
						file: image,
						meta: { kind: 'photo' },
						url: URL.createObjectURL(new Blob([image.data], { type: image.type }))
					}
				];
			}
		} finally {
			preparing = '';
		}
	}

	async function addFiles(files: File[]) {
		error = '';
		const picked = takeRoom(files);
		if (!picked.length) return;
		const compression = await fetchCompression(circle.origin).catch(() => undefined);
		const maxBytes = compression?.attachment_max_bytes ?? 0;
		for (const file of picked) {
			if (maxBytes > 0 && file.size > maxBytes) {
				error = `Файл больше ${formatBytes(maxBytes)} — сервер не примет`;
				continue;
			}
			pending = [
				...pending,
				{
					key: uuid(),
					file: placeless(await fileToQueueBuffer(file)),
					meta: { kind: 'attachment' }
				}
			];
		}
	}

	function dropPending(list: PendingMedia[]) {
		for (const p of list) if (p.url) URL.revokeObjectURL(p.url);
	}

	function removePending(index: number) {
		dropPending(pending.slice(index, index + 1));
		pending = pending.filter((_, i) => i !== index);
	}

	// Реплика с вложением всегда идёт через очередь, как запись с фото: файл
	// догружается после обрыва, без сети ждёт её, второй раз не создаётся.
	async function enqueueWithMedia(text: string, items: PendingMedia[]) {
		await enqueueComment(
			circle.origin,
			circle.circleId,
			{ post_id: postId, body: text, media_meta: items.map((p) => p.meta) },
			items.map((p) => p.file)
		);
		refreshQueued();
	}

	async function sendVoice(take: VoiceTake) {
		if (postLocked || preparing) return;
		preparing = 'Готовим голосовое…';
		error = '';
		try {
			const compression = await fetchCompression(circle.origin).catch(() => undefined);
			// Как голосовое записью (4.13): 64 кбит/с, перекодируем всегда.
			const { fallbackReason: _reason, ...audio } = await compressAudio(
				take.file,
				compression,
				undefined,
				{ bitrateKbps: 64, force: true }
			);
			await enqueueWithMedia('', [
				{
					key: uuid(),
					file: { ...audio, type: audioMime(audio.name, audio.type) },
					meta: {
						kind: 'attachment',
						voice: true,
						audio_duration_ms: Math.round(take.durationMs),
						audio_peaks: take.peaks
					}
				}
			]);
		} catch (err) {
			error = authErrorHint(err);
		} finally {
			preparing = '';
		}
	}

	function downloadFile(item: CommentMediaItem) {
		if (item.blobId) void downloadBlob(circle.origin, item.blobId, item.name || 'файл');
	}

	// Снимок комментария во весь экран (4.21): листаем в пределах реплики.
	// Состояние — в адресе: «Назад» закрывает, а превью в ленте (4.22)
	// открывает сразу нужный снимок.
	const lbComment = $derived(page.url.searchParams.get('cphoto') ?? '');
	const lbPhotos = $derived(
		lbComment ? commentPhotoIds(post?.comments?.find((c) => c.id === lbComment)?.media) : []
	);
	const lbIndex = $derived(
		Math.min(Math.max(numberParam(page.url, 'lb', 0), 0), Math.max(lbPhotos.length - 1, 0))
	);
	// Экран пересоздаётся при смене адреса, поэтому «открыли отсюда» — тоже
	// в адресе: закрытие тогда оставляет в обсуждении, а не уводит туда,
	// откуда пришли.
	const lbOpenedHere = $derived(page.url.searchParams.has('here'));

	function commentPhotoUrl(commentId: string, index: number, here: boolean): string {
		const params = new URLSearchParams({ cphoto: commentId, lb: String(index) });
		if (here) params.set('here', '1');
		return `${page.url.pathname}?${params}`;
	}

	function openCommentPhoto(commentId: string, index: number) {
		goto(commentPhotoUrl(commentId, index, true));
	}

	function showCommentPhoto(index: number) {
		goto(commentPhotoUrl(lbComment, index, lbOpenedHere), { replaceState: true });
	}

	function closeCommentPhoto() {
		if (lbOpenedHere) {
			// Не шаг истории: системную «Назад» экран забирает себе (C13).
			goto(page.url.pathname, { replaceState: true });
			return;
		}
		// Открыли из ленты или по ссылке — возвращаемся туда, откуда пришли.
		goBack();
	}

	onDestroy(() => {
		dropPending(pending);
		for (const url of Object.values(queuedUrls)) URL.revokeObjectURL(url);
	});

	// Обновление жестом (3.5), как в ленте: тянешь экран от верха.
	let listEl: HTMLDivElement | undefined = $state();
	const ptr = new PullRefresh(
		() => listEl?.scrollTop ?? 0,
		() => load()
	);
	onDestroy(() => ptr.destroy());

	onMount(() => {
		void fetchMembers(circle.origin, circle.circleId)
			.then((list) => {
				members = list;
				activeMemberCount = list.filter((m) => m.status === 'active').length;
			})
			.catch(() => {
				members = [];
				activeMemberCount = 2;
			});
		void load();
		refreshQueued();
		const unsubQueue = subscribeQueue(refreshQueued);
		const unsubProgress = subscribeQueueProgress((id, fraction) => {
			const next = { ...sendProgress };
			if (fraction === undefined) delete next[id];
			else next[id] = fraction;
			sendProgress = next;
		});
		const unsubSync = registerRefetch({
			origin: circle.origin,
			circleId: circle.circleId,
			refetch: load
		});
		return () => {
			unsubQueue();
			unsubProgress();
			unsubSync();
		};
	});

	async function load() {
		const cached = shared.feed.posts.find((p) => p.id === postId);
		if (cached) {
			// Запись и обсуждение уже в загруженной ленте (C95-1): текст и нить
			// открываются сразу, обложки и лица — фоном, обновление — тоже фоном.
			post = cached;
			loading = false;
		} else {
			// Прямой вход (поиск, пуш, ссылка): снимок на устройстве и уже
			// загруженная лента — сначала, иначе точечный запрос одной записи:
			// листать порции ленты в поисках старой записи не нужно.
			const found = await findPostDeep(circle.origin, circle.circleId, postId, shared.feed.posts);
			if (found) {
				post = found;
			} else {
				error = 'Не удалось загрузить запись';
			}
			loading = false;
		}
		void resolvePostMedia();
		void refreshSilently();
		void showLinkedComment();
	}

	// Обложки и лица после текста: нить их не ждёт.
	async function resolvePostMedia() {
		const cover = post ? coverMedia(post.media) : undefined;
		if (cover) {
			// Ролик без кадра — плитка со значком, а не ошибка всей записи.
			coverUrl = await getMediaUrl(circle.origin, tileBlobId(cover)).catch(() => '');
		} else {
			coverUrl = '';
		}
		const covers: Record<string, string> = {};
		for (const att of post?.media ?? []) {
			const id = att.audio_cover_blob_id;
			if (!id || covers[id]) continue;
			try {
				covers[id] = await getMediaUrl(circle.origin, id);
			} catch {
				/* плитка останется пустой */
			}
		}
		audioCoverUrls = covers;
		// Аватары — в единый кэш: лента и обсуждение показывают одно фото,
		// а событие avatar_set обновляет его для всех (проблема 3, 11.12).
		if (post?.author_avatar_blob_id) {
			void ensureAvatar(circle.origin, post.identity_id, post.author_avatar_blob_id);
		}
		for (const comment of post?.comments ?? []) {
			const blob = comment.author_avatar_blob_id;
			if (blob) void ensureAvatar(circle.origin, comment.identity_id, blob);
		}
		// Снимки из комментариев — пачками поверх, нить их не ждёт.
		const photoIds = new Set<string>();
		for (const comment of post?.comments ?? []) {
			for (const id of commentPhotoIds(comment.media)) {
				if (!mediaUrls[id]) photoIds.add(id);
			}
		}
		const photoUrls: Record<string, string> = {};
		await resolveMediaUrls(circle.origin, [...photoIds], (blobId, url) => {
			photoUrls[blobId] = url;
		});
		if (Object.keys(photoUrls).length) mediaUrls = { ...mediaUrls, ...photoUrls };
	}

	// Обновление в фоне тем же контроллером, что у экрана ленты (C95-1):
	// сервер мог добавить ответы, пока читали ленту.
	async function refreshSilently() {
		try {
			if (findPost(shared.feed.posts, postId)) {
				// Догруженные старшие порции не перечитываем: запись в них остаётся.
				await shared.feed.load({ refreshOlder: false });
				const fresh = findPost(shared.feed.posts, postId);
				if (fresh) post = fresh;
			} else {
				// Запись старше загруженной ленты — обновляем её одну, не ленту.
				const fresh = await fetchPost(circle.origin, circle.circleId, postId);
				post = fresh;
			}
			if (post) void resolvePostMedia();
		} catch {
			/* фон: обрыв сети не сбрасывает экран */
		}
	}

	// Из «Откликов» (3.18) и из поиска найденное открывается у себя:
	// комментарий — в обсуждении, файл или звук — строкой, запись — целиком.
	// Экран встаёт на него и на миг подсвечивает. Один раз за вход.
	let linkedShown = false;
	async function showLinkedComment() {
		const params = page.url.searchParams;
		const comment = params.get('comment');
		const media = params.get('media');
		const found = params.has('found');
		if ((!comment && !media && !found) || linkedShown) return;
		linkedShown = true;
		await tick();
		const selector = comment
			? `.cmt.c-${CSS.escape(comment)}`
			: media
				? `.att.m-${CSS.escape(media)}`
				: '.post';
		const el = document.querySelector<HTMLElement>(selector);
		if (!el) return;
		el.scrollIntoView({ block: 'center' });
		el.classList.add('linked');
		setTimeout(() => el.classList.remove('linked'), 1600);
	}

	// Родитель записи — экран круга, где её открыли: вкладка, день, поиск; из
	// глобального поиска — он сам (план 46, C13). Пришли иначе (пуш, ссылка,
	// своя же правка) — лента.
	//
	// Источник берём из карты истории в момент нажатия, а не из afterNavigate:
	// при входе из глобального поиска afterNavigate не получает from, и запись
	// уходила в ленту (C87). Карта обновляется и при replaceState поиска.

	function goBack() {
		void navigateBack();
	}

	function openEdit() {
		goto(`/circles/${circle.circleId}/compose?post=${postId}`);
	}

	function openAlbum() {
		goto(albumHref(circle.circleId, postId, photoMedia(post?.media).length));
	}

	// «В ленте»: показать запись в ленте круга — тот же адрес, что из уведомления
	// и поиска, лента прокручивает к записи и подсвечивает её.
	//
	// С заменой записи (слово владельца 05.12): лента выше обсуждения, и
	// «Назад» из неё идёт дальше — туда, откуда открыли обсуждение, а при заходе
	// по уведомлению — на улочку. Обсуждение снова открывается тапом по карточке.
	function openInFeed() {
		// «В ленте» — подъём к родителю (круг), как «Назад»: сдвиг вправо.
		markBack();
		goto(`/circles/${circle.circleId}?post=${encodeURIComponent(postId)}`, { replaceState: true });
	}

	function canEditComment(comment: Comment): boolean {
		return (
			canSay &&
			comment.identity_id === circle.identityId &&
			isEditableActive(comment.editable_until)
		);
	}

	// Удалять своё можно и без места (C42): удаление освобождает его. Правка —
	// нет: на экране правки «Сохранить» погашено, «Удалить запись» на месте.
	function canDeleteComment(comment: Comment): boolean {
		return (
			circle.canWrite &&
			comment.identity_id === circle.identityId &&
			isEditableActive(comment.editable_until)
		);
	}

	function canEditPost(currentPost: FeedPost): boolean {
		return (
			circle.canWrite &&
			currentPost.identity_id === circle.identityId &&
			isEditableActive(currentPost.editable_until)
		);
	}

	function startEditComment(comment: Comment) {
		editingCommentId = comment.id;
		editingCommentBody = comment.body;
		editingKept = [...(comment.media ?? [])];
		editingOriginalCount = editingKept.length;
		dropPending(editingAdded);
		editingAdded = [];
	}

	async function startEditQueued(id: number) {
		const record = await loadQueuedComment(id);
		if (!record) return;
		cancelEditComment();
		const payload = record.payload as CommentQueuePayload;
		editingQueueId = id;
		editingQueuePayload = payload;
		editingCommentBody = payload.body;
		editingAdded = (record.files ?? []).map((file, i) => {
			const meta = payload.media_meta?.[i] ?? { kind: 'attachment' };
			return {
				key: uuid(),
				file,
				meta,
				url:
					meta.kind === 'photo'
						? URL.createObjectURL(new Blob([file.data], { type: file.type }))
						: undefined
			};
		});
	}

	async function saveQueuedEdit() {
		const id = editingQueueId;
		const payload = editingQueuePayload;
		const text = editingCommentBody.trim();
		if (id === null || !payload || (!text && !editingAdded.length)) return;
		await updateQueuedComment(
			id,
			{ ...payload, body: text, media_meta: editingAdded.map((p) => p.meta) },
			editingAdded.map((p) => p.file)
		);
		cancelEditComment();
		refreshQueued();
	}

	// Удаление реплики из очереди спрашивают: файлы уже на устройстве, но потеря текста и вложений необратима.
	function removeQueued(id: number) {
		deleteQueuedId = id;
		deleteQueuedOpen = true;
	}

	async function confirmRemoveQueued() {
		const id = deleteQueuedId;
		deleteQueuedOpen = false;
		deleteQueuedId = null;
		if (id === null) return;
		await removeQueueItem(id);
		refreshQueued();
	}

	function cancelEditComment() {
		editingQueueId = null;
		editingQueuePayload = undefined;
		editingCommentId = '';
		editingCommentBody = '';
		editingKept = [];
		dropPending(editingAdded);
		editingAdded = [];
	}

	const editingItems = $derived([
		...editingKept.map((m) => ({
			key: m.blob_id,
			url: m.kind === 'photo' ? mediaUrls[m.blob_id] : undefined,
			name: m.voice ? 'голосовое' : m.filename || 'файл'
		})),
		...editingAdded.map((p) => ({ key: p.key, url: p.url, name: p.file.name }))
	]);

	function removeEditingItem(index: number) {
		if (index < editingKept.length) {
			editingKept = editingKept.filter((_, i) => i !== index);
			return;
		}
		const at = index - editingKept.length;
		dropPending(editingAdded.slice(at, at + 1));
		editingAdded = editingAdded.filter((_, i) => i !== at);
	}

	// Снимок сжимается, как в строке ввода; файл больше предела сервера — отказ.
	async function addEditingFiles(files: File[]) {
		error = '';
		const room = MAX_COMMENT_MEDIA - editingKept.length - editingAdded.length;
		if (files.length > room) error = `В комментарии не больше ${MAX_COMMENT_MEDIA} вложений`;
		const picked = files.slice(0, Math.max(0, room));
		if (!picked.length) return;
		preparing = 'Готовим вложения…';
		try {
			const compression = await fetchCompression(circle.origin).catch(() => undefined);
			const maxBytes = compression?.attachment_max_bytes ?? 0;
			for (const file of picked) {
				if (isImageFile(file)) {
					const image = placeless(
						await compressImage(file, compression).catch(() => fileToQueueBuffer(file))
					);
					editingAdded = [
						...editingAdded,
						{
							key: uuid(),
							file: image,
							meta: { kind: 'photo' },
							url: URL.createObjectURL(new Blob([image.data], { type: image.type }))
						}
					];
					continue;
				}
				if (maxBytes > 0 && file.size > maxBytes) {
					error = `Файл больше ${formatBytes(maxBytes)} — сервер не примет`;
					continue;
				}
				editingAdded = [
					...editingAdded,
					{
						key: uuid(),
						file: placeless(await fileToQueueBuffer(file)),
						meta: { kind: 'attachment' }
					}
				];
			}
		} finally {
			preparing = '';
		}
	}

	async function saveCommentEdit(commentId: string) {
		const text = editingCommentBody.trim();
		// Слова можно стереть, только если у реплики остаются вложения (4.19).
		if (!text && !editingItems.length) return;
		if (savingCommentEdit) return;
		savingCommentEdit = true;
		error = '';
		try {
			const mediaChanged = editingAdded.length > 0 || editingKept.length !== editingOriginalCount;
			if (mediaChanged) {
				// Новые файлы — на сервер, затем весь список разом.
				const ids: string[] = [];
				for (const p of editingAdded) ids.push(await uploadBlob(circle.origin, p.file));
				const media = [
					...editingKept.map((m) => ({
						blob_id: m.blob_id,
						kind: m.kind,
						voice: m.voice,
						audio_duration_ms: m.audio_duration_ms,
						audio_peaks: m.audio_peaks
					})),
					...editingAdded.map((p, i) => ({ blob_id: ids[i], kind: p.meta.kind }))
				];
				await editComment(circle.origin, circle.circleId, postId, commentId, text, media);
			} else {
				await editComment(circle.origin, circle.circleId, postId, commentId, text);
			}
			// Форму убираем после перечитывания: иначе на её месте успевал
			// мелькнуть старый текст.
			await load();
			cancelEditComment();
		} catch (err) {
			error = authErrorHint(err);
		} finally {
			savingCommentEdit = false;
		}
	}

	// Удаление комментария спрашивают: он исчезает у всех и вернуть его нельзя.
	function removeComment(commentId: string) {
		deleteCommentId = commentId;
		deleteCommentOpen = true;
	}

	async function confirmRemoveComment() {
		const commentId = deleteCommentId;
		deleteCommentOpen = false;
		deleteCommentId = '';
		if (!commentId) return;
		error = '';
		try {
			await deleteComment(circle.origin, circle.circleId, postId, commentId);
			await load();
		} catch (err) {
			error = authErrorHint(err);
		}
	}

	async function sendComment() {
		// Два быстрых нажатия — два комментария (GUI-8).
		if (postLocked || sending) return;
		const text = draft.trim();
		if (!text && !pending.length) return;
		sending = true;
		error = '';
		// Ключ один на все попытки: оборванный ответ не создаст вторую реплику.
		const clientId = uuid();
		if (pending.length) {
			// Своя ветка: при сбое вложения остаются над полем, а не уходит
			// один текст без них.
			const items = pending;
			try {
				await enqueueWithMedia(text, items);
				pending = [];
				dropPending(items);
				draft = '';
			} catch (err) {
				error = authErrorHint(err);
			} finally {
				sending = false;
			}
			return;
		}
		try {
			if (navigator.onLine) {
				await createComment(circle.origin, circle.circleId, postId, text, clientId);
				draft = '';
				await load();
			} else {
				await enqueueComment(circle.origin, circle.circleId, { post_id: postId, body: text });
				draft = '';
				refreshQueued();
			}
		} catch (err) {
			if (isTransportError(err)) {
				await enqueueComment(circle.origin, circle.circleId, { post_id: postId, body: text });
				draft = '';
				refreshQueued();
				return;
			}
			error = authErrorHint(err);
		} finally {
			sending = false;
		}
	}

	function commentAvatarSrc(comment: Comment): string | undefined {
		if (comment.identity_id === circle.identityId && circle.avatarUrl) return circle.avatarUrl;
		return avatarFor(circle.origin, comment.identity_id);
	}

	function openReactions() {
		// Замена записи, а не шаг: лист — состояние экрана. Со своей записью
		// системная «Назад» после закрытия возвращалась на `?reactions` и
		// открывала лист снова (C112).
		goto(`${page.url.pathname}?reactions=1`, { replaceState: true });
	}

	function closeReactions() {
		goto(page.url.pathname, { replaceState: true });
	}

	function showReactionPlus(currentPost: FeedPost): boolean {
		return canReact(currentPost.reactions, reactionActor, {
			canWrite: canSay,
			solo: soloCircle,
			locked: postLocked
		});
	}

	function applyReaction(emoji: string | null) {
		if (!post) return;
		post = {
			...post,
			reactions: applyOwnReaction(post.reactions, post.id, emoji, reactionActor)
		};
	}

	async function pickReaction(currentPost: FeedPost, emoji: string) {
		if (postLocked || reacting) return;
		reacting = true;
		const mine = ownReaction(currentPost.reactions, circle.identityId);
		const removing = mine?.emoji === emoji;
		error = '';
		try {
			if (navigator.onLine) {
				if (removing) {
					await removeReaction(circle.origin, circle.circleId, currentPost.id);
				} else {
					await setReaction(circle.origin, circle.circleId, currentPost.id, emoji);
				}
				pickerOpen = false;
				await load();
			} else {
				if (removing) {
					await enqueueReactionRemove(circle.origin, circle.circleId, currentPost.id);
					applyReaction(null);
				} else {
					await enqueueReaction(circle.origin, circle.circleId, {
						post_id: currentPost.id,
						emoji
					});
					applyReaction(emoji);
				}
				pickerOpen = false;
			}
		} catch (err) {
			error = authErrorHint(err);
		} finally {
			reacting = false;
		}
	}
</script>

<!-- Полоса вместо строки ввода, когда места нет (3.10, 3.11) и когда запись
     старше отсечки архивации (владелец, 2026-10-15). -->
{#snippet spaceNote()}
	{#if lockedNote}
		{lockedNote}
	{:else if notice}
		{notice.first}<br />
		{#if notice.href}
			<a class="under" href={notice.href}>{notice.second}</a>
		{:else}
			{notice.second}
		{/if}
	{/if}
{/snippet}

<CircleLayout
	app
	color={circle.color}
	title="Обсуждение"
	tabs={false}
	action="В ленте"
	onaction={openInFeed}
	commentPlaceholder="Написать комментарий…"
	{commentMembers}
	commentBusy={sending}
	bind:commentDraft={draft}
	commentBar={canSay && !postLocked}
	notice={notice || lockedNote ? spaceNote : undefined}
	commentStatus={preparing}
	commentPhotoAccept="image/*"
	commentPending={pending.map((p) => ({ key: p.key, url: p.url, name: p.file.name }))}
	onCommentRemovePending={removePending}
	onCommentPhotos={(files) => void addPhotos(files)}
	onCommentFiles={(files) => void addFiles(files)}
	onCommentVoice={(take) => void sendVoice(take)}
	onback={goBack}
	onCommentSend={canSay && !postLocked ? sendComment : undefined}
>
	<PullRefreshBand pull={ptr.state} />
	<div
		class="feed"
		role="feed"
		aria-label="Запись"
		bind:this={listEl}
		ontouchstart={ptr.start}
		ontouchmove={ptr.move}
		ontouchend={ptr.end}
	>
		{#if loading}
			<Loading />
		{:else if !post}
			<Hint class="gutter">{error || 'Запись не найдена'}</Hint>
		{:else}
			{@const currentPost = post}
			{@const cover = coverMedia(currentPost.media)}
			{#snippet postHeaderRight()}
				<div class="gap-10 ml-auto flex-mid">
					{#if canEditPost(currentPost)}
						<IconButton name="edit" label="Править" size="sm" onclick={openEdit} />
					{/if}
					{#if cover && (coverUrl || cover.kind === 'video')}
						<MediaTile
							variant="headerMini"
							src={coverUrl || undefined}
							kind={cover.kind === 'video' ? 'video' : 'photo'}
							aria-label="Открыть альбом"
							onclick={openAlbum}
						/>
					{/if}
				</div>
			{/snippet}
			{#snippet postText()}
				<MentionText body={currentPost.body} />
			{/snippet}
			{#snippet postMedia()}
				<AttachmentList
					items={attachmentMedia(currentPost.media)}
					origin={circle.origin}
					circleId={circle.circleId}
					circleName={circle.name}
					color={circle.colorHex}
					postId={currentPost.id}
					coverUrls={audioCoverUrls}
				/>
			{/snippet}
			<PostCard
				class="mt-8"
				headerRight={postHeaderRight}
				text={currentPost.body ? postText : undefined}
				copyTextValue={currentPost.body || undefined}
				copyLink={`${pageOrigin()}/circles/${circle.circleId}?post=${currentPost.id}`}
				media={attachmentMedia(currentPost.media).length ? postMedia : undefined}
			>
				{#snippet author()}
					<PostByline
						initial={authorInitial(currentPost.author_name)}
						color={circle.colorHex}
						src={currentPost.identity_id === circle.identityId && circle.avatarUrl
							? circle.avatarUrl
							: avatarFor(circle.origin, currentPost.identity_id)}
						name={currentPost.author_name}
						time={formatPostTime(currentPost.created_at)}
						day={isAttachedToOtherDay(currentPost)
							? formatEntryDate(currentPost.entry_date)
							: undefined}
					/>
				{/snippet}
				{#snippet reactions()}
					{#if !soloCircle}
						<ReactionBar
							groups={groupReactions(currentPost.reactions).map((g) => ({
								emoji: reactionEmoji(g.emoji),
								names: g.names
							}))}
							keys={REACTION_OPTIONS}
							showAdd={showReactionPlus(currentPost) && !pickerOpen}
							{pickerOpen}
							selectedKey={ownReaction(currentPost.reactions, circle.identityId)?.emoji ?? ''}
							onopenList={openReactions}
							onadd={() => {
								pickerOpen = true;
							}}
							onpick={(key) => void pickReaction(currentPost, key)}
						/>
					{/if}
				{/snippet}
			</PostCard>

			<FilePicker
				bind:this={editPhotoPicker}
				accept="image/*"
				multiple
				onfiles={(files) => void addEditingFiles(files)}
			/>
			<FilePicker
				bind:this={editPicker}
				accept="*/*"
				multiple
				onfiles={(files) => void addEditingFiles(files)}
			/>
			<Thread>
				{#each currentPost.comments ?? [] as comment (comment.id)}
					<CommentRow
						class="c-{comment.id}"
						initial={authorInitial(comment.author_name)}
						name={comment.author_name}
						color={circle.colorHex}
						src={commentAvatarSrc(comment)}
						copyTextValue={comment.body || undefined}
						onedit={canEditComment(comment) && editingCommentId !== comment.id
							? () => startEditComment(comment)
							: undefined}
						ondelete={canDeleteComment(comment) && editingCommentId !== comment.id
							? () => removeComment(comment.id)
							: undefined}
					>
						{#snippet time()}{formatClock(comment.created_at)}{/snippet}
						{#snippet children()}
							{#if editingCommentId === comment.id}
								<TextArea
									variant="commentEdit"
									bind:value={editingCommentBody}
									onkeydown={ctrlEnterSubmit(() => {
										// Ctrl+Enter — «Сохранить» с клавиатуры (владелец,
										// 03.12): правка комментария тоже отправка.
										if (!savingCommentEdit) void saveCommentEdit(comment.id);
									})}
								/>
								<CommentMediaEdit
									items={editingItems}
									onremove={removeEditingItem}
									onaddphoto={editingItems.length < MAX_COMMENT_MEDIA
										? () => editPhotoPicker?.open()
										: undefined}
									onaddfile={editingItems.length < MAX_COMMENT_MEDIA
										? () => editPicker?.open()
										: undefined}
								/>
								{#if preparing}<Hint class="m-0">{preparing}</Hint>{/if}
								<div class="rowin">
									<Button
										class="grow-flat"
										variant="colored"
										keepFocus
										loading={savingCommentEdit}
										loadingLabel="Сохраняем…"
										onclick={() => saveCommentEdit(comment.id)}
									>
										Сохранить
									</Button>
									<Button class="grow-flat" variant="ghost" keepFocus onclick={cancelEditComment}>
										Отмена
									</Button>
								</div>
							{:else}
								{#if comment.body}
									<MentionText body={comment.body} />
								{/if}
								<CommentMedia
									items={commentMediaItems(comment.media, mediaUrls)}
									origin={circle.origin}
									audio={{
										circleId: circle.circleId,
										circleName: circle.name,
										color: circle.colorHex,
										postId: currentPost.id
									}}
									onphoto={(i) => openCommentPhoto(comment.id, i)}
									onfile={downloadFile}
								/>
							{/if}
						{/snippet}
					</CommentRow>
				{/each}
				{#each queuedComments as item (item.id)}
					<!-- Реплику в очереди можно поправить и убрать, как отправленную (C53);
				     уходящую сейчас — нет. -->
					<!-- Правка не приглушается: в поле пишут. -->
					<CommentRow
						queued={editingQueueId !== item.id}
						initial={circle.identityInitial}
						name={circle.identityName}
						color={circle.colorHex}
						src={circle.avatarUrl}
						onedit={item.state !== 'uploading' && editingQueueId !== item.id
							? () => void startEditQueued(item.id)
							: undefined}
						ondelete={item.state !== 'uploading' && editingQueueId !== item.id
							? () => void removeQueued(item.id)
							: undefined}
					>
						{#snippet time()}
							<span class="flex-mid gap-5">
								<Icon name="clock" size="xs" />{queuedTimeLabel(
									item.state,
									sendProgress[item.id],
									item.error
								)}
							</span>
						{/snippet}
						{#snippet children()}
							{#if editingQueueId === item.id}
								<TextArea
									variant="commentEdit"
									bind:value={editingCommentBody}
									onkeydown={ctrlEnterSubmit(() => {
										// Ctrl+Enter — «Сохранить» и у реплики в очереди
										// (владелец, 03.12): правка комментария — тоже
										// отправка, привычка одна на все поля.
										void saveQueuedEdit();
									})}
								/>
								<CommentMediaEdit
									items={editingItems}
									onremove={removeEditingItem}
									onaddphoto={editingItems.length < MAX_COMMENT_MEDIA
										? () => editPhotoPicker?.open()
										: undefined}
									onaddfile={editingItems.length < MAX_COMMENT_MEDIA
										? () => editPicker?.open()
										: undefined}
								/>
								{#if preparing}<Hint class="m-0">{preparing}</Hint>{/if}
								<div class="rowin">
									<Button
										class="grow-flat"
										variant="colored"
										keepFocus
										onclick={() => void saveQueuedEdit()}
									>
										Сохранить
									</Button>
									<Button class="grow-flat" variant="ghost" keepFocus onclick={cancelEditComment}>
										Отмена
									</Button>
								</div>
							{:else}
								{#if item.body}
									<MentionText body={item.body} />
								{/if}
								<CommentMedia items={queuedMediaItems(item)} inert />
								{#if item.state === 'failed' && item.error}
									<Hint class="mt-8">{item.error}</Hint>
								{/if}
							{/if}
						{/snippet}
					</CommentRow>
				{/each}
			</Thread>

			{#if error}
				<Hint class="m-0-16-16">{error}</Hint>
			{/if}
		{/if}
	</div>

	{#if reactionsOpen && post}
		<ReactionsSheet
			reactions={post.reactions ?? []}
			color={circle.colorHex}
			ondismiss={closeReactions}
		/>
	{/if}
</CircleLayout>

{#if lbComment && lbPhotos.length}
	{@const blobId = lbPhotos[lbIndex]}
	<Lightbox
		fixed
		counter="{lbIndex + 1} из {lbPhotos.length}"
		dotCount={lbPhotos.length}
		dotIndex={lbIndex}
		onDotSelect={showCommentPhoto}
		onclose={closeCommentPhoto}
		ondownload={() => void downloadBlob(circle.origin, blobId, 'photo.jpg')}
		onprev={lbIndex > 0 ? () => showCommentPhoto(lbIndex - 1) : undefined}
		onnext={lbIndex < lbPhotos.length - 1 ? () => showCommentPhoto(lbIndex + 1) : undefined}
	>
		{#snippet media()}
			{#if mediaUrls[blobId]}
				<img draggable="false" src={mediaUrls[blobId]} alt="" />
			{/if}
		{/snippet}
	</Lightbox>
{/if}

{#if deleteCommentOpen}
	<ConfirmDialog
		title="Удалить комментарий?"
		confirmLabel="Удалить"
		cancelLabel="Оставить"
		onconfirm={() => void confirmRemoveComment()}
		oncancel={() => (deleteCommentOpen = false)}
	/>
{/if}

{#if deleteQueuedOpen}
	<ConfirmDialog
		title="Удалить реплику из очереди?"
		confirmLabel="Удалить"
		cancelLabel="Оставить"
		onconfirm={() => void confirmRemoveQueued()}
		oncancel={() => (deleteQueuedOpen = false)}
	/>
{/if}
