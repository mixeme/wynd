/**
 * Единый реактивный кэш аватаров идентичностей (проблема 3, 11.12).
 *
 * Лента и обсуждение раньше хранили аватары отдельно: лента — в
 * `CircleReading.authorAvatarUrls`, обсуждение — в локальной переменной
 * `postAvatarUrl`/`commentAvatarUrls`. При смене аватара обсуждение показывало
 * новое фото (свежий запрос), а лента — старое из кэша чтения. Единый
 * словарь устраняет расхождение: оба экрана читают отсюда, а событие
 * `identity.avatar_set` обновляет запись для всех сразу.
 *
 * Ключ — `origin|identity_id`. Значение хранит blob_id и object URL: по blob_id
 * можно проверить, что кэш актуален, и не перезапрашивать тот же блоб.
 */

import { getMediaUrl } from '$lib/media/objectUrl';

interface Entry {
	blobId: string;
	url: string;
}

let entries = $state<Record<string, Entry>>({});

function key(origin: string, identityId: string): string {
	return `${origin}|${identityId}`;
}

export function avatarFor(origin: string, identityId: string | undefined): string | undefined {
	if (!identityId) return undefined;
	return entries[key(origin, identityId)]?.url;
}

/** Есть запись с совпадающим блобом — перезапрос не нужен. */
export function hasAvatar(origin: string, identityId: string, blobId: string): boolean {
	if (!identityId || !blobId) return false;
	const entry = entries[key(origin, identityId)];
	return entry?.blobId === blobId;
}

export function rememberAvatar(
	origin: string,
	identityId: string,
	blobId: string,
	url: string
): void {
	if (!identityId || !blobId || !url) return;
	const k = key(origin, identityId);
	entries = { ...entries, [k]: { blobId, url } };
}

export function forgetAvatar(origin: string, identityId: string | undefined): void {
	if (!identityId) return;
	const k = key(origin, identityId);
	if (!(k in entries)) return;
	const { [k]: _, ...rest } = entries;
	entries = rest;
}

/** Загружает аватар по blob_id и запоминает. Возвращает URL (или пустую строку). */
export async function ensureAvatar(
	origin: string,
	identityId: string | undefined,
	blobId: string | undefined
): Promise<string> {
	if (!identityId || !blobId) return '';
	const entry = entries[key(origin, identityId)];
	if (entry?.blobId === blobId) return entry.url;
	try {
		const url = await getMediaUrl(origin, blobId);
		if (url) rememberAvatar(origin, identityId, blobId, url);
		return url;
	} catch {
		return entry?.url ?? '';
	}
}

/** Обновляет кэш при смене аватара идентичности (событие identity.avatar_set). */
export function applyAvatarEvent(
	origin: string,
	identityId: string | undefined,
	blobId: string | undefined
): void {
	if (!identityId) return;
	if (blobId) void ensureAvatar(origin, identityId, blobId);
	else forgetAvatar(origin, identityId);
}

/** Сбрасывает кэш (выход, смена аккаунта). */
export function clearAvatarCache(): void {
	entries = {};
}
