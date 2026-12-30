import { localDayOf } from '$lib/journal/present';
import { desktopBridge } from '$lib/desktop/bridge';
import { apiFetch, apiJson } from '$lib/api/client';
import { invalidateSnapshots } from '$lib/idb/db';
import {
	blobSource,
	decryptedSource,
	inspectWynd,
	openArchive,
	type EncryptedHeader,
	type RandomSource,
	type WyndManifest,
	type WyndTable,
	type ZipReader
} from './wyndfile';

/**
 * Оживление круга из полного архива (план 52) на стороне устройства: файл
 * открывается здесь (пароль не уходит), файлы круга грузятся обычными
 * загрузками частями, потом сервер получает строки таблиц.
 */

export type OpenedFile =
	| { encrypted: false; src: RandomSource }
	| { encrypted: true; src: RandomSource; header: EncryptedHeader; headerLength: number };

export async function openFile(file: File): Promise<OpenedFile> {
	const src = blobSource(file);
	const info = await inspectWynd(src);
	return info.encrypted ? { ...info, src } : { encrypted: false, src };
}

export async function unlock(
	opened: OpenedFile,
	password: string,
	onKeyProgress?: (f: number) => void
): Promise<RandomSource> {
	if (!opened.encrypted) return opened.src;
	return decryptedSource(opened.src, opened.header, opened.headerLength, password, onKeyProgress);
}

export interface ArchiveBlob {
	id: string;
	sha256: string;
	size: number;
	mime: string;
	filename: string;
	/** Запись в ZIP: media/<id>.<расш>. */
	entry: string;
}

export interface LoadedArchive {
	zip: ZipReader;
	manifest: WyndManifest;
	tables: Record<string, WyndTable>;
	blobs: ArchiveBlob[];
	/** Для 7.29: «340 записей · 22 участника · 8,4 ГБ», «Последняя запись — …». */
	posts: number;
	members: number;
	/** Сколько почт позовут письмом: все, кроме того, кто оживляет. */
	emails: string[];
	/** Файлы: столько уходит загрузкой. */
	bytes: number;
	/** Сколько круг займёт по квоте: файлы и текст (C42) — для экрана и места. */
	circleBytes: number;
	lastEntry: string;
	/** Цвет круга (токен, «terracotta»): экран оживления — его цветом, как 7.29. */
	circleColor: string;
	/** Владелец круга по архиву: «Аня — это вы?» (7.29б, A12). Почты нет — undefined. */
	owner?: { email: string; name: string };
	/** Имена тех, кто в круге, — «Кто уже здесь» на 7.29в. */
	people: string[];
}

/** Текущее имя лица: последнее по effective_at (лицо могло переименоваться). */
function identityNames(tables: Record<string, WyndTable>): Map<string, string> {
	const latest = new Map<string, { name: string; at: string }>();
	for (const n of rows(tables.identity_names)) {
		const id = String(n.identity_id);
		const at = String(n.effective_at ?? '');
		const prev = latest.get(id);
		if (!prev || at >= prev.at) latest.set(id, { name: String(n.name ?? ''), at });
	}
	return new Map([...latest].map(([id, v]) => [id, v.name]));
}

/** Владелец круга по таблицам архива: почта и текущее имя (7.29б). */
export function archiveOwner(
	tables: Record<string, WyndTable>
): { email: string; name: string } | undefined {
	const names = identityNames(tables);
	const ownerId = String(rows(tables.circles)[0]?.owner_account_id ?? '');
	const email = rows(tables.accounts).find((a) => String(a.id) === ownerId)?.email;
	const membership = rows(tables.memberships).find((m) => String(m.account_id) === ownerId);
	const name = membership ? (names.get(String(membership.identity_id)) ?? '') : '';
	return email && name ? { email: String(email), name } : undefined;
}

/** Имена тех, кто сейчас в круге (не вышел), — «Кто уже здесь» (7.29в). */
export function archivePeople(tables: Record<string, WyndTable>): string[] {
	const names = identityNames(tables);
	return rows(tables.memberships)
		.filter((m) => m.status === 'active')
		.map((m) => names.get(String(m.identity_id)) ?? '')
		.filter(Boolean);
}

/**
 * Почты того, кто оживляет, в архиве нет (7.29а) — и есть ли кого спросить
 * «это вы?»: только когда у владельца в архиве есть почта (иначе его лицо
 * сервер всё равно отдаст оживляющему).
 */
export function reviverIsStranger(archive: LoadedArchive, myEmail: string): boolean {
	const me = myEmail.trim().toLowerCase();
	if (!me) return false;
	return !archive.emails.some((e) => e.trim().toLowerCase() === me);
}

function rows(t: WyndTable | undefined): Record<string, unknown>[] {
	if (!t) return [];
	return t.rows.map((r) => Object.fromEntries(t.columns.map((c, i) => [c, r[i]])));
}

export async function loadArchive(src: RandomSource): Promise<LoadedArchive> {
	const { zip, manifest } = await openArchive(src);
	const tables: Record<string, WyndTable> = {};
	for (const name of manifest.tables) {
		tables[name] = await zip.json<WyndTable>(`data/${name}.json`);
	}
	const media = [...zip.entries.keys()].filter((n) => n.startsWith('media/'));
	const blobs: ArchiveBlob[] = rows(tables.blobs).map((b) => {
		const id = String(b.id);
		return {
			id,
			sha256: String(b.sha256),
			size: Number(b.size_bytes),
			mime: String(b.mime_type ?? 'application/octet-stream'),
			filename: String(b.original_filename ?? ''),
			entry: media.find((n) => n.slice('media/'.length).startsWith(id)) ?? ''
		};
	});
	const posts = rows(tables.posts).filter((p) => !Number(p.deleted));
	const lastEntry = posts.reduce(
		(max, p) => (typeof p.entry_date === 'string' && p.entry_date > max ? p.entry_date : max),
		''
	);
	const members = rows(tables.memberships).filter((m) => m.status !== 'gone');
	const bytes = blobs.reduce((n, b) => n + b.size, 0);
	// Вес текста архив несёт в строке круга — так его считал прежний сервер.
	const textBytes = Number(rows(tables.circles)[0]?.text_bytes) || 0;
	return {
		zip,
		manifest,
		tables,
		blobs,
		posts: posts.length,
		members: members.length,
		emails: rows(tables.accounts).map((a) => String(a.email)),
		bytes,
		circleBytes: bytes + textBytes,
		lastEntry,
		circleColor: String(rows(tables.circles)[0]?.color ?? ''),
		owner: archiveOwner(tables),
		people: archivePeople(tables)
	};
}

export interface ReviveRoom {
	room_bytes: number;
	fits: boolean;
	/** Свободно на сервере (диск); room_bytes бывает меньше — квота круга. */
	disk_bytes?: number;
	/** Чем ограничено место: квотой по умолчанию, одобренной просьбой или диском. */
	limit?: 'quota' | 'approved' | 'disk';
	request?: {
		operation_key?: string;
		id: string;
		status: 'pending' | 'approved' | 'rejected';
		requested_bytes: number;
		circle_name: string;
		created_at: string;
		resolved_at?: string;
	};
}

/**
 * Подпись карточки сервера: сколько круг здесь получит — квота по
 * умолчанию или, если на сервере свободно меньше, свободное место (владелец,
 * 2026-10-17).
 */
export function roomCaption(
	room: Pick<ReviveRoom, 'room_bytes' | 'limit'>,
	fmt: (n: number) => string
): string {
	if (room.limit === 'quota') return `квота по умолчанию ${fmt(room.room_bytes)}`;
	if (room.limit === 'approved') return `одобрено ${fmt(room.room_bytes)}`;
	return `свободно ${fmt(room.room_bytes)}`;
}

/** «Не помещается»: квота — «новому кругу здесь дают», диск — «на сервере свободно». */
export function noRoomText(need: string, room: ReviveRoom, fmt: (n: number) => string): string {
	const has =
		room.limit !== 'disk'
			? `новому кругу здесь дают ${fmt(room.room_bytes)}`
			: `на сервере свободно ${fmt(room.room_bytes)}`;
	return `Нужно ${need} — ${has}. Попросите место у администратора или выберите другой сервер.`;
}

/**
 * Переживает ли загрузка архива закрытие приложения/окна (C253, решение
 * владельца 30.12 11:21): подпись на карточке «Загружаем» разная там, где
 * фоновая загрузка есть, и там, где её нет.
 * - true: Android с нативным WorkManager-загрузчиком (мост ставит
 *   `window.__wyndReviveBackground = true`) или Настольное окно, которое
 *   по крестику прячется в трей (`backgroundUpload` в `__wyndDesktop`).
 * - false: PWA/браузер (в т.ч. iPhone, где iOS будит JS только на экране) и
 *   окно без трея. Пока нативного загрузчика архива на Android нет, мост
 *   флаг не ставит — там честно показывается подпись «без фона».
 */
export function reviveUploadBackgroundSupported(): boolean {
	if (typeof window === 'undefined') return false;
	if ((window as unknown as { __wyndReviveBackground?: unknown }).__wyndReviveBackground === true) {
		return true;
	}
	return desktopBridge()?.backgroundUpload === true;
}

export function fetchReviveRoom(origin: string, bytes: number): Promise<ReviveRoom> {
	return apiJson<ReviveRoom>(origin, `/revive/room?bytes=${Math.max(0, Math.floor(bytes))}`);
}

export async function requestRevivePlace(
	origin: string,
	bytes: number,
	circleName: string,
	operationKey?: string
): Promise<{ id: string; status: 'pending' }> {
	return apiJson(origin, '/revive/place_request', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ bytes, circle_name: circleName, operation_key: operationKey })
	});
}

/** Задача оживления из архива, которую помнит сервер (C253): загрузка и сборка. */
export type ReviveTaskStatus = 'uploading' | 'collecting' | 'done' | 'failed';

export interface ReviveTask {
	id: string;
	status: ReviveTaskStatus;
	circle_name: string;
	circle_color?: string;
	total_bytes: number;
	uploaded_bytes: number;
	created_at: string;
	error?: string;
	result?: ReviveResult;
}

export function fetchReviveTasks(origin: string): Promise<{ tasks: ReviveTask[] }> {
	return apiJson<{ tasks: ReviveTask[] }>(origin, '/revive/tasks');
}

export function createReviveTask(
	origin: string,
	body: { circle_name: string; circle_color?: string; total_bytes: number; operation_key?: string }
): Promise<ReviveTask> {
	return apiJson(origin, '/revive/tasks', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body)
	});
}

export function startReviveTask(
	origin: string,
	id: string,
	body: {
		manifest: LoadedArchive['manifest'];
		tables: LoadedArchive['tables'];
		blob_map: Record<string, string>;
		send_invites: boolean;
		new_member?: { name: string; gender: '' | 'm' | 'f'; body?: string };
	}
): Promise<ReviveTask> {
	return apiJson(origin, `/revive/tasks/${encodeURIComponent(id)}/start`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body)
	});
}

const CHUNK = 1024 * 1024;

/** Смена сервера отзывает именно прежнюю просьбу, включая одобренную. */
export async function withdrawRevivePlace(origin: string, id: string): Promise<void> {
	await apiJson(origin, `/revive/place_requests/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export class PlaceWithdrawalError extends Error {}

export async function withdrawOperationPlace(origin: string, id: string): Promise<void> {
	try {
		await withdrawRevivePlace(origin, id);
	} catch {
		throw new PlaceWithdrawalError(
			'Не удалось отозвать прежнюю просьбу о месте. Сервер не изменён. Попробуйте ещё раз.'
		);
	}
}

/** Архивы одноимённых кругов не делят просьбу о месте. */
export function archiveOperationKey(archive: LoadedArchive): string {
	const circles = archive.tables.circles;
	const id = circles?.rows[0]?.[circles.columns.indexOf('id')];
	return JSON.stringify(['archive', archive.manifest.server, id]);
}

/**
 * C253: короткое описание архива для возврата к 7.31 без повторного выбора файла.
 * Сам файл и пароль здесь не хранятся: для просмотра ожидающей просьбы сервер
 * уже знает статус, имя и объём просьбы, а локальное описание возвращает карточку
 * круга 7.31 с этого устройства.
 */
export interface RevivePendingSummary {
	requestId: string;
	operationKey: string;
	circleName: string;
	circleColor: string;
	circleBytes: number;
	posts: number;
	members: number;
	snapshotAt: string;
	lastEntry: string;
	server: string;
}

export function revivePendingStorageKey(origin: string, accountId: string): string {
	return `wynd:revive-pending:${accountId}:${origin}`;
}

export function revivePendingSummaryFromArchive(
	requestId: string,
	archive: LoadedArchive
): RevivePendingSummary {
	return {
		requestId,
		operationKey: archiveOperationKey(archive),
		circleName: String(archive.manifest.circle_name),
		circleColor: archive.circleColor,
		circleBytes: archive.circleBytes,
		posts: archive.posts,
		members: archive.members,
		snapshotAt: archive.manifest.snapshot_at,
		lastEntry: archive.lastEntry,
		server: archive.manifest.server
	};
}

export function readRevivePendingSummary(key: string): RevivePendingSummary | undefined {
	try {
		if (typeof localStorage === 'undefined') return undefined;
		const raw = localStorage.getItem(key);
		if (!raw) return undefined;
		const item = JSON.parse(raw) as Partial<RevivePendingSummary> | null;
		if (
			!item ||
			typeof item.requestId !== 'string' ||
			typeof item.circleName !== 'string' ||
			typeof item.circleBytes !== 'number'
		) {
			return undefined;
		}
		return {
			requestId: item.requestId,
			operationKey: typeof item.operationKey === 'string' ? item.operationKey : '',
			circleName: item.circleName,
			circleColor: typeof item.circleColor === 'string' ? item.circleColor : '',
			circleBytes: item.circleBytes,
			posts: Number(item.posts) || 0,
			members: Number(item.members) || 0,
			snapshotAt: typeof item.snapshotAt === 'string' ? item.snapshotAt : '',
			lastEntry: typeof item.lastEntry === 'string' ? item.lastEntry : '',
			server: typeof item.server === 'string' ? item.server : ''
		};
	} catch {
		return undefined;
	}
}

export function saveRevivePendingSummary(key: string, summary: RevivePendingSummary): void {
	try {
		localStorage.setItem(key, JSON.stringify(summary));
	} catch {
		/* без хранилища точка входа всё равно работает по серверной просьбе */
	}
}

export function clearRevivePendingSummary(key: string): void {
	try {
		localStorage.removeItem(key);
	} catch {
		/* хранилище недоступно */
	}
}

export function summaryMatchesRequest(
	summary: RevivePendingSummary | undefined,
	request: ReviveRoom['request']
): boolean {
	if (!summary || !request) return false;
	return (
		summary.requestId === request.id ||
		(!!summary.operationKey && summary.operationKey === request.operation_key)
	);
}

/** Новые просьбы связаны с операцией; старые клиенты оставляли только имя круга. */
export function operationPlaceRequest(
	room: ReviveRoom | undefined,
	key: string | undefined,
	name: string
): string | undefined {
	const request = room?.request;
	if (!request) return;
	const matches = request.operation_key
		? request.operation_key === key
		: request.circle_name === name;
	if (!matches) return;
	if (!request.id)
		throw new PlaceWithdrawalError(
			'Сервер не поддерживает отзыв просьбы о месте. Обновите сервер и попробуйте снова.'
		);
	return request.id;
}

async function uploadOne(
	origin: string,
	archive: LoadedArchive,
	blob: ArchiveBlob,
	onBytes: (n: number) => void,
	taskId?: string
): Promise<string> {
	const session = await apiJson<{ id: string }>(origin, '/uploads', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			expected_size: blob.size,
			mime_type: blob.mime,
			filename: blob.filename || undefined,
			...(taskId ? { revive_task_id: taskId } : {})
		})
	});
	let offset = 0;
	let failures = 0;
	// Файл кусками из архива, без копии целиком в памяти; обрыв связи —
	// узнать у сервера, сколько он принял, и продолжить оттуда (7.29).
	while (offset < blob.size) {
		let sent = 0;
		try {
			for await (const part of archive.zip.chunks(blob.entry, CHUNK)) {
				const end = sent + part.length;
				if (end <= offset) {
					sent = end;
					continue;
				}
				const piece = part.subarray(offset - sent);
				const res = await apiFetch(origin, `/uploads/${session.id}`, {
					method: 'PUT',
					headers: { 'Content-Type': 'application/octet-stream', 'Upload-Offset': String(offset) },
					body: new Uint8Array(piece)
				});
				const body = (await res.json()) as { received_bytes: number };
				onBytes(body.received_bytes - offset);
				offset = body.received_bytes;
				sent = end;
			}
		} catch (err) {
			failures++;
			if (failures > 8) throw err;
			await new Promise((r) => setTimeout(r, Math.min(30_000, 1000 * 2 ** failures)));
			// Связи может ещё не быть: тогда это просто ещё одна неудачная
			// попытка, а не конец загрузки.
			try {
				const head = await apiFetch(origin, `/uploads/${session.id}`, { method: 'HEAD' });
				offset = parseInt(head.headers.get('Upload-Offset') ?? '0', 10);
			} catch {
				/* следующий круг цикла попробует снова */
			}
		}
	}
	const done = await apiJson<{ id: string }>(origin, `/uploads/${session.id}/complete`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ sha256: blob.sha256 })
	});
	return done.id;
}

/** Файлы круга на сервер: уже лежащие у этой учётки — не грузятся. */
export async function uploadArchiveFiles(
	origin: string,
	archive: LoadedArchive,
	onProgress: (sent: number, total: number) => void,
	taskId?: string
): Promise<Record<string, string>> {
	const { blobs: have } = await apiJson<{ blobs: Record<string, string> }>(
		origin,
		'/revive/blobs',
		{
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ sha256: archive.blobs.map((b) => b.sha256) })
		}
	);
	const map: Record<string, string> = {};
	let sent = 0;
	onProgress(0, archive.bytes);
	for (const blob of archive.blobs) {
		const existing = have[blob.sha256];
		if (existing) {
			map[blob.id] = existing;
			sent += blob.size;
			onProgress(sent, archive.bytes);
			continue;
		}
		map[blob.id] = await uploadOne(
			origin,
			archive,
			blob,
			(n) => {
				sent += n;
				onProgress(sent, archive.bytes);
			},
			taskId
		);
	}
	return map;
}

export interface ReviveResult {
	circle_id: string;
	posts: number;
	names: number;
	bytes: number;
	verified: boolean;
	invited: number;
	not_joined: number;
	/** Уже на этом сервере: письмо им не нужно, круг у них в списке. */
	already_here?: number;
}

/** Текст состояния «Не удалось» карточки задачи по коду серверного отказа (C253). */
export function reviveTaskFailureText(code: string | undefined): string {
	switch (code) {
		case 'no_room':
			return 'Круг не собрался: на сервере не хватило места. Залитые файлы остались на сервере.';
		case 'archive_invalid':
			return 'Круг не собрался: сервер не принял данные архива. Залитые файлы остались на сервере.';
		case 'blob_missing':
		case 'blob_mismatch':
			return 'Круг не собрался: часть файлов не дошла или не сошлась сумма. Повторите — уже лежащие на сервере файлы заново не пойдут.';
		default:
			return 'Круг не собрался. Залитые файлы остались на сервере — можно повторить.';
	}
}

/** Скольким людям из архива уйдёт письмо: тем, чьей почты на сервере нет (7.29). */
export async function fetchInvitable(origin: string, emails: string[]): Promise<number> {
	const res = await apiJson<{ invitable: number }>(origin, '/revive/invitable', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ emails })
	});
	return res.invitable;
}

export async function reviveCircle(
	origin: string,
	archive: LoadedArchive,
	blobMap: Record<string, string>,
	sendInvites: boolean,
	/** «Аня — это вы?» → «Нет» (7.29в, A12): кто оживляет своим именем. */
	newMember?: { name: string; gender: '' | 'm' | 'f'; body?: string }
): Promise<ReviveResult> {
	const res = await apiJson<ReviveResult>(origin, '/revive', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			manifest: archive.manifest,
			tables: archive.tables,
			blob_map: blobMap,
			send_invites: sendInvites,
			...(newMember
				? { new_member: { ...newMember, entry_date: localDayOf(new Date().toISOString()) } }
				: {})
		})
	});
	await invalidateSnapshots(origin, { kind: 'circles' });
	return res;
}
