import { apiJson } from '$lib/api/client';
import { invalidateSnapshots } from '$lib/idb/db';

/** Перенос круга на прежнем сервере (план 53): что с ним сейчас. */
export interface CircleMove {
	id: string;
	status: 'waiting' | 'pulling' | 'accepted';
	started_at: string;
	expires_at: string;
	/** Ссылка жива: по ней ещё можно забрать круг (72 часа, 6.34). */
	link_alive: boolean;
	/** Сама ссылка — только владельцу и пока она жива. */
	link?: string;
	archive_status: 'none' | 'building' | 'ready' | 'failed';
	archive_bytes: number;
	pulled_bytes: number;
	/** Новый сервер — из обмена, когда он пришёл по ссылке. */
	dest_url?: string;
	dest_name?: string;
	accepted_at?: string;
	accepted_posts?: number;
	accepted_names?: number;
	accepted_bytes?: number;
}

export interface CircleMoveState {
	/** Что уедет (6.33). */
	estimate: { posts: number; members: number; bytes: number };
	move: CircleMove | null;
	frozen_at?: string;
}

export function fetchCircleMove(origin: string, circleId: string): Promise<CircleMoveState> {
	return apiJson<CircleMoveState>(origin, `/circles/${circleId}/move`);
}

/** «Остановить круг и получить ссылку» (6.33). */
export async function startCircleMove(origin: string, circleId: string): Promise<CircleMove> {
	const move = await apiJson<CircleMove>(origin, `/circles/${circleId}/move`, { method: 'POST' });
	await invalidateSnapshots(origin, { kind: 'circles' });
	return move;
}

/** Истёкшая ссылка заменяется без оживления круга (6.34а → 6.34). */
export async function reissueCircleMove(origin: string, circleId: string): Promise<CircleMove> {
	const move = await apiJson<CircleMove>(origin, `/circles/${circleId}/move/reissue`, {
		method: 'POST'
	});
	await invalidateSnapshots(origin, { kind: 'circles' });
	return move;
}

/** «Отменить перенос» (6.34, 6.35): ссылка гаснет, круг оживает. */
export async function cancelCircleMove(origin: string, circleId: string): Promise<void> {
	await apiJson(origin, `/circles/${circleId}/move/cancel`, { method: 'POST' });
	await invalidateSnapshots(origin, { kind: 'circles' });
}

/** «Завершить перенос» (6.35): круг удаляется здесь, участникам — письмо. */
export async function completeCircleMove(origin: string, circleId: string): Promise<void> {
	await apiJson(origin, `/circles/${circleId}/move/complete`, { method: 'POST' });
	await invalidateSnapshots(origin, { kind: 'circles' });
}

/** Адрес сервера без «https://» — как его пишут на кадрах: «wynd.u-slavy.ru». */
export function serverHost(url: string | undefined): string {
	if (!url) return '';
	try {
		return new URL(url).host;
	} catch {
		return url.replace(/^https?:\/\//, '').replace(/\/+$/, '');
	}
}

/**
 * Куда вести «Перейти на новый сервер». Адрес нового сервера — поле сервера,
 * и оно попадает в переход: только веб-адрес, иначе `javascript:` от такого
 * сервера исполнился бы на origin клиента (правило source_url, аудит 29.11).
 */
export function moveDestinationUrl(destUrl: string | undefined): string | null {
	if (!destUrl) return null;
	try {
		const { protocol } = new URL(destUrl);
		return protocol === 'https:' || protocol === 'http:' ? destUrl : null;
	} catch {
		return null;
	}
}

/** «Войти в круг» на встрече 1.10: больше не показывать. */
export async function seeArrival(origin: string, circleId: string): Promise<void> {
	await apiJson(origin, `/circles/${circleId}/arrival/seen`, { method: 'POST' });
}
