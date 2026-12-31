import { fetchInstance, type InstanceInfo } from '$lib/auth/auth';
import { readCachedSnapshot } from '$lib/api/snapshots';
import { putSnapshot, snapshotKey } from '$lib/idb/db';
import { appVersion } from '$lib/appinfo';
import { isServerOutdated } from './serverVersion';

export type ServerConnection = 'checking' | 'unavailable' | 'outdated';
export interface ServerCardState {
	info?: InstanceInfo;
	connection?: ServerConnection;
	/** Браузеру закрыт CORS старого сервера: письмо с этого origin не уйдёт. */
	corsBlocked?: boolean;
}

/** Режим регистрации описывает приём новых людей, а не доступность сервера. */
export function registrationCaption(mode: InstanceInfo['registration_mode']): string {
	return {
		open: 'Открыт для новых',
		invite: 'Только по приглашению',
		closed: 'Регистрация закрыта'
	}[mode];
}

/** Сохранённые свойства остаются сведениями сервера; они не доказывают связь. */
export async function loadServerCard(
	origin: string,
	clientVersion: string = appVersion
): Promise<ServerCardState> {
	let saved: InstanceInfo | undefined;
	try {
		saved = await readCachedSnapshot<InstanceInfo>(origin, 'instance', '');
	} catch {
		// Отсутствие локального хранилища не мешает свежему запросу.
	}
	try {
		const info = await fetchInstance(origin);
		await putSnapshot(snapshotKey(origin, 'instance', ''), {
			data: info,
			fetched_at: Date.now()
		}).catch(() => {});
		// C123, §34 (решение владельца 31.12): версия ниже интерфейса клиента —
		// предупреждение «устарел», но вход не запирается (API не сломан).
		if (isServerOutdated(info.version, clientVersion)) {
			return { info, connection: 'outdated' };
		}
		return { info };
	} catch (err) {
		// Старый сервер без CORS (C123, шаг 5) отвечает сети, но браузер не
		// отдаёт его ответ клиенту с чужого адреса: письмо с этого origin
		// действительно не уйдёт (corsBlocked), в отличие от просто старой
		// версии сервера. Мёртвая сеть и HTTP-ошибка — «не отвечает».
		if (err instanceof TypeError && (await reachableWithoutCors(origin))) {
			return { info: saved, connection: 'outdated', corsBlocked: true };
		}
		return { info: saved, connection: 'unavailable' };
	}
}

/** Первый кадр строки «Серверов» из снимка (C100): сессии локальны, ждать
 * сеть нечего; свежий ответ приносит loadServerCard следом. */
export async function loadServerCardCached(origin: string): Promise<ServerCardState> {
	try {
		const saved = await readCachedSnapshot<InstanceInfo>(origin, 'instance', '');
		if (saved) return { info: saved };
	} catch {
		// Отсутствие локального хранилища — как отсутствие снимка.
	}
	return {};
}

/** Сервер слышен без CORS? Оpaque-ответ значит «да», отказ — «нет». */
async function reachableWithoutCors(origin: string): Promise<boolean> {
	try {
		await fetch(`${origin}/api/v1/instance`, { mode: 'no-cors', cache: 'no-store' });
		return true;
	} catch {
		return false;
	}
}
