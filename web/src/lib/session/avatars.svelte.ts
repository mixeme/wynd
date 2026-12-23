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

import { getMediaUrl, liveMediaUrl } from '$lib/media/objectUrl';

interface Entry {
	blobId: string;
	url: string;
}

let entries = $state<Record<string, Entry>>({});

function key(origin: string, identityId: string): string {
	return `${origin}|${identityId}`;
}

/**
 * Адрес жив, пока его держит кэш медиа. Кэш отзывает адреса под бюджетом
 * (MED-1) и при смене фото; отозванный `blob:` выглядит рабочим, но <img> по
 * нему не загрузится.
 */
function alive(origin: string, entry: Entry | undefined): boolean {
	return Boolean(entry) && liveMediaUrl(origin, entry!.blobId) === entry!.url;
}

// Перезапрос отозванного адреса: по одной загрузке на лицо, чтобы каждый
// кадр не тянул блоб заново. Не `$state` — это техническая память, а не вид.
const refetchInFlight = new Map<string, Promise<unknown>>();
// Провал перезапроса запоминается с временем, чтобы офлайн-сессия не
// устраивала шторм запросов на каждый рендер.
const refetchedAt = new Map<string, number>();
const REFETCH_PAUSE_MS = 30_000;

function refetchAvatar(origin: string, identityId: string, blobId: string): void {
	const k = key(origin, identityId);
	if (refetchInFlight.has(k)) return;
	const now = Date.now();
	const failedAt = refetchedAt.get(k);
	if (failedAt !== undefined && now - failedAt < REFETCH_PAUSE_MS) return;
	const flight = ensureAvatar(origin, identityId, blobId)
		.then((url) => {
			if (url) refetchedAt.delete(k);
			else refetchedAt.set(k, Date.now());
		})
		.finally(() => refetchInFlight.delete(k));
	refetchInFlight.set(k, flight);
}

/**
 * Адрес лица для показа. Блоб лежит в кэше устройства, поэтому отозванный
 * адрес перезапрашивается сразу: инициалы видны только на время загрузки,
 * а не до переоткрытия круга (23.12, замечание владельца).
 */
export function avatarFor(origin: string, identityId: string | undefined): string | undefined {
	if (!identityId) return undefined;
	const entry = entries[key(origin, identityId)];
	if (!entry) return undefined;
	if (alive(origin, entry)) return entry.url;
	// Тот же блоб — запись знает его id: перезапрос из IDB, без сети.
	refetchAvatar(origin, identityId, entry.blobId);
	return undefined;
}

/** Есть живая запись с совпадающим блобом — перезапрос не нужен. */
export function hasAvatar(origin: string, identityId: string, blobId: string): boolean {
	if (!identityId || !blobId) return false;
	const entry = entries[key(origin, identityId)];
	return entry?.blobId === blobId && alive(origin, entry);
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
	// Тот же блоб — но адрес мог быть отозван кэшем медиа: тогда берём новый.
	if (entry?.blobId === blobId && alive(origin, entry)) return entry.url;
	try {
		const url = await getMediaUrl(origin, blobId);
		if (url) rememberAvatar(origin, identityId, blobId, url);
		return url;
	} catch {
		// Сеть упала: прежний живой адрес лучше ничего.
		return alive(origin, entry) ? entry!.url : '';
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
	refetchInFlight.clear();
	refetchedAt.clear();
}
