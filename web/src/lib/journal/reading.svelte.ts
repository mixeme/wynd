import { resolveMediaUrls } from '$lib/media/batch';
import { hasAvatar, rememberAvatar, ensureAvatar, forgetAvatar } from '$lib/session/avatars.svelte';
import { FeedData, type FeedDataDeps } from './feed-data.svelte';
import { loadFeed, loadFeedCached } from './feed';
import {
	attachmentMedia,
	commentPhotoIds,
	commentPreview,
	coverMedia,
	tileBlobId
} from './present';
import { fetchOlderPage } from './pages';
import type { FeedEvent, FeedPost } from './types';

/**
 * Сколько обложек попадает в словарь одним присваиванием. Раньше лента ждала
 * все ~2000 обложек до единственного flush: на экране долго нет картинок, а
 * на телефоне идёт шторм скачиваний и декодирования разом.
 */
const COVER_FLUSH_CHUNK = 64;

function yieldToUI(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Лента круга на время чтения (C95-1): экран ленты и экран записи делят один
 * контроллер и одни словари медиа. Запись открывается из загруженного без
 * сети, возврат в ленту сразу восстанавливает карточки и обложки, а
 * перечитывание идёт фоном. Запись живёт, пока открыт круг: при уходе со
 * круга или смене круга в макете её снимает dropCircleReading.
 */
export class CircleReading {
	readonly origin: string;
	readonly circleId: string;
	feed: FeedData;
	// Обложки и открытки дня: адрес blob: по id блоба.
	mediaUrls = $state<Record<string, string>>({});
	// Ход скачивания обложек и неудачи — плитка сама говорит, что происходит.
	mediaProgress = $state<Record<string, { received: number; total: number }>>({});
	mediaFailed = $state<Record<string, boolean>>({});

	constructor(origin: string, circleId: string, lastRead: () => number) {
		this.origin = origin;
		this.circleId = circleId;
		this.feed = new FeedData(this.deps(lastRead));
	}

	/** Экран пересоздан: перенацеливаем зависимости на живой экран. */
	rebind(lastRead: () => number): void {
		this.feed.rebind(this.deps(lastRead));
	}

	/** Курсор прочитанного известен позже запроса ленты (C95-2). */
	redrawDivider(): void {
		this.feed.redrawDivider();
	}

	private deps(lastRead: () => number): FeedDataDeps {
		return {
			load: () => loadFeed(this.origin, this.circleId),
			loadCached: () => loadFeedCached(this.origin, this.circleId),
			loadOlder: async (before) => {
				const page = await fetchOlderPage<{ posts: FeedPost[] }>(
					this.origin,
					`/circles/${this.circleId}/feed`,
					before
				);
				return { items: page.posts, next: page.next_before };
			},
			lastRead,
			resolveMedia: (items) => void this.resolveMedia(items),
			// Обложки открыток дней приходят лениво через ensureMedia от карточек
			// у экрана — сотни скрытых карточек не качают все обложки сразу.
			resolveEventMedia: (events) => void this.resolveEventMedia(events)
		};
	}

	// Лента не ждёт картинок: пачки — общий хелпер $lib/media/batch (REF-6).
	// Лица и обложки — общие словари чтения: запись открывается с готовыми
	// адресами, возврат в ленту не перезагружает картинки.
	private inFlightCovers = new Set<string>();

	private async resolveMedia(feedPosts: FeedPost[]): Promise<void> {
		const avatarJobs = new Map<string, string>();
		const coverJobs = new Map<string, string>();
		for (const post of feedPosts) {
			const avatarBlob = post.author_avatar_blob_id;
			if (avatarBlob && !hasAvatar(this.origin, post.identity_id, avatarBlob)) {
				avatarJobs.set(post.identity_id, avatarBlob);
			}
			const cover = coverMedia(post.media);
			if (cover && !this.mediaUrls[tileBlobId(cover)]) {
				coverJobs.set(tileBlobId(cover), tileBlobId(cover));
			}
			for (const att of attachmentMedia(post.media)) {
				if (att.audio_cover_blob_id && !this.mediaUrls[att.audio_cover_blob_id]) {
					coverJobs.set(att.audio_cover_blob_id, att.audio_cover_blob_id);
				}
			}
			// Снимки последней реплики — превью показывает их как в нити (4.22).
			for (const id of commentPhotoIds(commentPreview(post.comments).comment?.media).slice(0, 3)) {
				if (!this.mediaUrls[id]) coverJobs.set(id, id);
			}
		}

		// Аватар лица и обложка записи — разные ключи при одном блобе, поэтому
		// два прохода: сперва лица, потом обложки.
		const identitiesByBlob = new Map<string, string[]>();
		for (const [identityId, blobId] of avatarJobs) {
			// Один блоб может быть аватаром нескольких лиц — тогда адрес
			// достаётся всем им, а не последнему в списке.
			identitiesByBlob.set(blobId, [...(identitiesByBlob.get(blobId) ?? []), identityId]);
		}
		// Словари собираются локально и присваиваются разом по пачке (дефект
		// 25.12 «большой круг тормозит»): спред всей записи на каждый блоб и
		// каждый колбэк хода перерисовывал всех потребителей ленты на каждую
		// картинку, у большого круга это сотни лишних проходов реактивности.
		const urls: Record<string, string> = {};
		const progress: Record<string, { received: number; total: number }> = {};
		const failed: Record<string, boolean> = {};
		let urlsDirty = false;
		let progressDirty = false;
		let failedDirty = false;
		const flush = () => {
			if (urlsDirty) this.mediaUrls = { ...this.mediaUrls, ...urls };
			if (progressDirty) this.mediaProgress = { ...this.mediaProgress, ...progress };
			if (failedDirty) this.mediaFailed = { ...this.mediaFailed, ...failed };
			urlsDirty = progressDirty = failedDirty = false;
		};
		await resolveMediaUrls(this.origin, [...identitiesByBlob.keys()], (blobId, url) => {
			for (const identityId of identitiesByBlob.get(blobId) ?? []) {
				rememberAvatar(this.origin, identityId, blobId, url);
			}
		});
		const coverIds = [...coverJobs.keys()].filter((id) => !this.inFlightCovers.has(id));
		for (let i = 0; i < coverIds.length; i += COVER_FLUSH_CHUNK) {
			const chunk = coverIds.slice(i, i + COVER_FLUSH_CHUNK);
			for (const id of chunk) this.inFlightCovers.add(id);
			try {
				await resolveMediaUrls(
					this.origin,
					chunk,
					(blobId, url) => {
						urls[blobId] = url;
						urlsDirty = true;
					},
					undefined,
					{
						onProgress: (blobId, received, total) => {
							progress[blobId] = { received, total };
							progressDirty = true;
						},
						onFail: (blobId) => {
							failed[blobId] = true;
							failedDirty = true;
						}
					}
				);
			} finally {
				for (const id of chunk) this.inFlightCovers.delete(id);
			}
			flush();
			if (i + COVER_FLUSH_CHUNK < coverIds.length) await yieldToUI();
		}
	}

	/**
	 * Обложка открытки дня (3.20) по факту подхода карточки к экрану — в общий
	 * словарь `mediaUrls`. Раньше лента качала адреса всех ~650 обложек дней
	 * сразу: на слабом телефоне сотни `Blob` и `createObjectURL` забивали
	 * главный поток уже после отрисовки первого кадра.
	 */
	ensureMedia(id: string, failedUrl?: string): void {
		if (
			!id ||
			(this.mediaUrls[id] && this.mediaUrls[id] !== failedUrl) ||
			this.inFlightCovers.has(id)
		)
			return;
		this.inFlightCovers.add(id);
		void this.resolveOneMedia(id).finally(() => this.inFlightCovers.delete(id));
	}

	private async resolveOneMedia(id: string): Promise<void> {
		await resolveMediaUrls(this.origin, [id], (blobId, url) => {
			// Точечная запись в $state-прокси будит только карточку с этим ключом;
			// переприсваивание всего словаря перерисовывало все 644 открытки.
			this.mediaUrls[blobId] = url;
		});
	}

	// Фото событий смены идентичности (82): карточка показывает лицо на момент
	// события, по клику — крупно. Блоб берётся из события (журнал помнит своё
	// лицо), а не из текущего аватара лица.
	// Попутно: событие avatar_set/avatar_cleared обновляет единый кэш
	// аватаров, чтобы лента и обсуждение показывали актуальное фото.
	private async resolveEventMedia(events: FeedEvent[]): Promise<void> {
		// Только самое свежее событие смены аватара для каждого лица: события
		// идут от новых к старым в feedEvents, поэтому берём первое встречное
		// для каждой идентичности.
		const latest = new Map<string, FeedEvent>();
		for (const ev of events) {
			if (
				(ev.kind === 'identity.avatar_set' || ev.kind === 'identity.avatar_cleared') &&
				ev.actor_identity &&
				!latest.has(ev.actor_identity)
			) {
				latest.set(ev.actor_identity, ev);
			}
		}
		for (const [identityId, ev] of latest) {
			if (ev.kind === 'identity.avatar_set' && ev.actor_avatar_blob_id) {
				void ensureAvatar(this.origin, identityId, ev.actor_avatar_blob_id);
			} else if (ev.kind === 'identity.avatar_cleared') {
				forgetAvatar(this.origin, identityId);
			}
		}
		const ids = new Set<string>();
		for (const ev of events) {
			const id = ev.actor_avatar_blob_id;
			if (id && !this.mediaUrls[id]) ids.add(id);
		}
		if (!ids.size) return;
		const urls: Record<string, string> = {};
		await resolveMediaUrls(this.origin, [...ids], (blobId, url) => {
			urls[blobId] = url;
		});
		if (Object.keys(urls).length) this.mediaUrls = { ...this.mediaUrls, ...urls };
	}
}

const reading = new Map<string, CircleReading>();

export function circleReading(
	origin: string,
	circleId: string,
	lastRead: () => number
): CircleReading {
	const key = `${origin}|${circleId}`;
	let entry = reading.get(key);
	if (!entry) {
		entry = new CircleReading(origin, circleId, lastRead);
		reading.set(key, entry);
	} else {
		entry.rebind(lastRead);
	}
	return entry;
}

/** Круг закрыт: загруженная страница больше не нужна. */
export function dropCircleReading(origin: string, circleId: string): void {
	reading.delete(`${origin}|${circleId}`);
}
