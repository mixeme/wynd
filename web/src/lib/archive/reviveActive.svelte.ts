// Живое состояние серверных задач оживления из архива (C253). Живёт в модуле,
// а не в экране: при уходе с «Принять круг» по приложению (SPA-переход) загрузка
// файлов продолжается сама, а карточка в «Задачах» показывает её текущий ход.
// На Android обычный (не зашифрованный паролем) архив заливается нативным
// воркером WorkManager — он продолжает и после закрытия приложения. В браузере
// и для парольно-шифрованного `.wynd` заливка идёт через JS модуля: там закрытие
// приложения/вкладки обрывает заливку, и карточка предлагает выбрать файл.
import {
	fetchReviveTasks,
	startReviveTask,
	uploadArchiveFiles,
	type LoadedArchive,
	type ReviveTask
} from './revive';
import { getSession } from '$lib/idb/db';
import {
	androidArchiveAvailable,
	androidReviveBackgroundSupported,
	androidReviveEnqueue,
	androidReviveStatuses,
	type NativeReviveStatus
} from '$lib/android/archive';

export interface LiveUploadProgress {
	uploaded: number;
	total: number;
	/** Ошибка последней попытки, если заливка прервалась и ждёт файла. */
	stalled?: boolean;
	/** Заливка идёт нативным воркером с фоном; false — страница без фона. */
	background?: boolean;
	/** Фоновый нативный воркер остановился (не просто перезапуск страницы). */
	nativeInterrupted?: boolean;
}

export const reviveTaskLists = $state<Record<string, ReviveTask[]>>({});
export const liveUploadProgress = $state<Record<string, LiveUploadProgress>>({});
/** Результат опроса нативного моста Android: поддерживает ли оболочка фон заливки. */
export const reviveAndroidBackground = $state({ supported: false });

/** Уже выбранный и прочитанный архив, по которому ждём ответа о месте. */
export interface HeldReviveSource {
	archive: LoadedArchive;
	sendInvites: boolean;
	/** Исходный .wynd зашифрован паролем — на Android нативно заливать нельзя. */
	encrypted?: boolean;
	requestId?: string;
	operationKey?: string;
}

// Пока приложение не перезапускали, файл и прочитанный архив уже есть у нас:
// после одобрения места повторно выбирать его не нужно — запускаем заливку сами.
export const heldReviveSources = $state<Record<string, HeldReviveSource>>({});

export function heldReviveSource(origin: string): HeldReviveSource | undefined {
	return heldReviveSources[origin];
}

export function saveHeldReviveSource(origin: string, source: HeldReviveSource): void {
	heldReviveSources[origin] = source;
}

export function clearHeldReviveSource(origin: string): void {
	delete heldReviveSources[origin];
}

const watchers = new Set<string>();
type DoneCallback = (circleId: string, color: string) => Promise<void> | void;
const nativeTrackers = new Map<string, { onDone?: DoneCallback; circleColor?: string }>();
const nativeOrigins = new Set<string>();
let nativeListenersAttached = false;
let nativeEventTimer: ReturnType<typeof setTimeout> | undefined;

export function tasksForOrigin(origin: string): ReviveTask[] {
	return reviveTaskLists[origin] ?? [];
}

export async function refreshReviveTasks(origin: string): Promise<void> {
	try {
		const res = await fetchReviveTasks(origin);
		reviveTaskLists[origin] = res.tasks ?? [];
	} catch {
		/* связь подождёт следующего опроса */
	}
}

/** Проверяет у моста нативный фон заливки архива и включает подписку на его события. */
export async function initReviveAndroidBackground(): Promise<boolean> {
	if (!androidArchiveAvailable()) return false;
	try {
		const ok = await androidReviveBackgroundSupported();
		reviveAndroidBackground.supported = ok;
		if (ok) ensureNativeListeners();
		return ok;
	} catch {
		return false;
	}
}

function ensureNativeListeners(): void {
	if (nativeListenersAttached || typeof window === 'undefined') return;
	nativeListenersAttached = true;
	window.addEventListener('wynd:revive-upload', () => {
		if (nativeEventTimer) return;
		nativeEventTimer = setTimeout(() => {
			nativeEventTimer = undefined;
			void syncAllNativeRevive();
		}, 200);
	});
	setInterval(() => {
		void syncAllNativeRevive();
	}, 2000);
}

async function syncAllNativeRevive(): Promise<void> {
	if (!androidArchiveAvailable()) return;
	const origins = new Set<string>(nativeOrigins);
	for (const [origin, list] of Object.entries(reviveTaskLists)) {
		if (list.some((t) => t.status === 'uploading')) origins.add(origin);
	}
	for (const origin of origins) {
		await syncNativeRevive(origin);
	}
}

/** Переносит статусы нативного воркера в живой прогресс карточек. */
export async function syncNativeRevive(origin: string): Promise<void> {
	if (!androidArchiveAvailable()) return;
	let statuses: NativeReviveStatus[];
	try {
		statuses = await androidReviveStatuses();
	} catch {
		return;
	}
	if (!statuses.length) return;
	nativeOrigins.add(origin);
	let needRefresh = false;
	for (const st of statuses) {
		const known = (reviveTaskLists[origin] ?? []).find((item) => item.id === st.server_task_id);
		if (st.state === 'uploading' || st.state === 'starting' || st.state === 'retry') {
			liveUploadProgress[st.server_task_id] = {
				uploaded: st.uploaded_bytes,
				total: st.total_bytes || known?.total_bytes || 0,
				background: true
			};
			if (known && known.status === 'uploading') {
				reviveTaskLists[origin] = (reviveTaskLists[origin] ?? []).map((item) =>
					item.id === st.server_task_id ? { ...item, uploaded_bytes: st.uploaded_bytes } : item
				);
			}
		} else if (st.state === 'failed' || st.state === 'unauthorized') {
			if (!known || known.status === 'uploading') {
				liveUploadProgress[st.server_task_id] = {
					uploaded: st.uploaded_bytes,
					total: st.total_bytes,
					background: true,
					stalled: true,
					nativeInterrupted: true
				};
			}
		} else if (st.state === 'done') {
			if (known && known.status === 'uploading') needRefresh = true;
		}
	}
	if (needRefresh) await refreshReviveTasks(origin);

	for (const st of statuses) {
		if (st.state !== 'done') continue;
		const key = `${origin}:${st.server_task_id}`;
		const known = (reviveTaskLists[origin] ?? []).find((item) => item.id === st.server_task_id);
		if (known && known.status !== 'uploading') {
			delete liveUploadProgress[st.server_task_id];
			const tracker = nativeTrackers.get(key);
			nativeTrackers.delete(key);
			watchReviveTask(origin, st.server_task_id, tracker?.onDone, tracker?.circleColor);
		} else if (!known) {
			// Серверная карточка ещё не подтянута — ближайший refreshReviveTasks её покажет.
			delete liveUploadProgress[st.server_task_id];
		}
	}
}

async function tryNativeRevive(
	origin: string,
	task: ReviveTask,
	archive: LoadedArchive,
	options: {
		sendInvites: boolean;
		newMember?: { name: string; gender: '' | 'm' | 'f'; body?: string };
		onDone?: DoneCallback;
	}
): Promise<boolean> {
	try {
		const supported =
			reviveAndroidBackground.supported || (await initReviveAndroidBackground());
		if (!supported) return false;
		const session = await getSession(origin).catch(() => undefined);
		const token = session?.token ?? '';
		if (!token) return false;
		const ok = await androidReviveEnqueue({
			serverTaskId: task.id,
			origin,
			token,
			sendInvites: options.sendInvites,
			...(options.newMember ? { newMember: options.newMember } : {}),
			blobs: archive.blobs.map((b) => ({
				id: b.id,
				sha256: b.sha256,
				size: b.size,
				mime: b.mime,
				filename: b.filename,
				entry: b.entry
			}))
		});
		if (!ok) return false;
	} catch {
		// Мост не принял задачу (например, файл выбран не через ArchiveStore) —
		// продолжаем прежней заливкой со страницы, архив уже в памяти.
		return false;
	}

	nativeOrigins.add(origin);
	ensureNativeListeners();
	const key = `${origin}:${task.id}`;
	nativeTrackers.set(key, {
		...(options.onDone ? { onDone: options.onDone } : {}),
		...(archive.circleColor ? { circleColor: archive.circleColor } : {})
	});
	liveUploadProgress[task.id] = {
		uploaded: task.uploaded_bytes,
		total: task.total_bytes || archive.bytes,
		background: true
	};
	reviveTaskLists[origin] = (reviveTaskLists[origin] ?? []).map((item) =>
		item.id === task.id ? { ...item, status: 'uploading', error: '' } : item
	);
	// Нативный воркер уже может быть дальше начального прогресса — сразу забираем статус.
	void syncNativeRevive(origin);
	return true;
}

/** Запускает заливку задачи и следит за сбором сервера до итога. */
export async function runBackgroundReviveUpload(
	origin: string,
	task: ReviveTask,
	archive: LoadedArchive,
	options: {
		sendInvites: boolean;
		/** false для зашифрованного паролем архива: нативный ZIP-воркер его не читает. */
		nativeBackground?: boolean;
		newMember?: { name: string; gender: '' | 'm' | 'f'; body?: string };
		onDone?: DoneCallback;
	} = { sendInvites: false }
): Promise<void> {
	if (options.nativeBackground !== false && androidArchiveAvailable()) {
		if (await tryNativeRevive(origin, task, archive, options)) return;
	}

	liveUploadProgress[task.id] = {
		uploaded: task.uploaded_bytes,
		total: task.total_bytes || archive.bytes,
		background: false
	};
	try {
		const map = await uploadArchiveFiles(
			origin,
			archive,
			(sent, total) => {
				liveUploadProgress[task.id] = { uploaded: sent, total, background: false };
				const list = reviveTaskLists[origin] ?? [];
				reviveTaskLists[origin] = list.map((item) =>
					item.id === task.id ? { ...item, uploaded_bytes: sent, total_bytes: total } : item
				);
			},
			task.id
		);
		delete liveUploadProgress[task.id];
		const collecting = await startReviveTask(origin, task.id, {
			manifest: archive.manifest,
			tables: archive.tables,
			blob_map: map,
			send_invites: options.sendInvites,
			...(options.newMember ? { new_member: options.newMember } : {})
		});
		const list = reviveTaskLists[origin] ?? [];
		reviveTaskLists[origin] = list
			.filter((item) => item.id !== task.id)
			.concat([{ ...task, ...collecting, status: 'collecting' }]);
		watchReviveTask(origin, task.id, options.onDone, archive.circleColor);
	} catch (err) {
		const message = err instanceof Error ? err.message : 'Ошибка загрузки';
		liveUploadProgress[task.id] = {
			uploaded: liveUploadProgress[task.id]?.uploaded ?? task.uploaded_bytes,
			total: liveUploadProgress[task.id]?.total ?? task.total_bytes,
			background: false,
			stalled: true
		};
		reviveTaskLists[origin] = (reviveTaskLists[origin] ?? []).map((item) =>
			item.id === task.id ? { ...item, status: 'uploading', error: message } : item
		);
		// После перерыва повторяем опрос серверной правды.
		await refreshReviveTasks(origin);
	}
}

function watchReviveTask(
	origin: string,
	taskId: string,
	onDone?: DoneCallback,
	circleColor?: string
): void {
	const key = `${origin}:${taskId}`;
	if (watchers.has(key)) return;
	watchers.add(key);
	const tick = async () => {
		await refreshReviveTasks(origin);
		const t = (reviveTaskLists[origin] ?? []).find((item) => item.id === taskId);
		if (!t || t.status === 'done' || t.status === 'failed' || t.status === 'uploading') {
			watchers.delete(key);
			if (t?.status === 'done' && t.result && onDone) {
				await onDone(t.result.circle_id, circleColor ?? '');
			}
			return;
		}
		setTimeout(() => void tick(), 2500);
	};
	setTimeout(() => void tick(), 1200);
}
