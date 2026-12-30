// Живое состояние серверных задач оживления из архива (C253). Живёт в модуле,
// а не в экране: при уходе с «Принять круг» по приложению (SPA-переход) загрузка
// файлов продолжается сама, а карточка в «Задачах» показывает её текущий ход.
// Закрытие/перезагрузка самой страницы обрывает заливку файлов с устройства —
// тогда сервер помнит уже принятый объём (uploaded_bytes) и карточка предлагает
// возобновить задачу файлом.
import {
	fetchReviveTasks,
	startReviveTask,
	uploadArchiveFiles,
	type LoadedArchive,
	type ReviveTask
} from './revive';

export interface LiveUploadProgress {
	uploaded: number;
	total: number;
	/** Ошибка последней попытки, если заливка прервалась и ждёт файла. */
	stalled?: boolean;
}

export const reviveTaskLists = $state<Record<string, ReviveTask[]>>({});
export const liveUploadProgress = $state<Record<string, LiveUploadProgress>>({});

/** Уже выбранный и прочитанный архив, по которому ждём ответа о месте. */
export interface HeldReviveSource {
	archive: LoadedArchive;
	sendInvites: boolean;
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

/** Запускает заливку задачи в фоне модуля и следит за сбором сервера до итога. */
export async function runBackgroundReviveUpload(
	origin: string,
	task: ReviveTask,
	archive: LoadedArchive,
	options: {
		sendInvites: boolean;
		newMember?: { name: string; gender: '' | 'm' | 'f'; body?: string };
		onDone?: (circleId: string, color: string) => Promise<void> | void;
	} = { sendInvites: false }
): Promise<void> {
	liveUploadProgress[task.id] = {
		uploaded: task.uploaded_bytes,
		total: task.total_bytes || archive.bytes
	};
	try {
		const map = await uploadArchiveFiles(
			origin,
			archive,
			(sent, total) => {
				liveUploadProgress[task.id] = { uploaded: sent, total };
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
	onDone?: (circleId: string, color: string) => Promise<void> | void,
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
