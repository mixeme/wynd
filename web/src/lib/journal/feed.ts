import { apiJson, isAccessError } from '$lib/api/client';
import { readCachedSnapshot, writeCachedSnapshot } from '$lib/api/snapshots';
import type { FeedPost, FeedSnapshot } from './types';

export async function fetchFeed(origin: string, circleId: string): Promise<FeedSnapshot> {
	const data = await apiJson<FeedSnapshot>(origin, `/circles/${circleId}/feed`);
	await writeCachedSnapshot(origin, 'feed', circleId, data);
	return data;
}

export async function loadFeedCached(
	origin: string,
	circleId: string
): Promise<FeedSnapshot | undefined> {
	return readCachedSnapshot<FeedSnapshot>(origin, 'feed', circleId);
}

export async function loadFeed(origin: string, circleId: string): Promise<FeedSnapshot> {
	try {
		return await fetchFeed(origin, circleId);
	} catch (err) {
		if (isAccessError(err)) throw err;
		const cached = await loadFeedCached(origin, circleId);
		if (cached) return cached;
		throw err instanceof Error ? err : new Error('feed_unavailable');
	}
}

/** Одна запись напрямую с сервера — тот же объект, что элемент `posts` ленты. */
export function fetchPost(origin: string, circleId: string, postId: string): Promise<FeedPost> {
	return apiJson<FeedPost>(origin, `/circles/${circleId}/posts/${encodeURIComponent(postId)}`);
}

/**
 * Запись по id, даже если она старше первой порции ленты: сначала уже
 * загруженная лента и снимок на устройстве, затем точечный запрос к серверу.
 * Без сети ответ берётся из загруженных старших порций, если запись там есть.
 */
export async function findPostDeep(
	origin: string,
	circleId: string,
	postId: string,
	loaded?: FeedPost[]
): Promise<FeedPost | undefined> {
	const local = loaded?.find((p) => p.id === postId);
	if (local) return local;
	const cached = await loadFeedCached(origin, circleId).catch(() => undefined);
	const fromCache = cached?.posts.find((p) => p.id === postId);
	if (fromCache) return fromCache;
	try {
		return await fetchPost(origin, circleId, postId);
	} catch {
		// Не найдена, недоступна или сети нет: загруженные и кэшированные
		// порции уже проверены выше, повторно дёргать /feed незачем.
		return undefined;
	}
}
