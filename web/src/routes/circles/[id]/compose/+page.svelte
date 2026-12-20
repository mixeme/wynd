<script lang="ts">
	import { spaceNotice } from '$lib/circles/space';
	import SpaceNote from '$ui/chrome/SpaceNote.svelte';
	import { navigateBack } from '$lib/navigation/up';
	import { ctrlEnterSubmit } from '$lib/a11y/enter';
	import FilePicker from '$ui/forms/FilePicker.svelte';
	import DateRow from '$ui/forms/DateRow.svelte';
	import ComposeToolbar from '$ui/chrome/ComposeToolbar.svelte';
	import { goto, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { getContext, onMount, tick } from 'svelte';
	import ThumbStrip from '$ui/data/ThumbStrip.svelte';
	import AddPhotoButton from '$ui/forms/AddPhotoButton.svelte';
	import AvatarCrop from '$ui/overlays/AvatarCrop.svelte';
	import type { CoverRect } from '$lib/media/crop';
	import DangerZone from '$ui/forms/DangerZone.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import Meter from '$ui/forms/Meter.svelte';
	import IconButton from '$ui/forms/IconButton.svelte';
	import TextArea from '$ui/forms/TextArea.svelte';
	import TextButton from '$ui/forms/TextButton.svelte';
	import MediaTile from '$ui/data/MediaTile.svelte';
	import MemberRow from '$ui/data/MemberRow.svelte';
	import MentionPicker from '$ui/forms/MentionPicker.svelte';
	import SettingsRow from '$ui/data/SettingsRow.svelte';
	import FormLayout from '$lib/layouts/FormLayout.svelte';
	import ConfirmDialog from '$ui/overlays/ConfirmDialog.svelte';
	import { memberAvatarColor } from '$lib/auth/invites';
	import { formatBytes } from '$lib/format/bytes';
	import { authErrorHint } from '$lib/auth/auth';
	import { circleInitial } from '$lib/circles/meta';
	import { fetchMembers, type MemberInfo } from '$lib/circles/settings';
	import { formatEditableUntil, formatEntryDate, isEditableActive } from '$lib/format/time';
	import { CIRCLE_CTX, type CircleContext } from '$lib/journal/context';
	import { loadFeed, loadFeedCached } from '$lib/journal/feed';
	import {
		filterMembersByMention,
		insertMention,
		MAX_TEXT_BYTES,
		mentionQueryAt,
		textByteLength
	} from '$lib/journal/mentions';
	import { audioRowLabel, findPost, tileBlobId } from '$lib/journal/present';
	import {
		createPost,
		deletePost,
		editPost as savePost,
		fetchCompression,
		uploadBlob
	} from '$lib/journal/posts';
	import type { FeedPost, MediaSummary } from '$lib/journal/types';
	import {
		compressImage,
		compressAudio,
		compressVideo,
		fileToQueueBuffer,
		guessedVideoMime,
		isImageFile,
		isLargeVideo,
		isVideoFile
	} from '$lib/media/compress';
	import { audioMime, isAudioFile, readAudioTags } from '$lib/media/audioTags';
	import { videoDurationMs, videoPosterJpeg } from '$lib/media/videoPoster';
	import { readExif } from '$lib/media/exif';
	import { readVideoDate } from '$lib/media/mp4date';
	import { stripGeoQueueFile } from '$lib/media/stripGeo';
	import { getMediaUrl } from '$lib/media/objectUrl';
	import { enqueuePost, loadQueuedPost, removeQueueItem, updateQueuedPost } from '$lib/queue/queue';
	import { isTransportError } from '$lib/queue/transport';
	import type { PostQueuePayload, QueueFile, QueueMediaMeta } from '$lib/idb/db';
	import { nativeCompressAvailable } from '$lib/android/native-queue';
	import { takeComposePhotos } from '$lib/journal/compose-handoff';
	import {
		appendSharedText,
		finishIncomingShare,
		loadIncomingShare,
		shareToken
	} from '$lib/android/shares';
	import { holdWakeLock } from '$lib/media/wake-lock';
	import { hasPlace, withPlace } from '$lib/journal/place-pref';

	const circle = getContext<CircleContext>(CIRCLE_CTX);

	const editPostId = $derived(page.url.searchParams.get('post'));
	const editQueueId = $derived(Number(page.url.searchParams.get('queue') || 0) || 0);
	const isEdit = $derived(Boolean(editPostId));
	const isQueue = $derived(Boolean(editQueueId));

	let body = $state('');
	let entryDate = $state('');
	// Откуда день записи: из снимка (EXIF) или из ролика (заголовок MP4, A14).
	let entryDateFrom = $state<'' | 'photo' | 'video'>('');
	let loading = $state(false);
	let error = $state('');
	let editingPost = $state<FeedPost | undefined>();
	let deleteOpen = $state(false);
	let picked = $state<
		Array<{
			preview?: string;
			/** Ролик без кадра: плитка рисует его сам (C107). */
			videoPreview?: string;
			file?: QueueFile;
			blobId?: string;
			fileName?: string;
			meta: QueueMediaMeta;
		}>
	>([]);

	let bodyInput: HTMLTextAreaElement | undefined = $state();
	let photoPicker: FilePicker | undefined = $state();
	let attachPicker: FilePicker | undefined = $state();
	let audioPicker: FilePicker | undefined = $state();
	let members = $state<MemberInfo[]>([]);
	let mentionStart = $state<number | null>(null);
	let mentionQuery = $state('');
	let compressing = $state(false);
	// Что сейчас жмётся — для подписи хода: видео или звук (A6).
	let compressKind = $state<'video' | 'audio'>('video');
	// Ролики и звук, которые ещё сжимаются (4.2а): плитка видна сразу —
	// кадр ролика или имя файла, приглушённая; progress — сколько сжато,
	// null — ждёт очереди. Готовый файл уходит отсюда в picked.
	let pending = $state<
		Array<{
			index: number;
			kind: 'video' | 'audio';
			name: string;
			preview?: string;
			progress: number | null;
		}>
	>([]);
	let compressIndex = $state(0);
	let compressTotal = $state(0);
	let keepOpenHint = $state(false);
	let uploadIndex = $state(0);
	let uploadTotal = $state(0);
	let uploadPct = $state(0);
	// Место со снимков для этой записи; начальное — из настройки круга (B3).
	let placeOverride = $state<boolean>();
	const usePlace = $derived(placeOverride ?? circle.sharePlace);
	const pickedHasPlace = $derived(picked.some((p) => hasPlace(p.meta)));
	let filePickLock = false;

	// Себя не упоминают: в списке — остальные участники круга.
	const activeMembers = $derived(
		members.filter((m) => m.status === 'active' && m.identity_id !== circle.identityId)
	);
	const mentionCandidates = $derived(
		mentionStart == null ? [] : filterMembersByMention(activeMembers, mentionQuery)
	);
	const showMentionPicker = $derived(mentionStart != null && mentionCandidates.length > 0);

	// Места нет (C42): новую запись сюда не пускаем, правку не сохранить —
	// удалить свою запись можно.
	const notice = $derived(spaceNotice(circle));
	// Правка в круге без места (4.25): править нельзя, удалить можно — экран
	// остаётся ради «Удалить запись», добавлять и менять на нём нечего.
	const frozen = $derived(isEdit && Boolean(notice));
	const canPublish = $derived(
		!compressing && !circle.spaceFull && (Boolean(body.trim()) || picked.length > 0)
	);
	const uploadHint = $derived(
		uploadTotal > 1
			? `Загрузка ${uploadIndex} из ${uploadTotal}… ${uploadPct}%`
			: `Загрузка… ${uploadPct}%`
	);
	const compressHint = $derived.by(() => {
		if (!compressing) return '';
		// Процент — на плитке (4.2а, владелец: «Тогда у нас процент дублируется»).
		const of = compressTotal > 1 ? ` (${compressIndex} из ${compressTotal})` : '';
		const what = compressKind === 'audio' ? 'звук' : 'видео';
		return `Сжимаем ${what}${of}…`;
	});
	const editWindowTitle = $derived(
		editingPost?.editable_until?.startsWith('9999-')
			? 'Правится без ограничения'
			: editingPost?.editable_until
				? `Правится до ${formatEditableUntil(editingPost.editable_until)}`
				: ''
	);
	const entryDateSubtitle = $derived(
		entryDate
			? entryDateFrom
				? `${formatEntryDate(entryDate)} · взято из ${entryDateFrom === 'video' ? 'видео' : 'снимка'}`
				: formatEntryDate(entryDate)
			: ''
	);
	const barTitle = $derived(isEdit ? 'Правка' : circle.name);

	function today(): string {
		const d = new Date();
		return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
	}

	function composeDraftKey(): string {
		return `wynd.compose.${circle.circleId}`;
	}

	// Черновик новой записи живёт в sessionStorage, пока её не опубликовали:
	// телефон выгружает вкладку, пока открыта камера, и набранное в compose
	// пропадало — сохранялся только текст из полосы ленты (план 42, SCR-3).
	// Правка опубликованной или отложенной записи черновик не трогает.
	let draftReady = $state(false);

	function readDraft(): string {
		try {
			return sessionStorage.getItem(composeDraftKey()) ?? '';
		} catch {
			return '';
		}
	}

	function clearDraft() {
		try {
			sessionStorage.removeItem(composeDraftKey());
		} catch {
			/* хранилище недоступно — черновика и не было */
		}
	}

	$effect(() => {
		if (!draftReady) return;
		const text = body;
		try {
			if (text.trim()) sessionStorage.setItem(composeDraftKey(), text);
			else sessionStorage.removeItem(composeDraftKey());
		} catch {
			/* приватный режим без хранилища — черновик просто не сохраняется */
		}
	});

	function resizeBody() {
		if (!bodyInput) return;
		bodyInput.style.height = 'auto';
		bodyInput.style.height = `${bodyInput.scrollHeight}px`;
	}

	function syncMentionPicker() {
		if (!bodyInput) {
			mentionStart = null;
			mentionQuery = '';
			return;
		}
		const state = mentionQueryAt(body, bodyInput.selectionStart ?? body.length);
		if (!state) {
			mentionStart = null;
			mentionQuery = '';
			return;
		}
		mentionStart = state.start;
		mentionQuery = state.query;
	}

	function onBodyInput() {
		resizeBody();
		syncMentionPicker();
	}

	function pickMember(member: MemberInfo) {
		if (mentionStart == null || !bodyInput) return;
		const cursor = bodyInput.selectionStart ?? body.length;
		body = insertMention(body, mentionStart, cursor, member.name);
		const nextPos = mentionStart + member.name.length + 1;
		mentionStart = null;
		mentionQuery = '';
		queueMicrotask(() => {
			bodyInput?.focus();
			bodyInput?.setSelectionRange(nextPos, nextPos);
			resizeBody();
		});
	}

	onMount(async () => {
		if (!circle.canWrite || (circle.spaceFull && !editPostId)) {
			goto(`/circles/${circle.circleId}`, { replaceState: true });
			return;
		}
		entryDate = today();
		if (editPostId) {
			const cached = await loadFeedCached(circle.origin, circle.circleId);
			let post = cached ? findPost(cached.posts, editPostId) : undefined;
			// Записи нет в сохранённой ленте (открыли по ссылке или из уведомления) —
			// спросить сервер, иначе правка открывалась пустой, с сегодняшней датой.
			if (!post) {
				post = await loadFeed(circle.origin, circle.circleId)
					.then((snap) => findPost(snap.posts, editPostId))
					.catch(() => undefined);
			}
			if (post) {
				editingPost = post;
				body = post.body;
				entryDate = post.entry_date;
				const items = [];
				for (const m of post.media ?? []) {
					let preview: string | undefined;
					if (m.kind === 'attachment' && m.audio_cover_blob_id) {
						try {
							preview = await getMediaUrl(circle.origin, m.audio_cover_blob_id);
						} catch {
							preview = undefined;
						}
					} else if (m.kind !== 'attachment') {
						// Ролик без кадра — плитка со значком, а не сорванная правка.
						preview = await getMediaUrl(circle.origin, tileBlobId(m)).catch(() => undefined);
					}
					items.push({
						preview,
						blobId: m.blob_id,
						fileName: m.filename,
						meta: {
							kind: m.kind,
							is_cover: m.is_cover,
							crop: m.crop,
							captured_at: m.captured_at,
							geo_lat: m.geo_lat,
							geo_lng: m.geo_lng,
							audio_artist: m.audio_artist,
							audio_title: m.audio_title,
							audio_cover_blob_id: m.audio_cover_blob_id,
							video_poster_blob_id: m.video_poster_blob_id,
							video_duration_ms: m.video_duration_ms,
							voice: m.voice,
							audio_duration_ms: m.audio_duration_ms,
							audio_peaks: m.audio_peaks
						}
					});
				}
				picked = items;
				// Место уже ушло с этой записью — правка его не снимает молча.
				if (items.some((it) => hasPlace(it.meta))) placeOverride = true;
			}
		} else if (editQueueId) {
			const item = await loadQueuedPost(editQueueId);
			if (item) {
				const payload = item.payload as PostQueuePayload;
				body = payload.body;
				entryDate = payload.entry_date;
				picked = item.files.map((file, i) => {
					const meta = payload.media_meta?.[i] ?? { kind: 'photo' };
					const still = meta.kind === 'video' ? meta.video_poster : meta.audio_cover;
					const preview =
						meta.kind === 'photo'
							? URL.createObjectURL(new Blob([file.data], { type: file.type }))
							: still
								? URL.createObjectURL(new Blob([still.data], { type: 'image/jpeg' }))
								: undefined;
					return { preview, file, meta };
				});
			}
		} else {
			const draft = readDraft();
			if (draft) body = draft;
			draftReady = true;
			// Фото, выбранные кнопкой в строке ввода на 3.1: пикер открылся там,
			// по нажатию, — здесь они только прикрепляются.
			const handed = takeComposePhotos(circle.circleId);
			const incoming = page.url.searchParams.get('incomingShare');
			if (shareToken(incoming)) {
				try {
					const shared = await loadIncomingShare(incoming);
					body = appendSharedText(body, shared.text);
					// Сначала материал стал File редактора; только затем убрать native-копии.
					await finishIncomingShare(incoming);
					const clean = new URL(page.url.href);
					clean.searchParams.delete('incomingShare');
					replaceState(clean, page.state);
					if (shared.files.length) await addFiles(shared.files);
				} catch {
					error = 'Не удалось добавить полученное. Материал можно снова открыть через выбор круга';
				}
			} else if (handed.length) void addFiles(handed);
		}
		// Курсор — сразу, до сетевых запросов: клавиатура, которую держали
		// при переходе с полосы ленты, не успевает спрятаться.
		await tick();
		focusBodyEnd();
		try {
			members = await fetchMembers(circle.origin, circle.circleId);
		} catch {
			members = [];
		}
		if (document.activeElement !== bodyInput) focusBodyEnd();
		resizeBody();
	});

	function focusBodyEnd() {
		if (!bodyInput) return;
		bodyInput.focus({ preventScroll: true });
		const end = bodyInput.value.length;
		bodyInput.setSelectionRange(end, end);
	}

	function feedHref(dayPrompt?: string) {
		const base = `/circles/${circle.circleId}`;
		return dayPrompt ? `${base}?dayPrompt=${dayPrompt}` : base;
	}

	function goBack() {
		void navigateBack();
	}

	async function deleteDraft() {
		if (!editQueueId) return;
		await removeQueueItem(editQueueId);
		goto(feedHref());
	}

	async function deleteEditedPost() {
		if (!editPostId) return;
		loading = true;
		error = '';
		try {
			await deletePost(circle.origin, circle.circleId, editPostId);
			// Обновить снимок ленты на устройстве, иначе после возврата на ленту
			// покажется старая карточка: в SPA goto не перезагружает onMount.
			await loadFeed(circle.origin, circle.circleId);
			goto(feedHref());
		} catch (err) {
			error = authErrorHint(err);
		} finally {
			loading = false;
		}
	}

	function isVisual(meta: QueueMediaMeta): boolean {
		return meta.kind === 'photo' || meta.kind === 'video';
	}

	// В очередь — обычные копии, не обёртки $state: хранилище устройства
	// обёртку не принимает (DataCloneError), и без сети «Опубликовать» с
	// роликом не делало ничего — кадр обложки лежит в описании объектом
	// (C58, iPhone 2026-10-23).
	function postQueuePayload(trimmed: string): PostQueuePayload {
		return {
			body: trimmed,
			entry_date: entryDate,
			media_meta: $state.snapshot(picked).map((p) => withPlace({ ...p.meta }, usePlace))
		};
	}

	function queueFiles(): QueueFile[] {
		return $state.snapshot(picked).flatMap((p) => (p.file ? [p.file] : []));
	}

	// Сменили обложку — кадр начинается с центра снова (4.3).
	function setCover(index: number) {
		picked = picked.map((item, i) => ({
			...item,
			meta: {
				...item.meta,
				is_cover: i === index && isVisual(item.meta),
				crop: undefined
			}
		}));
	}

	// Нажатие на обложку-снимок открывает кадр для ленты (4.2 → 4.3), на
	// другую плитку — делает обложкой её. Кадр ролика не выбирают: в ленте
	// он живой, и квадрат по центру его не портит.
	let cropIndex = $state<number | null>(null);
	const cropItem = $derived(cropIndex === null ? undefined : picked[cropIndex]);

	function tapTile(index: number) {
		const item = picked[index];
		if (!isVisual(item.meta)) return;
		if (item.meta.is_cover && item.meta.kind === 'photo' && item.preview) {
			cropIndex = index;
			return;
		}
		setCover(index);
	}

	function applyCrop(rect: CoverRect) {
		const index = cropIndex;
		cropIndex = null;
		if (index === null) return;
		picked = picked.map((item, i) =>
			i === index ? { ...item, meta: { ...item.meta, crop: rect } } : item
		);
	}

	function removePicked(index: number) {
		const next = picked.filter((_, i) => i !== index);
		if (next.length && !next.some((p) => p.meta.is_cover && isVisual(p.meta))) {
			const firstVisual = next.findIndex((p) => isVisual(p.meta));
			if (firstVisual >= 0) {
				next[firstVisual] = {
					...next[firstVisual],
					meta: { ...next[firstVisual].meta, is_cover: true }
				};
			}
		}
		picked = next;
	}

	async function uploadTracked(
		file: Parameters<typeof uploadBlob>[1],
		index: number,
		total: number
	) {
		uploadIndex = index;
		uploadTotal = total;
		return uploadBlob(circle.origin, file, (received, size) => {
			const frac = size > 0 ? received / size : 1;
			uploadPct = Math.round(((index - 1 + frac) / total) * 100);
		});
	}

	async function buildEditMedia(): Promise<MediaSummary[]> {
		const pending = picked.reduce((n, item) => {
			let extra = 0;
			if (!item.blobId && item.file) extra += 1;
			if (!item.meta.audio_cover_blob_id && item.meta.audio_cover) extra += 1;
			if (!item.meta.video_poster_blob_id && item.meta.video_poster) extra += 1;
			return n + extra;
		}, 0);
		const out: MediaSummary[] = [];
		let uploaded = 0;
		for (const item of picked) {
			let blobId = item.blobId;
			if (!blobId && item.file) {
				uploaded += 1;
				blobId = await uploadTracked(item.file, uploaded, pending);
			}
			if (!blobId) continue;
			let coverId = item.meta.audio_cover_blob_id;
			if (!coverId && item.meta.audio_cover) {
				uploaded += 1;
				coverId = await uploadTracked(
					{
						name: 'cover.jpg',
						type: 'image/jpeg',
						size: item.meta.audio_cover.data.byteLength,
						data: item.meta.audio_cover.data
					},
					uploaded,
					pending
				);
			}
			let posterId = item.meta.video_poster_blob_id;
			if (!posterId && item.meta.video_poster) {
				uploaded += 1;
				posterId = await uploadTracked(
					{
						name: 'poster.jpg',
						type: 'image/jpeg',
						size: item.meta.video_poster.data.byteLength,
						data: item.meta.video_poster.data
					},
					uploaded,
					pending
				);
			}
			out.push({
				blob_id: blobId,
				kind: item.meta.kind as MediaSummary['kind'],
				captured_at: item.meta.captured_at,
				geo_lat: usePlace ? item.meta.geo_lat : undefined,
				geo_lng: usePlace ? item.meta.geo_lng : undefined,
				is_cover: item.meta.is_cover ?? false,
				crop: item.meta.is_cover ? item.meta.crop : undefined,
				audio_artist: item.meta.audio_artist,
				audio_title: item.meta.audio_title,
				audio_cover_blob_id: coverId,
				video_poster_blob_id: posterId,
				video_duration_ms: item.meta.kind === 'video' ? item.meta.video_duration_ms : undefined,
				voice: item.meta.voice,
				audio_duration_ms: item.meta.audio_duration_ms,
				audio_peaks: item.meta.audio_peaks
			});
		}
		return out;
	}

	// original — выбрано кнопкой «Файл» (C21, C24): фото, видео и звук уходят как
	// есть — полное разрешение и EXIF целиком. Фото и видео при этом — снимки
	// записи, как сжатые: плитка, альбом, лайтбокс, «Сетка», «Карта». HEIC
	// браузеры не показывают — он остаётся вложением для скачивания.
	function setPending(index: number, progress: number) {
		const entry = pending.find((p) => p.index === index);
		if (entry) entry.progress = progress;
	}

	function dropPending(gone: (p: (typeof pending)[number]) => boolean) {
		for (const p of pending) if (gone(p) && p.preview) URL.revokeObjectURL(p.preview);
		pending = pending.filter((p) => !gone(p));
	}

	async function addFiles(list: File[], original = false) {
		if (filePickLock || !list.length) return;
		filePickLock = true;
		// Сжатие видео — минуты; погасший экран сворачивает вкладку (A5).
		const releaseWake = holdWakeLock();
		try {
			const compression = await fetchCompression(circle.origin).catch(() => undefined);
			const next = [...picked];
			const videoFlags = list.map((file) => isVideoFile(file));
			// 5.3: офлайн-видео в приложении не жмём в foreground — native
			// сожмёт оригинал после закрытия окна. В браузере моста нет.
			const nativeVideo =
				!original &&
				!navigator.onLine &&
				videoFlags.some(Boolean) &&
				!!compression?.video_max_height &&
				(await nativeCompressAvailable());
			const heavyCount = original
				? 0
				: videoFlags.filter((video) => video && !nativeVideo).length +
					list.filter((file) => isAudioFile(file)).length;
			compressTotal = heavyCount;
			compressIndex = 0;
			keepOpenHint =
				!original &&
				!nativeVideo &&
				videoFlags.some((video, i) => video && isLargeVideo(list[i].size));
			compressing = heavyCount > 0;
			pending = original
				? []
				: list.flatMap((file, index) =>
						(videoFlags[index] && !nativeVideo) || isAudioFile(file)
							? [
									{
										index,
										kind: videoFlags[index] ? ('video' as const) : ('audio' as const),
										name: file.name,
										progress: null
									}
								]
							: []
					);
			// Кадр ролика — с исходного файла, пока сжатый ещё не готов.
			for (const entry of pending) {
				if (entry.kind !== 'video') continue;
				void videoPosterJpeg(list[entry.index]).then((jpeg) => {
					const live = pending.find((p) => p.index === entry.index);
					if (jpeg && live && !live.preview) {
						live.preview = URL.createObjectURL(new Blob([jpeg], { type: 'image/jpeg' }));
					}
				});
			}

			// Потолок вложения сервера: больший файл вернулся бы 413 уже после
			// полной отправки — отсекаем здесь, после сжатия (план 42, MED-5).
			const maxBytes = compression?.attachment_max_bytes ?? 0;
			const tooLarge: string[] = [];
			const notCompressed: string[] = [];
			// Звук или видео ушли исходником, хоть и влезли в потолок, — сказать, а не молчать.
			const sentRaw: string[] = [];
			const sentRawVideo: string[] = [];
			for (let index = 0; index < list.length; index += 1) {
				// Файлы до этого уже готовы (или не взяты): их сжимающиеся плитки
				// убираем в том же такте, в каком легла настоящая.
				dropPending((p) => p.index < index);
				const file = list[index];
				const video = videoFlags[index];
				// Дата дня: у снимка — из EXIF, у ролика — из заголовка MP4 (A14).
				const exif = video ? await readVideoDate(file) : await readExif(file);
				// День ставится сразу, а не после сжатия ролика — оно идёт минуты.
				// Файл не взяли (больше потолка) — день возвращается прежний.
				const dateBefore = { date: entryDate, from: entryDateFrom };
				if (exif.entry_date && entryDate === today()) {
					entryDate = exif.entry_date;
					entryDateFrom = video ? 'video' : 'photo';
				}
				const skipFile = () => {
					entryDate = dateBefore.date;
					entryDateFrom = dateBefore.from;
				};
				let queueFile: QueueFile;
				let nativeCompress: QueueMediaMeta['native_compress'] | undefined;
				if (original) {
					const raw = await fileToQueueBuffer(file);
					queueFile = video && !raw.type ? { ...raw, type: guessedVideoMime(file) } : raw;
				} else if (isImageFile(file)) {
					queueFile = await compressImage(file, compression);
				} else if (video && nativeVideo) {
					// Оригинал уйдёт в native; там его сожмёт Media3 Transformer.
					const raw = await fileToQueueBuffer(file);
					queueFile = raw.type ? raw : { ...raw, type: guessedVideoMime(file) };
					nativeCompress = compression
						? {
								max_height: compression.video_max_height,
								video_bitrate_kbps: compression.video_bitrate_kbps
							}
						: undefined;
				} else if (video) {
					compressIndex += 1;
					compressKind = 'video';
					setPending(index, 0);
					const { fallbackReason, ...compressed } = await compressVideo(
						file,
						compression,
						(progress) => {
							setPending(index, progress);
						}
					);
					queueFile = compressed.type
						? compressed
						: { ...compressed, type: guessedVideoMime(file) };
					if (fallbackReason && maxBytes > 0 && compressed.size > maxBytes) {
						notCompressed.push(`${file.name} (${fallbackReason})`);
						skipFile();
						continue;
					}
					if (fallbackReason) sentRawVideo.push(`${file.name} (${fallbackReason})`);
				} else if (isAudioFile(file)) {
					// WAV и FLAC с телефона — десятки мегабайт: жмём, как видео (A6).
					compressIndex += 1;
					compressKind = 'audio';
					setPending(index, 0);
					const { fallbackReason, ...audio } = await compressAudio(
						file,
						compression,
						(progress) => {
							setPending(index, progress);
						}
					);
					queueFile = { ...audio, type: audioMime(audio.name, audio.type) };
					if (fallbackReason && maxBytes > 0 && audio.size > maxBytes) {
						notCompressed.push(`${file.name} (${fallbackReason})`);
						skipFile();
						continue;
					}
					if (fallbackReason) sentRaw.push(`${file.name} (${fallbackReason})`);
				} else {
					queueFile = await fileToQueueBuffer(file);
				}
				// C22: место не идёт в круг — и в байтах оригинала его не должно
				// быть; GPS в EXIF стирается до отправки (сжатые снимки и ролики
				// координат не несут, для них это пустой проход).
				if (!usePlace) queueFile = stripGeoQueueFile(queueFile);
				// Native-сжатие может уменьшить оригинал ниже потолка; проверку
				// размера для него делает уже native после перекодирования.
				if (!nativeCompress && maxBytes > 0 && queueFile.size > maxBytes) {
					tooLarge.push(file.name);
					skipFile();
					continue;
				}

				const heic = /hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
				const kind = video
					? 'video'
					: isImageFile(file) && !(original && heic)
						? 'photo'
						: 'attachment';

				const tags = isAudioFile(file) ? await readAudioTags(file) : undefined;
				const videoBlob =
					kind === 'video'
						? new Blob([queueFile.data], { type: queueFile.type || 'video/mp4' })
						: undefined;
				const poster = videoBlob ? await videoPosterJpeg(videoBlob) : undefined;
				// Длительность для угла плитки (4.16а); не узнали — только значок.
				const durationMs = videoBlob ? await videoDurationMs(videoBlob) : undefined;
				const meta: QueueMediaMeta = {
					kind,
					captured_at: exif.captured_at,
					// Место — только у снимков записи: вложение на карту не встаёт.
					geo_lat: kind === 'attachment' ? undefined : exif.geo_lat,
					geo_lng: kind === 'attachment' ? undefined : exif.geo_lng,
					is_cover:
						(kind === 'photo' || kind === 'video') &&
						!next.some(
							(n) => n.meta.is_cover && (n.meta.kind === 'photo' || n.meta.kind === 'video')
						),
					audio_artist: tags?.artist || undefined,
					audio_title: tags?.title || undefined,
					audio_cover: tags?.cover ? { type: 'image/jpeg', data: tags.cover } : undefined,
					video_poster: poster ? { type: 'image/jpeg', data: poster } : undefined,
					video_duration_ms: durationMs,
					native_compress: nativeCompress
				};

				// У ролика превью — его кадр: видеоэлемент в ряду снимков не нужен.
				const still = kind === 'video' ? poster : tags?.cover;
				const preview =
					kind === 'photo'
						? URL.createObjectURL(new Blob([queueFile.data], { type: queueFile.type }))
						: still
							? URL.createObjectURL(new Blob([still], { type: 'image/jpeg' }))
							: undefined;
				// Кадра нет (Firefox Android не отдаёт кадр файла в canvas) —
				// плитка показывает сам ролик на паузе (C107).
				const videoPreview =
					kind === 'video' && !still
						? URL.createObjectURL(
								new Blob([queueFile.data], { type: queueFile.type || 'video/webm' })
							)
						: undefined;

				next.push({ preview, videoPreview, file: queueFile, meta });
				picked = [...next];
			}
			const problems: string[] = [];
			if (notCompressed.length) {
				problems.push(
					`Не сжалось, а без сжатия больше ${formatBytes(maxBytes)}: ${notCompressed.join(', ')}`
				);
			}
			if (sentRawVideo.length) {
				problems.push(`Видео без сжатия: ${sentRawVideo.join(', ')}`);
			}
			if (sentRaw.length) {
				problems.push(`Звук без сжатия: ${sentRaw.join(', ')}`);
			}
			if (tooLarge.length) {
				problems.push(`Больше ${formatBytes(maxBytes)} — сервер не примет: ${tooLarge.join(', ')}`);
			}
			if (problems.length) error = problems.join('. ');
		} finally {
			compressing = false;
			dropPending(() => true);
			keepOpenHint = false;
			filePickLock = false;
			releaseWake();
		}
	}

	async function publish() {
		error = '';
		const trimmed = body.trim();
		if (!trimmed && !picked.length) {
			error = 'Добавьте текст или вложение';
			return;
		}
		if (textByteLength(trimmed) > MAX_TEXT_BYTES) {
			error = 'Текст длиннее 32 КБ';
			return;
		}
		loading = true;
		try {
			if (isEdit && editPostId) {
				const media = await buildEditMedia();
				await savePost(circle.origin, circle.circleId, editPostId, trimmed, entryDate, media);
				goto(feedHref());
				return;
			}

			const files = queueFiles();
			const payload = postQueuePayload(trimmed);

			if (editQueueId) {
				await updateQueuedPost(editQueueId, payload, files);
				goto(feedHref());
				return;
			}

			// Офлайн или офлайн-видео, отданное native на сжатие: отправку и
			// перекодирование ведёт очередь, а не этот экран.
			if (!navigator.onLine || picked.some((p) => p.meta.native_compress)) {
				await enqueuePost(circle.origin, circle.circleId, payload, files);
				clearDraft();
				goto(feedHref());
				return;
			}

			const mediaMeta = picked.map((p) => withPlace({ ...p.meta }, usePlace));
			const toUpload = picked.reduce((n, item) => {
				let extra = item.file ? 1 : 0;
				if (item.meta.audio_cover && !item.meta.audio_cover_blob_id) extra += 1;
				if (item.meta.video_poster && !item.meta.video_poster_blob_id) extra += 1;
				return n + extra;
			}, 0);
			const media: MediaSummary[] = [];
			let uploaded = 0;
			for (let i = 0; i < picked.length; i++) {
				const item = picked[i];
				if (!item.file) continue;
				uploaded += 1;
				const meta = mediaMeta[i] ?? item.meta;
				const blobId = await uploadTracked(item.file, uploaded, toUpload);
				let coverId = meta.audio_cover_blob_id;
				if (!coverId && meta.audio_cover) {
					uploaded += 1;
					coverId = await uploadTracked(
						{
							name: 'cover.jpg',
							type: 'image/jpeg',
							size: meta.audio_cover.data.byteLength,
							data: meta.audio_cover.data
						},
						uploaded,
						toUpload
					);
				}
				let posterId = meta.video_poster_blob_id;
				if (!posterId && meta.video_poster) {
					uploaded += 1;
					posterId = await uploadTracked(
						{
							name: 'poster.jpg',
							type: 'image/jpeg',
							size: meta.video_poster.data.byteLength,
							data: meta.video_poster.data
						},
						uploaded,
						toUpload
					);
				}
				media.push({
					blob_id: blobId,
					kind: meta.kind as MediaSummary['kind'],
					captured_at: meta.captured_at,
					geo_lat: meta.geo_lat,
					geo_lng: meta.geo_lng,
					is_cover: meta.is_cover ?? false,
					crop: meta.is_cover ? meta.crop : undefined,
					audio_artist: meta.audio_artist,
					audio_title: meta.audio_title,
					audio_cover_blob_id: coverId,
					video_poster_blob_id: posterId,
					video_duration_ms: meta.kind === 'video' ? meta.video_duration_ms : undefined,
					voice: meta.voice,
					audio_duration_ms: meta.audio_duration_ms,
					audio_peaks: meta.audio_peaks
				});
			}

			await createPost(circle.origin, circle.circleId, {
				body: trimmed,
				entry_date: entryDate,
				captured_at: picked[0]?.meta.captured_at,
				media
			});
			clearDraft();
			goto(feedHref(entryDate));
		} catch (err) {
			if (!isEdit && !editQueueId && isTransportError(err)) {
				try {
					await enqueuePost(
						circle.origin,
						circle.circleId,
						postQueuePayload(trimmed),
						queueFiles()
					);
				} catch (queueErr) {
					// Очередь не приняла — сказать, а не молчать.
					console.warn('wynd: enqueue post failed', queueErr);
					error = 'Не получилось сохранить запись на устройстве — попробуйте ещё раз';
					return;
				}
				clearDraft();
				goto(feedHref());
				return;
			}
			error = authErrorHint(err);
		} finally {
			loading = false;
			uploadTotal = 0;
		}
	}
</script>

<!-- Все формы редактора — одной высоты 48 (правило C98; решение владельца 21.11 —
     правка и черновик из очереди ужаты с 60, как «Новая запись»). -->
<FormLayout
	app
	compose
	compact
	color={circle.color}
	title={barTitle}
	publishLabel={isEdit ? 'Сохранить' : 'Опубликовать'}
	canPublish={canPublish && !loading}
	publishing={loading}
	oncancel={goBack}
	onpublish={() => void publish()}
	footer={frozen ? undefined : composeFooter}
>
	{#if frozen && notice}
		<SpaceNote {notice} />
	{/if}
	{#if uploadTotal > 0}
		<Hint>{uploadHint}</Hint>
		<Meter value={uploadPct} />
	{/if}
	<TextArea
		variant="compose"
		bind:el={bodyInput}
		bind:value={body}
		placeholder="Что случилось?"
		rows={1}
		readonly={frozen}
		oninput={onBodyInput}
		onclick={syncMentionPicker}
		onkeyup={syncMentionPicker}
		onkeydown={ctrlEnterSubmit(() => {
			// Ctrl+Enter — «Опубликовать»/«Сохранить» с клавиатуры (владелец,
			// 03.12). Замороженная правка и отправка в полёте не срабатывают.
			if (!frozen && canPublish && !loading) void publish();
		})}
	/>

	{#if showMentionPicker}
		<!-- Список поверх экрана (владелец, 2026-10-15). -->
		<MentionPicker floating hint="Выберите участника — ему придёт уведомление.">
			{#each mentionCandidates as member, i (member.identity_id)}
				<MemberRow
					initial={circleInitial(member.name)}
					name={member.name}
					color={memberAvatarColor(i)}
					onclick={() => pickMember(member)}
					class={i === 0 ? 'pad-10-14' : undefined}
				/>
			{/each}
		</MentionPicker>
	{/if}

	<ThumbStrip>
		{#each picked as item, i (i)}
			<MediaTile
				variant="compose"
				src={item.preview}
				videoSrc={item.videoPreview}
				kind={item.meta.kind === 'video'
					? 'video'
					: item.meta.kind === 'photo'
						? 'photo'
						: undefined}
				isCover={item.meta.is_cover && isVisual(item.meta)}
				crop={item.meta.is_cover ? item.meta.crop : undefined}
				coverMark={item.meta.is_cover && item.meta.kind === 'photo' && item.preview
					? 'кадр'
					: undefined}
				fileName={item.preview
					? undefined
					: audioRowLabel({
							blob_id: item.blobId ?? '',
							kind: 'attachment',
							is_cover: false,
							filename: item.file?.name ?? item.fileName,
							audio_artist: item.meta.audio_artist,
							audio_title: item.meta.audio_title
						})}
				onclick={() => {
					if (!frozen) tapTile(i);
				}}
				onremove={frozen ? undefined : () => removePicked(i)}
			/>
		{/each}
		{#each pending as entry (entry.index)}
			<MediaTile
				variant="compose"
				src={entry.preview}
				kind={entry.kind === 'video' ? 'video' : undefined}
				fileName={entry.kind === 'audio' ? entry.name : undefined}
				progress={entry.progress}
				onclick={() => {}}
			/>
		{/each}
		{#if !frozen}
			<AddPhotoButton onclick={() => photoPicker?.open()} />
		{/if}
	</ThumbStrip>

	{#if compressing}
		<Hint>{compressHint}</Hint>
		{#if keepOpenHint}
			<Hint>Не сворачивайте приложение, пока видео сжимается.</Hint>
		{/if}
	{/if}

	{#if !frozen && picked.some((p) => isVisual(p.meta))}
		<!-- Слова владельца, 2026-10-15. -->
		<Hint>Выбранное медиа — обложка записи. Повторное нажатие — кадрирование обложки.</Hint>
	{/if}

	{#if !frozen}
		<DateRow
			bind:value={entryDate}
			icon="day"
			title="Отнести к дате"
			subtitle={entryDateSubtitle}
			class="mt-16"
			divided="both"
		/>
		<!-- Слова владельца, 2026-10-15: одна строка и для новой записи, и для правки. -->
		<Hint>Дата учитывается для группировки записей на вкладке «Дни».</Hint>
	{/if}

	{#if isEdit && editingPost?.editable_until}
		<SettingsRow
			icon="clock"
			title={editWindowTitle}
			chevron={false}
			class="mt-16"
			divided="both"
		/>
	{/if}

	{#if error}
		<Hint class="mt-8">{error}</Hint>
	{/if}

	{#if isEdit && editingPost && isEditableActive(editingPost.editable_until)}
		<div class="mt-16">
			<DangerZone items={['Удалить запись']} onitem={() => (deleteOpen = true)} />
		</div>
	{/if}

	{#if isQueue}
		<Hint class="gutter">
			<TextButton onclick={deleteDraft}>Удалить черновик</TextButton>
		</Hint>
	{/if}
</FormLayout>

{#if deleteOpen}
	<ConfirmDialog
		title="Удалить запись?"
		confirmLabel="Удалить"
		cancelLabel="Оставить"
		loading={loading}
		onconfirm={() => {
			deleteOpen = false;
			void deleteEditedPost();
		}}
		oncancel={() => (deleteOpen = false)}
	>
		<Hint>
			Запись исчезнет у всех в круге. Восстановить её нельзя.
		</Hint>
	</ConfirmDialog>
{/if}

{#if cropItem?.preview}
	<AvatarCrop
		src={cropItem.preview}
		color={circle.color}
		shape="square"
		rect={cropItem.meta.crop}
		hint="Так запись увидят в ленте. Сдвиньте снимок или разведите пальцы. В альбоме он останется целиком."
		onrect={applyCrop}
		oncancel={() => (cropIndex = null)}
	/>
{/if}

{#snippet composeFooter()}
	<ComposeToolbar>
		{#snippet tools()}
			<IconButton name="music" label="Звук" onclick={() => audioPicker?.open()} />
			<IconButton name="file" label="Файл" onclick={() => attachPicker?.open()} />
			{#if pickedHasPlace}
				<IconButton
					name="loc"
					label={usePlace ? 'Место со снимков уйдёт с записью' : 'Место со снимков не уйдёт'}
					pressed={usePlace}
					onclick={() => (placeOverride = !usePlace)}
				/>
			{/if}
		{/snippet}
		{#snippet note()}
			до 32 КБ · как {circle.identityName}{#if pickedHasPlace && !usePlace}&nbsp;· без места{/if}
		{/snippet}
	</ComposeToolbar>
	<FilePicker
		bind:this={photoPicker}
		accept="image/*,video/*"
		preservePhotoLocation={circle.sharePlace}
		offerAndroidPickerChoice
		onerror={() => (error = 'Не удалось открыть выбранные фото. Попробуйте ещё раз')}
		multiple
		onfiles={(files) => void addFiles(files)}
	/>
{/snippet}

<FilePicker
	bind:this={attachPicker}
	accept="*/*"
	preservePhotoLocation={circle.sharePlace}
	onerror={() => (error = 'Не удалось открыть выбранные файлы. Попробуйте ещё раз')}
	multiple
	onfiles={(files) => void addFiles(files, true)}
/>
<FilePicker
	bind:this={audioPicker}
	accept="audio/*"
	multiple
	onfiles={(files) => void addFiles(files)}
/>
