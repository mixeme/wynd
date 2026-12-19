import { localDayOf } from '$lib/journal/present';
import { ApiError, apiJson } from '$lib/api/client';
import { invalidateSnapshots } from '$lib/idb/db';
import { readCachedSnapshot, writeCachedSnapshot } from '$lib/api/snapshots';
import { fetchCircleDetail } from '$lib/journal/read-cursor';
import type { CircleDetail } from '$lib/journal/types';
import { setCircleIdentity } from '$lib/circles/meta';
import { uploadBlob } from '$lib/journal/posts';
import type { CroppedImage } from '$lib/media/crop';
import type { CircleColor } from '$lib/theme/colors';

export interface CircleSettings extends CircleDetail {
	edit_window_sec?: number | null;
	is_owner: boolean;
	can_settings: boolean;
	identity_id: string;
	identity_name: string;
	avatar_blob_id?: string;
	invite_who?: 'all' | 'owner';
	invite_kind_default?: 'single' | 'multi';
}

export interface MemberInfo {
	// Приходит только владельцу и тем, кто правит настройки: остальным
	// учётка соседа не нужна (аудит 2026-09-22).
	account_id?: string;
	identity_id: string;
	name: string;
	status: 'active' | 'left_with_access' | 'gone';
	can_settings: boolean;
	is_owner: boolean;
	joined_at: string;
	can_read: boolean;
	can_write: boolean;
	avatar_blob_id?: string;
	/** Приехал с кругом (оживление, перенос) и здесь ещё не входил (6.6). */
	not_joined?: boolean;
	/** Что встанет в хронологию, если исключить: «Боб покинул круг». Владельцу. */
	left_line?: string;
	/** Как круг приехал сюда — для «Ещё не вошли»: перенос или архив. */
	arrived?: 'moved' | 'revived';
}

export interface IdentityNameRow {
	name: string;
	effective_at: string;
}

export interface MemberProfile {
	identity_id: string;
	name: string;
	email?: string;
	avatar_blob_id?: string;
	cover_blob_id?: string;
	joined_at: string;
	post_count: number;
	last_post_at?: string;
	is_self: boolean;
}

export interface NotifyPrefs {
	posts: boolean;
	comments_mine: boolean;
	comments_all: boolean;
	reactions: boolean;
	mentions: boolean;
	events: boolean;
	mute_until?: string | null;
}

export const QUOTA_GB = 1024 * 1024 * 1024;

export const QUOTA_CHIPS = [
	{ key: 'none', label: 'Нет', bytes: null as number | null },
	{ key: '5', label: '5 ГБ', bytes: 5 * QUOTA_GB },
	{ key: '10', label: '10 ГБ', bytes: 10 * QUOTA_GB },
	{ key: 'custom', label: 'Своё…', bytes: null as number | null }
] as const;

export type QuotaChipKey = (typeof QUOTA_CHIPS)[number]['key'];

export interface VolumeBucket {
	period: string;
	bytes: number;
	cumulative_bytes: number;
}

export interface QuotaInfo {
	used_bytes: number;
	post_count: number;
	quota_bytes?: number;
	volume: VolumeBucket[];
	/** Шаг столбиков (C7): дни у молодого круга, недели, месяцы. Старый сервер не шлёт — месяцы. */
	volume_step?: 'day' | 'week' | 'month';
	freed_at_cutoff_bytes?: number;
	/** Сколько записей останется в круге после отсечки (не раньше её). */
	posts_kept_at_cutoff?: number;
	median_post_bytes?: number;
	/** Владелец видит круг не с начала — с этого момента (A12, 6.17а). */
	visible_from?: string;
	/** Сколько удаляемых отсечкой записей владелец не видел (6.17а). */
	unseen_at_cutoff?: number;
	/** Просьба о месте: ждёт ответа (6.19) или отказана (6.20). Одобренной нет. */
	last_request?: QuotaRequestInfo;
}

export interface QuotaRequestInfo {
	requested_bytes: number;
	status: 'pending' | 'rejected';
	created_at: string;
	resolved_at?: string;
}

export type EditWindowKey = 'chronicle' | '10m' | '1h' | '1d' | 'unlimited' | 'custom';

export function editWindowFromSec(sec: number | null | undefined): EditWindowKey {
	if (sec === 0) return 'chronicle';
	if (sec === 600) return '10m';
	if (sec === 3600) return '1h';
	if (sec === 86400) return '1d';
	if (sec === null || sec === undefined) return 'unlimited';
	return 'custom';
}

export function customHoursFromSec(sec: number): number | null {
	const hours = Math.round(sec / 3600);
	if (hours < 1 || hours > 8760) return null;
	return hours;
}

export function isValidCustomHours(hours: number): boolean {
	const n = Number(hours);
	return Number.isFinite(n) && Number.isInteger(n) && n >= 1 && n <= 8760;
}

export function editWindowToSec(key: EditWindowKey, customHours = 1): number | null {
	switch (key) {
		case 'chronicle':
			return 0;
		case '10m':
			return 600;
		case '1h':
			return 3600;
		case '1d':
			return 86400;
		case 'custom':
			return customHours * 3600;
		default:
			return null;
	}
}

export interface InviteCandidate {
	account_id: string;
	name: string;
	membership_status: 'active' | 'left_with_access' | 'gone';
	invited: boolean;
}

export interface InviteCandidateGroup {
	id: string;
	name: string;
	color: CircleColor;
	count: number;
	members: InviteCandidate[];
}

export async function fetchInviteCandidates(
	origin: string,
	circleId: string
): Promise<InviteCandidateGroup[]> {
	const res = await apiJson<{ groups: InviteCandidateGroup[] }>(
		origin,
		`/circles/${circleId}/invite-candidates`
	);
	return res.groups ?? [];
}

export async function createMemberInvite(
	origin: string,
	circleId: string,
	accountId: string
): Promise<void> {
	await apiJson(origin, `/circles/${circleId}/member-invites`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ account_id: accountId })
	});
}

export interface JoinPreview {
	circle_name: string;
	color: CircleColor;
	member_count: number;
	members: { name: string; is_owner: boolean; is_inviter: boolean }[];
	/** Круг отделён от другого (A9, 6.44): кто зовёт и под каким именем войдёте. */
	split?: SplitJoin;
}

export interface SplitJoin {
	split_from: string;
	/** «Мышь отделила круг от круга «Семья» и зовёт вас». */
	invite_line?: string;
	you_name?: string;
	past_from?: string;
}

/** «Отделиться» (A9, 6.42–6.43): что перейдёт и кого можно позвать. */
export interface SplitPreview {
	posts: number;
	since?: string;
	people: { account_id: string; name: string; avatar_blob_id?: string }[];
}

export async function fetchSplitPreview(origin: string, circleId: string): Promise<SplitPreview> {
	return apiJson<SplitPreview>(origin, `/circles/${circleId}/split`);
}

/** Новый круг из того, что вы видели; позванным — приглашения. */
export async function splitCircle(
	origin: string,
	circleId: string,
	input: { name: string; invite: string[] }
): Promise<{ circle_id: string }> {
	const res = await apiJson<{ circle_id: string }>(origin, `/circles/${circleId}/split`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(input)
	});
	await invalidateSnapshots(origin, { kind: 'circles' });
	return res;
}

export async function fetchJoinPreview(origin: string, circleId: string): Promise<JoinPreview> {
	return apiJson<JoinPreview>(origin, `/circles/${circleId}/join-preview`);
}

export async function joinPendingCircle(
	origin: string,
	circleId: string,
	input: { name: string; gender?: '' | 'm' | 'f'; body?: string }
): Promise<void> {
	await apiJson(origin, `/circles/${circleId}/join`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		// День первой записи — по этому устройству, не по UTC сервера.
		body: JSON.stringify({ ...input, entry_date: localDayOf(new Date().toISOString()) })
	});
	await invalidateSnapshots(origin, { kind: 'circles' });
}

/** «Отказаться» на экране «позвали» (A9): строка уходит из списка кругов. */
export async function declinePendingCircle(origin: string, circleId: string): Promise<void> {
	await apiJson(origin, `/circles/${circleId}/join/decline`, { method: 'POST' });
	await invalidateSnapshots(origin, { kind: 'circles' });
}

export async function fetchCircleSettings(
	origin: string,
	circleId: string
): Promise<CircleSettings> {
	return apiJson<CircleSettings>(origin, `/circles/${circleId}`);
}

export async function patchCircle(
	origin: string,
	circleId: string,
	patch: {
		name?: string;
		edit_window_sec?: number | null;
		color?: CircleColor;
		invite_who?: 'all' | 'owner';
		invite_kind_default?: 'single' | 'multi';
		avatar_blob_id?: string;
	}
): Promise<void> {
	await apiJson(origin, `/circles/${circleId}`, {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(patch)
	});
	await invalidateSnapshots(origin, { kind: 'circles', circleId });
}

/** «Позвать всех письмом» и «позвать одного» (6.6): письма шлёт сервер. */
export async function inviteWaiting(
	origin: string,
	circleId: string,
	identityId?: string
): Promise<number> {
	const res = await apiJson<{ invited: number }>(
		origin,
		`/circles/${circleId}/members/invite_waiting`,
		{
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ identity_id: identityId ?? '' })
		}
	);
	return res.invited;
}

export async function fetchMembers(origin: string, circleId: string): Promise<MemberInfo[]> {
	const data = await apiJson<{ members: MemberInfo[] }>(origin, `/circles/${circleId}/members`);
	return data.members;
}

export async function fetchMemberProfile(
	origin: string,
	circleId: string,
	identityId: string
): Promise<MemberProfile> {
	const data = await apiJson<{ profile: MemberProfile }>(
		origin,
		`/circles/${circleId}/profile/${identityId}`
	);
	return data.profile;
}

/**
 * Формат снимка экрана настроек. 2 — с квотой («Место») и подписью
 * «Уведомлений»: без них первый кадр короче экрана, и, если он нарисован над
 * восстановленной прокруткой, строки под ним уезжают, когда ответ доезжает
 * (C125).
 */
export const SETTINGS_BUNDLE_VERSION = 2;

export interface SettingsBundle {
	settings: CircleSettings;
	members: MemberInfo[];
	/**
	 * Владельцу: занятое место — блок «Место» и «Архив и очистка». Столбики
	 * графика экрану настроек не нужны, в снимок не идут.
	 */
	quota?: Pick<QuotaInfo, 'used_bytes' | 'quota_bytes'>;
	/** Подпись строки «Уведомления» — что включено сейчас. */
	notify?: NotifyPrefs;
	v?: number;
}

/**
 * Всё, что рисует экран настроек, одним снимком — первый кадр целиком (C100).
 * Квота и уведомления тоже здесь: каждый ответ, пришедший после первого кадра,
 * менял высоту содержимого и сдвигал возвращённую прокрутку (C125).
 */
export async function loadSettingsBundle(
	origin: string,
	circleId: string
): Promise<SettingsBundle> {
	const [settings, members] = await Promise.all([
		fetchCircleSettings(origin, circleId),
		fetchMembers(origin, circleId)
	]);
	// Квота — только владельцу: остальным сервер её не отдаёт. Отказ любого из
	// двух не отменяет снимок: форма нужна, поле просто не попадёт (C105).
	const [quota, notify] = await Promise.all([
		settings.is_owner === true
			? fetchQuota(origin, circleId).catch(() => undefined)
			: Promise.resolve(undefined),
		fetchNotifyPrefs(origin, circleId).catch(() => undefined)
	]);
	const bundle: SettingsBundle = { settings, members, v: SETTINGS_BUNDLE_VERSION };
	if (quota) bundle.quota = { used_bytes: quota.used_bytes, quota_bytes: quota.quota_bytes };
	if (notify) bundle.notify = notify;
	await writeCachedSnapshot(origin, 'settings', circleId, bundle);
	return bundle;
}

export async function loadSettingsBundleCached(
	origin: string,
	circleId: string
): Promise<SettingsBundle | undefined> {
	const bundle = await readCachedSnapshot<SettingsBundle>(origin, 'settings', circleId);
	if (!bundle) return undefined;
	// Снимок прежнего формата короче нынешнего экрана у владельца (нет блока
	// «Место»): рисовать его — значит показать первый кадр ниже и сдвинуть его,
	// когда доедет ответ. Один раз после обновления ждём сеть (C125).
	if (bundle.v !== SETTINGS_BUNDLE_VERSION && bundle.settings?.is_owner === true) return undefined;
	return bundle;
}

/**
 * Свежие prefs уведомлений в снимке семейства настроек: экран «Уведомления»
 * рисует из него первый кадр, и после сохранения снимок не должен отставать
 * (C125).
 */
export async function cacheNotifyPrefs(
	origin: string,
	circleId: string,
	prefs: NotifyPrefs
): Promise<void> {
	const bundle = await readCachedSnapshot<SettingsBundle>(origin, 'settings', circleId);
	if (!bundle || bundle.v !== SETTINGS_BUNDLE_VERSION) return;
	await writeCachedSnapshot(origin, 'settings', circleId, { ...bundle, notify: prefs });
}

export async function renameIdentity(
	origin: string,
	circleId: string,
	name: string
): Promise<void> {
	await updateIdentity(origin, circleId, { name });
}

export async function updateIdentity(
	origin: string,
	circleId: string,
	patch: { name?: string; avatar_blob_id?: string | null; gender?: '' | 'm' | 'f' }
): Promise<void> {
	const body: Record<string, string> = {};
	if (patch.name !== undefined) body.name = patch.name;
	if (patch.gender !== undefined) body.gender = patch.gender;
	if (patch.avatar_blob_id !== undefined) body.avatar_blob_id = patch.avatar_blob_id ?? '';
	await apiJson(origin, `/circles/${circleId}/identity`, {
		method: 'PUT',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body)
	});
	if (patch.name !== undefined) {
		await setCircleIdentity(origin, circleId, patch.name);
	}
	await invalidateSnapshots(origin, { circleId });
}

/**
 * Фото, выбранное в форме имени (создание круга, вступление): загрузить и
 * поставить. Не вышло — false: круг уже есть, фото ставится в профиле, а
 * экран круга скажет об этом по `?joinAvatar=fail`.
 */
export async function setIdentityAvatar(
	origin: string,
	circleId: string,
	crop: CroppedImage
): Promise<boolean> {
	try {
		const blobId = await uploadBlob(origin, crop);
		await updateIdentity(origin, circleId, { avatar_blob_id: blobId });
		return true;
	} catch {
		return false;
	}
}

export async function setMemberCanSettings(
	origin: string,
	circleId: string,
	accountId: string,
	canSettings: boolean
): Promise<void> {
	await apiJson(origin, `/circles/${circleId}/members/${accountId}`, {
		method: 'PUT',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ can_settings: canSettings })
	});
	await invalidateSnapshots(origin, { circleId });
}

export async function fetchIdentityHistory(
	origin: string,
	circleId: string
): Promise<IdentityNameRow[]> {
	return (await fetchIdentity(origin, circleId)).names;
}

/** Имена участия и пол для строк журнала (A5; старый сервер пола не шлёт). */
export async function fetchIdentity(
	origin: string,
	circleId: string
): Promise<{ names: IdentityNameRow[]; gender: '' | 'm' | 'f' }> {
	const data = await apiJson<{ names: IdentityNameRow[]; gender?: string }>(
		origin,
		`/circles/${circleId}/identity`
	);
	const gender = data.gender === 'm' || data.gender === 'f' ? data.gender : '';
	return { names: data.names, gender };
}

export interface CircleInvite {
	id: string;
	token: string;
	kind: 'single' | 'multi';
	max_uses: number;
	uses: number;
	expires_at: string;
	created_at: string;
}

export async function fetchCircleInvites(
	origin: string,
	circleId: string
): Promise<CircleInvite[]> {
	const data = await apiJson<{ invites: CircleInvite[] }>(origin, `/circles/${circleId}/invites`);
	return data.invites ?? [];
}

export async function revokeCircleInvite(
	origin: string,
	circleId: string,
	inviteId: string
): Promise<void> {
	await apiJson(origin, `/circles/${circleId}/invites/${inviteId}`, { method: 'DELETE' });
}

export async function createCircleInvite(
	origin: string,
	circleId: string,
	opts: { kind: 'single' | 'multi'; ttl_sec?: number; max_uses?: number }
): Promise<{ id: string; token: string; expires_at: string; max_uses: number }> {
	const body: Record<string, unknown> = {
		kind: opts.kind,
		max_uses: opts.max_uses ?? 1
	};
	if (opts.ttl_sec !== undefined) {
		body.ttl_sec = opts.ttl_sec;
	}
	return apiJson(origin, `/circles/${circleId}/invites`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body)
	});
}

export async function fetchNotifyPrefs(origin: string, circleId: string): Promise<NotifyPrefs> {
	return apiJson<NotifyPrefs>(origin, `/circles/${circleId}/notify_prefs`);
}

export async function saveNotifyPrefs(
	origin: string,
	circleId: string,
	prefs: Partial<
		Pick<
			NotifyPrefs,
			'posts' | 'comments_mine' | 'comments_all' | 'reactions' | 'events' | 'mute_until'
		>
	>
): Promise<NotifyPrefs> {
	return apiJson<NotifyPrefs>(origin, `/circles/${circleId}/notify_prefs`, {
		method: 'PUT',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(prefs)
	});
}

export async function leaveCircle(
	origin: string,
	circleId: string,
	retainAccess: boolean
): Promise<void> {
	await apiJson(origin, `/circles/${circleId}/leave`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ retain_access: retainAccess })
	});
	await invalidateSnapshots(origin, { kind: 'circles' });
}

export async function transferOwnership(
	origin: string,
	circleId: string,
	newOwnerAccountId: string,
	transferPast = false
): Promise<void> {
	// Старый сервер проигнорирует transfer_past и передаст весь журнал.
	const instance = await apiJson<{ archive_preservation?: boolean }>(origin, '/instance');
	if (instance.archive_preservation !== true) {
		throw new ApiError(409, 'archive_preservation_unsupported');
	}
	await apiJson(origin, `/circles/${circleId}/transfer`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ new_owner_account_id: newOwnerAccountId, transfer_past: transferPast })
	});
	await invalidateSnapshots(origin, { kind: 'circles', circleId });
}

export async function excludeMember(
	origin: string,
	circleId: string,
	accountId: string
): Promise<void> {
	await apiJson(origin, `/circles/${circleId}/exclude`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ account_id: accountId })
	});
	await invalidateSnapshots(origin, { circleId });
}

export async function deleteCircle(
	origin: string,
	circleId: string,
	confirmName: string
): Promise<void> {
	await apiJson(origin, `/circles/${circleId}`, {
		method: 'DELETE',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ name: confirmName })
	});
	await invalidateSnapshots(origin, { kind: 'circles' });
}

/** Пояс этого устройства (IANA): день отсечки — по нему, как дни в ленте (C59). */
export function deviceTimeZone(): string {
	try {
		return Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
	} catch {
		return '';
	}
}

export async function fetchQuota(
	origin: string,
	circleId: string,
	cutoffDate?: string
): Promise<QuotaInfo> {
	// Пояс — и для столбиков, и для «освободится» (C59).
	const query = new URLSearchParams();
	if (cutoffDate) query.set('cutoff_date', cutoffDate);
	const tz = deviceTimeZone();
	if (tz) query.set('tz', tz);
	const params = query.size ? `?${query}` : '';
	return apiJson<QuotaInfo>(origin, `/circles/${circleId}/quota${params}`);
}

export async function requestQuotaExpansion(
	origin: string,
	circleId: string,
	requestedBytes: number
): Promise<void> {
	await apiJson(origin, `/circles/${circleId}/quota_requests`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ requested_bytes: requestedBytes })
	});
}

export async function startArchiveCycle(
	origin: string,
	circleId: string,
	input: { cutoff_date: string; deadline: string; reminder_before_sec: number }
): Promise<void> {
	await apiJson(origin, `/circles/${circleId}/archive`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ ...input, time_zone: deviceTimeZone() })
	});
	await invalidateSnapshots(origin, { circleId });
}

export async function moveCutoff(
	origin: string,
	circleId: string,
	cutoffDate: string
): Promise<void> {
	await apiJson(origin, `/circles/${circleId}/archive/cutoff`, {
		method: 'PUT',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ cutoff_date: cutoffDate, time_zone: deviceTimeZone() })
	});
	await invalidateSnapshots(origin, { circleId });
}

export async function moveDeadline(
	origin: string,
	circleId: string,
	deadline: string
): Promise<void> {
	await apiJson(origin, `/circles/${circleId}/archive/deadline`, {
		method: 'PUT',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ deadline })
	});
	await invalidateSnapshots(origin, { circleId });
}

export async function refreshSettings(origin: string, circleId: string) {
	return fetchCircleDetail(origin, circleId);
}

export const REMINDER_OPTIONS = [
	{ label: 'За сутки', sec: 86400 },
	{ label: 'За 3 дня', sec: 3 * 86400 },
	{ label: 'За неделю', sec: 7 * 86400 }
] as const;
