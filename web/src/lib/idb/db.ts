import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { CircleColor } from '$lib/theme/colors';
import { desktopApiBase, desktopBridge, pageOrigin, pageOwnOrigin } from '$lib/desktop/bridge';
import {
	androidSecretsAvailable,
	androidSecretsDelete,
	androidSecretsList,
	androidSecretsPut
} from '$lib/android/secrets';

export type Theme = 'system' | 'light' | 'dark';

export interface SessionRecord {
	origin: string;
	name: string;
	email: string;
	token: string;
	account_id: string;
	/** Когда учётка сохранена на этом origin (логин / код). Старые записи без поля. */
	signed_in_at?: string;
}

export interface AdminSessionRecord {
	origin: string;
	token: string;
}

export interface CursorRecord {
	origin: string;
	seq: number;
}

export interface SnapshotRecord {
	data: unknown;
	fetched_at: number;
}

export interface QueueFile {
	name: string;
	type: string;
	size: number;
	data: ArrayBuffer;
}

export type QueueState = 'pending' | 'uploading' | 'failed';

export type QueueItemType = 'post' | 'comment' | 'reaction' | 'reaction_remove';

export interface QueueMediaMeta {
	kind: string;
	captured_at?: string;
	geo_lat?: number;
	geo_lng?: number;
	is_cover?: boolean;
	audio_artist?: string;
	audio_title?: string;
	audio_cover_blob_id?: string;
	/** JPEG обложки, пока он ещё не загружен на сервер. */
	audio_cover?: { type: string; data: ArrayBuffer };
	/** JPEG первого кадра ролика, уже лежащий на сервере. */
	video_poster_blob_id?: string;
	/** JPEG первого кадра, пока он ещё не загружен на сервер. */
	video_poster?: { type: string; data: ArrayBuffer };
	/**
	 * Офлайн-видео отдано native без foreground-сжатия (план 50, 5.3):
	 * настройки для Media3 Transformer. В media на сервер не уходит.
	 */
	native_compress?: { max_height: number; video_bitrate_kbps: number };
	/** Длительность ролика (4.16а), измеренная при отправке. */
	video_duration_ms?: number;
	/** Голосовое, записанное в приложении (C14): волна 0–100 и длительность. */
	voice?: boolean;
	audio_duration_ms?: number;
	audio_peaks?: number[];
	/** Кадр обложки для ленты (4.3). */
	crop?: { x: number; y: number; w: number; h: number };
}

export interface PostQueuePayload {
	body: string;
	entry_date: string;
	captured_at?: string;
	geo_lat?: number;
	geo_lng?: number;
	media_meta?: QueueMediaMeta[];
}

export interface CommentQueuePayload {
	post_id: string;
	body: string;
	/** Описание вложений по порядку файлов (4.20): вид и данные голосового. */
	media_meta?: QueueMediaMeta[];
}

export interface ReactionQueuePayload {
	post_id: string;
	emoji: string;
}

export interface ReactionRemoveQueuePayload {
	post_id: string;
}

export interface QueueUploadProgress {
	file_index: number;
	session_id: string;
	blob_id?: string;
}

export interface QueueRecord {
	type: QueueItemType;
	origin: string;
	circle_id: string;
	/**
	 * Ключ идемпотентности: сервер по нему узнаёт повтор и возвращает уже
	 * созданную запись вместо дубля (CLI-2). У старых записей очереди поля
	 * нет — они уходят как раньше.
	 */
	client_id?: string;
	/** Сколько раз отправка уже срывалась: задаёт паузу перед следующей (QUE-1). */
	attempts?: number;
	/** Когда запись помечена uploading — чтобы снять зависшую после падения вкладки. */
	uploading_at?: number;
	/**
	 * Нативная очередь Android (план 50, этап 5.1) взяла запись: страница её
	 * не отправляет, а ждёт статус через `__wyndQueue`.
	 */
	native_id?: string;
	/** Передача файлов в native идёт прямо сейчас; страница не отправляет. */
	native_pending?: boolean;
	payload:
		PostQueuePayload | CommentQueuePayload | ReactionQueuePayload | ReactionRemoveQueuePayload;
	files: QueueFile[];
	state: QueueState;
	uploads?: QueueUploadProgress[];
	error?: string;
	created_at: number;
}

export type QueueRecordWithId = QueueRecord & { id: number };

export interface MediaRecord {
	buffer: ArrayBuffer;
	mime: string;
}

/**
 * Размер и давность файла кэша — отдельно от самих байт: посчитать кэш или
 * выбрать, что вытеснить, раньше значило прочитать все файлы целиком.
 */
export interface MediaMeta {
	size: number;
	/** Когда файл брали в последний раз (мс); 0 — до версии 3, давнее всех. */
	used: number;
}

/** Закрепление на устройстве — до A2; переносится на сервер (street.ts). */
export interface PinRecord {
	pinned_at: number;
}

/**
 * Группа на устройстве. С A2 группы живут на серверах, а здесь — то, что
 * серверам не нужно: свёрнута ли группа и только что заведённая пустая
 * группа (пока в неё не положили круг). circleIds — раскладка до A2,
 * переносится на сервер и опустошается.
 */
export interface GroupRecord {
	id: string;
	name: string;
	circleIds: string[];
	collapsed: boolean;
	/** В группе бывали круги: опустела — уходит и с устройства. */
	filled?: boolean;
}

/**
 * Изменение раскладки улочки, ещё не принятое сервером (A2): молчащий
 * сервер получает его, когда ответит, а до тех пор улочка показывает его
 * поверх ответа сервера или снимка.
 */
export interface StreetOpRecord {
	origin: string;
	op: 'pin' | 'unpin' | 'group' | 'ungroup' | 'rename' | 'drop';
	circle_id?: string;
	/** Группа: куда положить, что переименовать или удалить. */
	name?: string;
	new_name?: string;
	/** Когда закрепили (мс). */
	pinned_at?: number;
}

export type StreetOpWithId = StreetOpRecord & { id: number };

export interface CircleMeta {
	color?: CircleColor;
	identity_name?: string;
}

export interface NotifyDefaults {
	posts?: boolean;
	comments?: boolean;
	comments_mine?: boolean;
	comments_all?: boolean;
	reactions?: boolean;
	events?: boolean;
	mute_until?: string | null;
}

export type AvatarShape = 'circle' | 'square';

/**
 * Ширина интерфейса на широком экране (C213, план 82).
 *
 * `stretch` — каркас раздела и правая панель тянутся на всю ширину окна
 * (умолчание); `readable` — принятый вид плана 76: каркас 1060 px по центру,
 * правая панель 720 px. Действует во всех клиентах с широким каркасом
 * (браузер, PWA, планшет, Android, окно Настольного).
 *
 * Имя типа и поля оставлено прежним: настройка выросла из окна Настольного,
 * и переименование ради имени потребовало бы миграции сохранённых значений.
 */
export type InterfaceWidth = 'stretch' | 'readable';

export interface AppSettings {
	theme: Theme;
	/** Форма аватаров (A16); общая для всех устройств — сверяется с сервером. */
	avatar_shape?: AvatarShape;
	/** Ширина интерфейса на широком экране; нет — `stretch`. */
	desktop_width?: InterfaceWidth;
	notify_defaults?: NotifyDefaults;
	circle_meta?: Record<string, CircleMeta>;
	day_prompt_seen?: Record<string, true>;
	day_prompt_count?: Record<string, number>;
	/** Потолок кэша медиа, байты; нет — умолчание (2 ГБ). */
	media_cache_bytes?: number;
}

interface WyndDB extends DBSchema {
	sessions: {
		key: string;
		value: SessionRecord;
	};
	admin_session: {
		key: 'admin';
		value: AdminSessionRecord;
	};
	cursors: {
		key: string;
		value: CursorRecord;
	};
	snapshots: {
		key: string;
		value: SnapshotRecord;
	};
	queue: {
		key: number;
		value: QueueRecord;
		autoIncrement: true;
	};
	media: {
		key: string;
		value: MediaRecord;
	};
	media_meta: {
		key: string;
		value: MediaMeta;
	};
	pins: {
		key: string;
		value: PinRecord;
	};
	groups: {
		key: string;
		value: GroupRecord;
	};
	street_ops: {
		key: number;
		value: StreetOpRecord;
		autoIncrement: true;
	};
	settings: {
		key: 'app';
		value: AppSettings;
	};
}

const DB_NAME = 'wynd';
const DB_VERSION = 4;

let dbPromise: Promise<IDBPDatabase<WyndDB>> | undefined;

export async function closeDb(): Promise<void> {
	if (dbPromise) {
		const db = await dbPromise;
		db.close();
		dbPromise = undefined;
	}
}

export function getDb(): Promise<IDBPDatabase<WyndDB>> {
	if (!dbPromise) {
		dbPromise = openDB<WyndDB>(DB_NAME, DB_VERSION, {
			upgrade(db, oldVersion, _newVersion, transaction) {
				if (oldVersion < 1) {
					db.createObjectStore('sessions', { keyPath: 'origin' });
					db.createObjectStore('admin_session');
					db.createObjectStore('cursors', { keyPath: 'origin' });
					db.createObjectStore('snapshots');
					db.createObjectStore('queue', { autoIncrement: true });
					db.createObjectStore('media');
					db.createObjectStore('pins');
					db.createObjectStore('settings');
				}
				if (oldVersion < 2) {
					db.createObjectStore('groups', { keyPath: 'id' });
				}
				if (oldVersion < 3) {
					// Метаданные уже лежащего кэша — один раз при обновлении; used 0:
					// старые файлы вытесняются первыми.
					const meta = db.createObjectStore('media_meta');
					void (async () => {
						let cursor = await transaction.objectStore('media').openCursor();
						while (cursor) {
							await meta.put({ size: cursor.value.buffer.byteLength, used: 0 }, cursor.key);
							cursor = await cursor.continue();
						}
					})();
				}
				if (oldVersion < 4) {
					db.createObjectStore('street_ops', { autoIncrement: true });
				}
			},
			// Открытая старая вкладка держит прежнюю версию: без blocked
			// подъём версии вешал новую вкладку молча (LEG-2).
			blocked() {
				console.warn('wynd: обновление хранилища ждёт закрытия других вкладок');
			},
			blocking() {
				void closeDb();
			},
			terminated() {
				dbPromise = undefined;
			}
		}).catch((err) => {
			// Отклонённый промис кэшировать нельзя: в приватном режиме одна
			// неудача запирала ядро до перезагрузки (LEG-2).
			dbPromise = undefined;
			throw err;
		});
	}
	return dbPromise;
}

// Виды снимков: тот же список, что SnapshotKind в $lib/api/snapshots.
// Нужен здесь, чтобы отделить вид от идентификатора в ключе (CLI-1).
const SNAPSHOT_KINDS = new Set([
	'circles',
	'feed',
	'grid',
	'map',
	'days',
	'day',
	'search',
	'instance',
	// Отклики круга и настройки с участниками (C100).
	'responses',
	'settings',
	// Признаки круга для первого кадра: есть ли кто-то ещё (3.17).
	'meta'
]);

export function snapshotKey(origin: string, kind: string, id: string): string {
	return `${origin}:${kind}:${id}`;
}

export function mediaKey(origin: string, blobId: string): string {
	return `${origin}:${blobId}`;
}

export function pinKey(origin: string, circleId: string): string {
	return `${origin}:${circleId}`;
}

export async function getAppSettings(): Promise<AppSettings | undefined> {
	const db = await getDb();
	return db.get('settings', 'app');
}

export async function saveAppSettings(settings: AppSettings): Promise<void> {
	const db = await getDb();
	await db.put('settings', settings, 'app');
}

function dayPromptKey(origin: string, circleId: string): string {
	return `${origin}:${circleId}`;
}

export async function isDayPromptDismissed(origin: string, circleId: string): Promise<boolean> {
	const settings = await getAppSettings();
	const key = dayPromptKey(origin, circleId);
	return Boolean(settings?.day_prompt_seen?.[key]);
}

export async function getDayPromptShowCount(origin: string, circleId: string): Promise<number> {
	const settings = await getAppSettings();
	const key = dayPromptKey(origin, circleId);
	return settings?.day_prompt_count?.[key] ?? 0;
}

export async function markDayPromptSeen(origin: string, circleId: string): Promise<void> {
	const settings = (await getAppSettings()) ?? { theme: 'system' as Theme };
	const key = dayPromptKey(origin, circleId);
	settings.day_prompt_seen = { ...settings.day_prompt_seen, [key]: true };
	await saveAppSettings(settings);
}

export async function bumpDayPromptCount(origin: string, circleId: string): Promise<void> {
	const settings = (await getAppSettings()) ?? { theme: 'system' as Theme };
	const key = dayPromptKey(origin, circleId);
	const count = (settings.day_prompt_count?.[key] ?? 0) + 1;
	settings.day_prompt_count = { ...settings.day_prompt_count, [key]: count };
	await saveAppSettings(settings);
}

// Сессии окна (план 66, функция 3): в окне (мост с apiBase) токены живут
// в учётных записях Windows через локальный порт, в браузере — в IndexedDB,
// как раньше. Откат в IndexedDB — не только на сбой: старая оболочка не знает
// ручек /__secrets (прокси отдаст её ответ сервера с 404), и клиент сервера
// старше или новее окна не теряет вход.
// Мешок перечитывается целиком: сессий у человека единицы, и оболочка
// отдаёт его из своего кэша.

// Входы телефона (C127, вариант «б») и окна хранят их в общем файле/учётных
// записях оболочки по абсолютному адресу сервера; клиент текущего сервера
// видит свой вход как пустой origin. Окно не принимает пустой origin в
// /__secrets, поэтому свой адрес подставляется при записи и чтении — иначе
// вход сохранялся в IndexedDB и становился невидимым для клиента.

function sharedOrigin(origin: string): string {
	const own = pageOrigin().replace(/\/$/, '');
	const trimmed = (origin || '').replace(/\/$/, '');
	if (!trimmed || pageOwnOrigin(trimmed)) return own;
	return trimmed;
}

async function sharedBag(): Promise<SessionRecord[]> {
	return (await androidSecretsList()).map((session) => ({
		...session,
		origin: (session.origin || '').replace(/\/$/, '')
	}));
}

function localSession(session: SessionRecord): SessionRecord {
	return { ...session, origin: pageOwnOrigin(session.origin) ? '' : session.origin };
}

// Запись панели в окне одна на все серверы (ключ admin в хранилище окна, а до
// него — IndexedDB общего origin окна). В ней хранится адрес сервера, чья это
// панель, и читается она только для него: без адреса проверка входа
// отправляла токен панели одного сервера другому (аудит 2026-11-29). В браузере
// и приложении Android хранилище у каждого сервера своё — запись без адреса.
function adminSharedStore(): boolean {
	return desktopBridge() !== undefined;
}

function adminStored(session: AdminSessionRecord): AdminSessionRecord {
	return adminSharedStore() ? { ...session, origin: sharedOrigin(session.origin) } : session;
}

function adminOwn(session: AdminSessionRecord | null | undefined): AdminSessionRecord | undefined {
	if (!session) return undefined;
	if (!adminSharedStore()) return session;
	// Пустой адрес — старая запись: чья она, неизвестно.
	if (!session.origin || !pageOwnOrigin(session.origin)) return undefined;
	return { ...session, origin: '' };
}

async function systemBag(
	base: string
): Promise<{ sessions: SessionRecord[]; admin: AdminSessionRecord | null }> {
	const res = await fetch(`${base}/__secrets`);
	if (!res.ok) throw new Error(`secrets: HTTP ${res.status}`);
	const bag = (await res.json()) as {
		sessions?: SessionRecord[];
		admin?: AdminSessionRecord | null;
	};
	return { sessions: bag.sessions ?? [], admin: bag.admin ?? null };
}

export async function listSessions(): Promise<SessionRecord[]> {
	if (androidSecretsAvailable()) {
		try {
			return (await sharedBag()).map(localSession);
		} catch {
			// старая оболочка или сбой хранилища — прежнее место
		}
	}
	const base = desktopApiBase();
	if (base) {
		try {
			const bridged = (await systemBag(base)).sessions.map(localSession);
			const db = await getDb();
			const local = (await db.getAll('sessions')).map(localSession);
			// Вход текущего сервера живёт в IndexedDB: /__secrets не принимает
			// пустой origin. Показываем его вместе с записями окна.
			const seen = new Set(bridged.map((session) => session.origin));
			return [...bridged, ...local.filter((session) => !seen.has(session.origin))];
		} catch {
			// хранилище окна недоступно — прежнее место
		}
	}
	const db = await getDb();
	return db.getAll('sessions');
}

export async function getSession(origin: string): Promise<SessionRecord | undefined> {
	if (androidSecretsAvailable()) {
		try {
			const wanted = sharedOrigin(origin);
			const found = (await sharedBag()).find((session) => session.origin === wanted);
			return found ? localSession(found) : undefined;
		} catch {
			// старая оболочка или сбой хранилища — прежнее место
		}
	}
	const base = desktopApiBase();
	if (base) {
		try {
			const wanted = sharedOrigin(origin);
			const found = (await systemBag(base)).sessions.find((s) => s.origin === wanted);
			if (found) return localSession(found);
		} catch {
			// хранилище окна недоступно — прежнее место
		}
	}
	const db = await getDb();
	const local =
		(await db.get('sessions', origin)) ?? (await db.get('sessions', sharedOrigin(origin)));
	return local ? localSession(local) : undefined;
}

export async function putSession(session: SessionRecord): Promise<void> {
	const db = await getDb();
	if (androidSecretsAvailable()) {
		try {
			await androidSecretsPut({ ...session, origin: sharedOrigin(session.origin) });
			// профиль очищается от токенов: в IndexedDB копии больше нет
			await db.delete('sessions', session.origin);
			return;
		} catch {
			// старая оболочка или сбой хранилища — запись в прежнее место
		}
	}
	const base = desktopApiBase();
	if (base) {
		try {
			const stored = { ...session, origin: sharedOrigin(session.origin) };
			const res = await fetch(`${base}/__secrets/session`, {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(stored)
			});
			if (res.ok) {
				// профиль очищается от токенов: в IndexedDB копии больше нет
				await db.delete('sessions', session.origin);
				if (stored.origin !== session.origin) await db.delete('sessions', stored.origin);
				return;
			}
		} catch {
			// хранилище окна недоступно — запись в прежнее место
		}
	}
	await db.put('sessions', session);
}

export async function deleteSession(origin: string): Promise<void> {
	const db = await getDb();
	if (androidSecretsAvailable()) {
		try {
			await androidSecretsDelete(sharedOrigin(origin));
		} catch {
			// старая оболочка или сбой хранилища — хотя бы прежнее место очистим
		}
	}
	const base = desktopApiBase();
	if (base) {
		try {
			const stored = sharedOrigin(origin);
			await fetch(`${base}/__secrets/session/${encodeURIComponent(stored)}`, { method: 'DELETE' });
			if (stored !== origin) {
				await fetch(`${base}/__secrets/session/${encodeURIComponent(origin)}`, {
					method: 'DELETE'
				});
			}
			await db.delete('sessions', origin);
			if (stored !== origin) await db.delete('sessions', stored);
		} catch {
			// хранилище окна недоступно — хотя бы прежнее место очистим
		}
	}
	await db.delete('sessions', origin);
}

export async function getAdminSession(): Promise<AdminSessionRecord | undefined> {
	const base = desktopApiBase();
	if (base) {
		try {
			return adminOwn((await systemBag(base)).admin);
		} catch {
			// хранилище окна недоступно — прежнее место
		}
	}
	const db = await getDb();
	return adminOwn(await db.get('admin_session', 'admin'));
}

export async function putAdminSession(session: AdminSessionRecord): Promise<void> {
	const db = await getDb();
	const stored = adminStored(session);
	const base = desktopApiBase();
	if (base) {
		try {
			const res = await fetch(`${base}/__secrets/admin`, {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(stored)
			});
			if (res.ok) {
				await db.delete('admin_session', 'admin');
				return;
			}
		} catch {
			// хранилище окна недоступно — запись в прежнее место
		}
	}
	await db.put('admin_session', stored, 'admin');
}

export async function clearAdminSession(): Promise<void> {
	const db = await getDb();
	const base = desktopApiBase();
	if (base) {
		try {
			await fetch(`${base}/__secrets/admin`, { method: 'DELETE' });
		} catch {
			// хранилище окна недоступно — хотя бы прежнее место очистим
		}
	}
	await db.delete('admin_session', 'admin');
}

/**
 * Миграция входов в системное хранилище: в окне (план 66, функция 3) — в
 * учётные записи Windows, в приложении Android (C127) — в общий файл оболочки.
 * Записи из IndexedDB выгружаются до очистки: прерванная миграция продолжается
 * при следующем запуске. Запись поверх общего хранилища не затирает более
 * свежий вход, сохранённый другим источником.
 */
export async function migrateSessionsToSystemStorage(): Promise<void> {
	if (androidSecretsAvailable()) {
		const db = await getDb();
		const legacy = await db.getAll('sessions');
		if (legacy.length === 0) return;
		let shared: SessionRecord[];
		try {
			shared = await sharedBag();
		} catch {
			return; // старая оболочка или сбой — IndexedDB цела
		}
		for (const session of legacy) {
			const origin = sharedOrigin(session.origin);
			const existing = shared.find((item) => item.origin === origin);
			if (existing && (existing.signed_in_at ?? '') >= (session.signed_in_at ?? '')) {
				// В общем хранилище запись не старше: прежнюю копию не навязываем.
				await db.delete('sessions', session.origin);
				continue;
			}
			try {
				await androidSecretsPut({ ...session, origin });
			} catch {
				return; // продолжится при следующем запуске, IndexedDB цела
			}
			await db.delete('sessions', session.origin);
		}
		return;
	}
	const base = desktopApiBase();
	if (!base) return;
	const db = await getDb();
	const legacy = await db.getAll('sessions');
	const admin = await db.get('admin_session', 'admin');
	if (legacy.length === 0 && !admin) return;
	// /__secrets не принимает пустой origin: вход текущего сервера выгружается
	// под его абсолютным адресом, как в общем файле Android (C127).
	const stored = new Map<string, SessionRecord>();
	for (const session of legacy) {
		const target = sharedOrigin(session.origin);
		const existing = stored.get(target);
		if (!existing || (session.signed_in_at ?? '') > (existing.signed_in_at ?? '')) {
			stored.set(target, { ...session, origin: target });
		}
	}
	for (const session of stored.values()) {
		const res = await fetch(`${base}/__secrets/session`, {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(session)
		});
		if (!res.ok) return; // продолжится при следующем запуске,IndexedDB цел
	}
	// Запись панели без адреса — старая: чья она, неизвестно, в хранилище окна
	// она не нужна (не читается), ниже она убирается вместе с профилем.
	if (admin && admin.origin) {
		const res = await fetch(`${base}/__secrets/admin`, {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(adminStored(admin))
		});
		if (!res.ok) return;
	}
	await db.clear('sessions');
	await db.delete('admin_session', 'admin');
}

export async function getCursor(origin: string): Promise<CursorRecord | undefined> {
	const db = await getDb();
	return db.get('cursors', origin);
}

export async function putCursor(origin: string, seq: number): Promise<void> {
	const db = await getDb();
	await db.put('cursors', { origin, seq });
}

/**
 * Сброс курсора и снимков одного origin одной транзакцией (аудит 2026-11-29,
 * № 5). Сервер восстановлен из бэкапа, и наши номера событий из прежней жизни.
 * Если записывать курсор и чистить кэш двумя транзакциями, закрытие PWA между
 * ними оставит новый курсор при старом кэше: условие `cursor <= maxSeq` уже
 * выполнено, и прежние снимки вернутся на первом кадре или офлайн. Снимки
 * другого origin не трогаются — у соседнего сервера своя жизнь.
 */
export async function resetSyncState(origin: string, seq: number): Promise<void> {
	const db = await getDb();
	const tx = db.transaction(['cursors', 'snapshots'], 'readwrite');
	await tx.objectStore('cursors').put({ origin, seq });
	const snapshots = tx.objectStore('snapshots');
	let cursor = await snapshots.openCursor();
	while (cursor) {
		if (snapshotBelongsToOrigin(cursor.key as string, origin)) await cursor.delete();
		cursor = await cursor.continue();
	}
	await tx.done;
}

export async function deleteCursor(origin: string): Promise<void> {
	const db = await getDb();
	await db.delete('cursors', origin);
}

export async function getSnapshot(key: string): Promise<SnapshotRecord | undefined> {
	const db = await getDb();
	return db.get('snapshots', key);
}

/**
 * Снимки с общим префиксом ключа — одним проходом по диапазону. Нужно, чтобы
 * собрать признаки всех кругов сервера, не читая их по одному (вкладка
 * «Отклики» на улочке).
 */
export async function getSnapshotEntries(
	prefix: string
): Promise<Array<{ key: string; data: unknown }>> {
	const db = await getDb();
	const tx = db.transaction('snapshots');
	const out: Array<{ key: string; data: unknown }> = [];
	let cursor = await tx.store.openCursor(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
	while (cursor) {
		out.push({ key: cursor.key as string, data: cursor.value.data });
		cursor = await cursor.continue();
	}
	return out;
}

export async function putSnapshot(key: string, record: SnapshotRecord): Promise<void> {
	const db = await getDb();
	await db.put('snapshots', record, key);
}

export async function deleteSnapshot(key: string): Promise<void> {
	const db = await getDb();
	await db.delete('snapshots', key);
}

export interface InvalidateSnapshotsOptions {
	circleId?: string;
	kind?: string;
}

export async function addQueueItem(record: QueueRecord): Promise<number> {
	const db = await getDb();
	return db.add('queue', record);
}

export async function getQueueItem(id: number): Promise<QueueRecord | undefined> {
	const db = await getDb();
	return db.get('queue', id);
}

export async function putQueueItem(id: number, record: QueueRecord): Promise<void> {
	const db = await getDb();
	await db.put('queue', record, id);
}

export async function deleteQueueItem(id: number): Promise<void> {
	const db = await getDb();
	await db.delete('queue', id);
}

export async function listQueueItems(): Promise<QueueRecordWithId[]> {
	const db = await getDb();
	const keys = await db.getAllKeys('queue');
	const items: QueueRecordWithId[] = [];
	for (const key of keys) {
		const record = await db.get('queue', key);
		if (record) items.push({ ...record, id: key as number });
	}
	items.sort((a, b) => b.created_at - a.created_at);
	return items;
}

export async function listQueueForCircle(
	origin: string,
	circleId: string
): Promise<QueueRecordWithId[]> {
	const all = await listQueueItems();
	return all.filter((item) => item.origin === origin && item.circle_id === circleId);
}

export interface PinRow {
	origin: string;
	circleId: string;
	pinned_at: number;
}

export async function getPin(origin: string, circleId: string): Promise<PinRecord | undefined> {
	const db = await getDb();
	return db.get('pins', pinKey(origin, circleId));
}

export async function putPin(origin: string, circleId: string): Promise<void> {
	const db = await getDb();
	await db.put('pins', { pinned_at: Date.now() }, pinKey(origin, circleId));
}

export async function deletePin(origin: string, circleId: string): Promise<void> {
	const db = await getDb();
	await db.delete('pins', pinKey(origin, circleId));
}

export async function listGroups(): Promise<GroupRecord[]> {
	const db = await getDb();
	return db.getAll('groups');
}

export async function putGroup(group: GroupRecord): Promise<void> {
	const db = await getDb();
	await db.put('groups', group);
}

export async function deleteGroup(id: string): Promise<void> {
	const db = await getDb();
	await db.delete('groups', id);
}

export async function addStreetOp(op: StreetOpRecord): Promise<void> {
	const db = await getDb();
	await db.add('street_ops', op);
}

/** Изменения раскладки по порядку записи. */
export async function listStreetOps(): Promise<StreetOpWithId[]> {
	const db = await getDb();
	const out: StreetOpWithId[] = [];
	let cursor = await db.transaction('street_ops').store.openCursor();
	while (cursor) {
		out.push({ ...cursor.value, id: cursor.key });
		cursor = await cursor.continue();
	}
	return out;
}

export async function deleteStreetOp(id: number): Promise<void> {
	const db = await getDb();
	await db.delete('street_ops', id);
}

export async function clearPins(): Promise<void> {
	const db = await getDb();
	await db.clear('pins');
}

export async function listPins(): Promise<PinRow[]> {
	const db = await getDb();
	const keys = await db.getAllKeys('pins');
	const rows: PinRow[] = [];
	for (const key of keys) {
		const record = await db.get('pins', key);
		if (!record) continue;
		const raw = key as string;
		const sep = raw.lastIndexOf(':');
		const origin = sep >= 0 ? raw.slice(0, sep) : raw;
		const circleId = sep >= 0 ? raw.slice(sep + 1) : '';
		rows.push({ origin, circleId, pinned_at: record.pinned_at });
	}
	return rows;
}

export async function getMedia(key: string): Promise<MediaRecord | undefined> {
	const db = await getDb();
	const record = await db.get('media', key);
	if (record) {
		// Давность для вытеснения; сбой отметки не мешает показу.
		void db
			.put('media_meta', { size: record.buffer.byteLength, used: Date.now() }, key)
			.catch(() => {});
	}
	return record;
}

export async function putMedia(key: string, record: MediaRecord): Promise<void> {
	const db = await getDb();
	const tx = db.transaction(['media', 'media_meta'], 'readwrite');
	await tx.objectStore('media').put(record, key);
	await tx.objectStore('media_meta').put({ size: record.buffer.byteLength, used: Date.now() }, key);
	await tx.done;
}

/** Размер кэша медиа — по метаданным, не читая сами файлы. */
/**
 * Сколько весят тексты для чтения без сети — снимки экранов (C46, владелец
 * 2026-10-23: «выделить подсчёт текста»). Под потолок они не попадают и
 * кнопкой не чистятся; строка на «Месте на устройстве» показывает, растут ли.
 * Вес — длина записи в JSON: так близко к тому, что лежит в базе.
 */
export async function snapshotStoreBytes(): Promise<number> {
	const db = await getDb();
	const enc = new TextEncoder();
	let total = 0;
	let cursor = await db.transaction('snapshots').store.openCursor();
	while (cursor) {
		try {
			total += enc.encode(JSON.stringify(cursor.value)).byteLength;
		} catch {
			/* не сериализуется — не считаем */
		}
		cursor = await cursor.continue();
	}
	return total;
}

export async function mediaStoreBytes(): Promise<number> {
	const db = await getDb();
	let total = 0;
	let cursor = await db.transaction('media_meta').store.openCursor();
	while (cursor) {
		total += cursor.value.size;
		cursor = await cursor.continue();
	}
	return total;
}

/**
 * Держит кэш медиа в потолке: сверх него удаляет давно не открытые файлы,
 * пока не останется 90% потолка (запас, чтобы не чистить на каждой записи).
 * Возвращает, сколько файлов удалено.
 */
export async function trimMediaStore(limitBytes: number): Promise<number> {
	const db = await getDb();
	const tx = db.transaction(['media', 'media_meta'], 'readwrite');
	const meta = tx.objectStore('media_meta');
	const entries: { key: string; size: number; used: number }[] = [];
	let total = 0;
	let cursor = await meta.openCursor();
	while (cursor) {
		entries.push({ key: cursor.key, ...cursor.value });
		total += cursor.value.size;
		cursor = await cursor.continue();
	}
	let removed = 0;
	if (total > limitBytes) {
		entries.sort((a, b) => a.used - b.used);
		for (const entry of entries) {
			if (total <= limitBytes * 0.9) break;
			await tx.objectStore('media').delete(entry.key);
			await meta.delete(entry.key);
			total -= entry.size;
			removed += 1;
		}
	}
	await tx.done;
	return removed;
}

export async function clearMediaStore(): Promise<void> {
	const db = await getDb();
	await db.clear('media');
	await db.clear('media_meta');
}

/**
 * Стирает всё локальное состояние одного сервера, кроме сессии, курсора и
 * снимков (их снимает dropParticipantSession отдельно): очередь, кэш медиа,
 * закреплённые круги, неотправленная раскладка улочки. Без этого после выхода на общем устройстве очередь
 * уходила под следующей учёткой, а фото оставались в IDB (аудит 2026-09-22).
 */
export async function clearOriginState(origin: string): Promise<void> {
	const db = await getDb();
	const prefix = `${origin}:`;
	const queue = db.transaction('queue', 'readwrite');
	let q = await queue.store.openCursor();
	while (q) {
		if (q.value.origin === origin) await q.delete();
		q = await q.continue();
	}
	await queue.done;
	const ops = db.transaction('street_ops', 'readwrite');
	let o = await ops.store.openCursor();
	while (o) {
		if (o.value.origin === origin) await o.delete();
		o = await o.continue();
	}
	await ops.done;
	for (const store of ['media', 'media_meta', 'pins'] as const) {
		const tx = db.transaction(store, 'readwrite');
		let cursor = await tx.store.openCursor();
		while (cursor) {
			if ((cursor.key as string).startsWith(prefix)) await cursor.delete();
			cursor = await cursor.continue();
		}
		await tx.done;
	}
}

/**
 * Принадлежит ли ключ снимка ровно этому origin. Простое `startsWith(origin:)`
 * путает `https://a.example` и `https://a.example:8443`: второй ключ тоже
 * начинается с первого префикса, и уборка одного сервера стирала кэш соседа.
 * Поэтому после origin обязан идти известный вид снимка (аудит 2026-11-29,
 * № 5). Устаревшие ключи без вида намеренно не трогаются: их нельзя отличить
 * от чужого origin.
 */
function snapshotBelongsToOrigin(key: string, origin: string): boolean {
	const prefix = `${origin}:`;
	if (!key.startsWith(prefix)) return false;
	const rest = key.slice(prefix.length);
	const sep = rest.indexOf(':');
	const kind = sep === -1 ? rest : rest.slice(0, sep);
	return SNAPSHOT_KINDS.has(kind);
}

/**
 * Ключ снимка — `${origin}:${kind}:${id}`. Без `kind` остаток после
 * `${origin}:` начинается с вида снимка (`feed:<uuid>`), поэтому прежняя
 * сверка «остаток === circleId» не совпадала никогда: после исключения из
 * круга, правки и удаления записи кэш круга оставался и читался офлайн
 * (CLI-1). Теперь вид отрезается и обязан быть известным — это же отделяет
 * два сервера на одном хосте с разными портами.
 */
export async function invalidateSnapshots(
	origin: string,
	opts: InvalidateSnapshotsOptions = {}
): Promise<void> {
	const db = await getDb();
	const tx = db.transaction('snapshots', 'readwrite');
	const prefix = opts.kind ? `${origin}:${opts.kind}:` : `${origin}:`;

	let cursor = await tx.store.openCursor();
	while (cursor) {
		const key = cursor.key as string;
		let remove = key.startsWith(prefix);
		if (remove && !opts.kind && !opts.circleId) {
			// Полная уборка origin: вид в ключе обязателен, иначе префикс
			// совпадёт с origin соседнего сервера на другом порту.
			remove = snapshotBelongsToOrigin(key, origin);
		}
		if (remove && opts.circleId) {
			let idPart = key.slice(prefix.length);
			if (!opts.kind) {
				const sep = idPart.indexOf(':');
				const kind = sep === -1 ? '' : idPart.slice(0, sep);
				if (!SNAPSHOT_KINDS.has(kind)) {
					remove = false;
				} else {
					idPart = idPart.slice(sep + 1);
				}
			}
			if (remove) {
				remove = idPart === opts.circleId || idPart.startsWith(`${opts.circleId}:`);
			}
		}
		if (remove) {
			await cursor.delete();
		}
		cursor = await cursor.continue();
	}
	await tx.done;
}
