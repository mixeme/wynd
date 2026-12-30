/**
 * Выбранный `.wynd` в Android-оболочке (план 50, 5.4): native помнит
 * постоянное право чтения URI и отдаёт файл странице через тот же origin.
 * В браузере моста нет — выбор файла остаётся прежним.
 */
interface ArchivePort {
	postMessage(message: string): void;
	onmessage: ((event: { data: string }) => void) | null;
}

interface ArchiveInfo {
	name?: string;
	size?: number;
	url?: string;
}

export interface NativeReviveBlob {
	id: string;
	sha256: string;
	size: number;
	mime: string;
	filename: string;
	entry: string;
}

export interface NativeReviveStatus {
	server_task_id: string;
	state: 'uploading' | 'starting' | 'retry' | 'done' | 'failed' | 'unauthorized';
	uploaded_bytes: number;
	total_bytes: number;
	error?: string;
}

interface Reply {
	id: number;
	archive?: unknown;
	ok?: boolean;
	error?: string;
	backgroundUpload?: boolean;
	tasks?: unknown;
}

const TIMEOUT_MS = 10_000;
let sequence = 0;
const connections = new WeakMap<
	ArchivePort,
	Map<
		number,
		{
			resolve: (reply: Reply) => void;
			reject: (error: Error) => void;
			timer: ReturnType<typeof setTimeout>;
		}
	>
>();

function port(): ArchivePort | undefined {
	if (typeof window === 'undefined') return undefined;
	const candidate = (window as unknown as { __wyndArchive?: ArchivePort }).__wyndArchive;
	return typeof candidate?.postMessage === 'function' ? candidate : undefined;
}

export function androidArchiveAvailable(): boolean {
	return !!port();
}

function request(target: ArchivePort, value: Record<string, unknown>): Promise<Reply> {
	let pending = connections.get(target);
	if (!pending) {
		pending = new Map();
		connections.set(target, pending);
		const callbacks = pending;
		target.onmessage = (event) => {
			try {
				const reply: Reply = JSON.parse(event.data);
				if (!Number.isSafeInteger(reply.id)) return;
				const callback = callbacks.get(reply.id);
				if (!callback) return;
				callbacks.delete(reply.id);
				clearTimeout(callback.timer);
				if (typeof reply.error === 'string' && reply.error) {
					callback.reject(new Error(`Android archive: ${reply.error}`));
					return;
				}
				callback.resolve(reply);
			} catch {
				/* Повреждённый ответ не завершает запрос. */
			}
		};
	}
	return new Promise((resolve, reject) => {
		const id = ++sequence;
		const timer = setTimeout(() => {
			pending.delete(id);
			reject(new Error('Android archive timed out'));
		}, TIMEOUT_MS);
		pending.set(id, { resolve, reject, timer });
		try {
			target.postMessage(JSON.stringify({ ...value, id }));
		} catch (error) {
			clearTimeout(timer);
			pending.delete(id);
			reject(error instanceof Error ? error : new Error('Android archive failed'));
		}
	});
}

function archive(value: unknown): ArchiveInfo | undefined {
	if (!value || typeof value !== 'object') return undefined;
	const item = value as ArchiveInfo;
	if (typeof item.name !== 'string' || item.name.length > 512) return undefined;
	return {
		name: item.name,
		size: typeof item.size === 'number' ? item.size : undefined,
		url: typeof item.url === 'string' ? item.url : undefined
	};
}

/** Помнит ли native выбранный .wynd (без открытия файла). */
export async function androidArchiveStatus(): Promise<ArchiveInfo | undefined> {
	const target = port();
	if (!target) return undefined;
	const reply = await request(target, { op: 'status' });
	return archive(reply.archive);
}

/** Готовит файл к чтению: native отдаёт его по пути в том же origin. */
export async function androidArchiveFile(): Promise<
	{ file: File; name: string; size: number } | undefined
> {
	const target = port();
	if (!target) return undefined;
	const reply = await request(target, { op: 'open' });
	const opened = archive(reply.archive);
	if (!opened?.url) return undefined;
	const response = await fetch(opened.url, { cache: 'no-store' });
	if (!response.ok) throw new Error(`Android archive: ${response.status}`);
	const blob = await response.blob();
	const name = opened.name ?? 'archive.wynd';
	const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });
	return { file, name, size: opened.size ?? file.size };
}

/** Успешное оживление или отказ: постоянное право и токен больше не нужны. */
export async function androidArchiveForget(): Promise<void> {
	const target = port();
	if (!target) return;
	try {
		await request(target, { op: 'forget' });
	} catch {
		// Файл уже мог исчезнуть.
	}
}

/** Умеет ли нативный мост фоново заливать архив оживления через WorkManager (C253). */
export async function androidReviveBackgroundSupported(): Promise<boolean> {
	const target = port();
	if (!target) return false;
	const reply = await request(target, { op: 'revive_caps' });
	return reply.backgroundUpload === true;
}

/**
 * Ставит серверную задачу `serverTaskId` в нативную фоновую заливку. Файл native
 * берёт из `ArchiveStore` по URI (страница для загрузки не нужна). Возвращает
 * false, если моста нет; ошибку моста пробрасывает вызывающему.
 */
export async function androidReviveEnqueue(input: {
	serverTaskId: string;
	origin: string;
	token: string;
	sendInvites: boolean;
	newMember?: { name: string; gender: '' | 'm' | 'f'; body?: string };
	blobs: NativeReviveBlob[];
}): Promise<boolean> {
	const target = port();
	if (!target) return false;
	const reply = await request(target, {
		op: 'revive_enqueue',
		server_task_id: input.serverTaskId,
		origin: input.origin,
		token: input.token,
		send_invites: input.sendInvites,
		...(input.newMember ? { new_member: input.newMember } : {}),
		blobs: input.blobs
	});
	return reply.ok === true;
}

/** Статусы нативных заливок этого сервера (прогресс в памяти воркера + сохранённые blobId). */
export async function androidReviveStatuses(): Promise<NativeReviveStatus[]> {
	const target = port();
	if (!target) return [];
	const reply = await request(target, { op: 'revive_status' });
	if (!Array.isArray(reply.tasks)) return [];
	const states = new Set(['uploading', 'starting', 'retry', 'done', 'failed', 'unauthorized']);
	const out: NativeReviveStatus[] = [];
	for (const raw of reply.tasks) {
		if (!raw || typeof raw !== 'object') continue;
		const item = raw as Partial<NativeReviveStatus>;
		if (
			typeof item.server_task_id !== 'string' ||
			!item.server_task_id ||
			typeof item.state !== 'string' ||
			!states.has(item.state)
		) {
			continue;
		}
		out.push({
			server_task_id: item.server_task_id,
			state: item.state as NativeReviveStatus['state'],
			uploaded_bytes: Math.max(0, Number(item.uploaded_bytes) || 0),
			total_bytes: Math.max(0, Number(item.total_bytes) || 0),
			...(typeof item.error === 'string' && item.error ? { error: item.error } : {})
		});
	}
	return out;
}
