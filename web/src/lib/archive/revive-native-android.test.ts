import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, unmount } from 'svelte';
import RevivePage from '../../routes/settings/servers/accept/+page.svelte';
import { apiJson } from '$lib/api/client';
import { uploadArchiveFiles, type LoadedArchive, type ReviveTask } from './revive';
import {
	heldReviveSources,
	liveUploadProgress,
	reviveAndroidBackground,
	reviveTaskLists,
	runBackgroundReviveUpload,
	syncNativeRevive
} from './reviveActive.svelte';

vi.mock('$app/navigation', () => ({
	goto: vi.fn(),
	replaceState: vi.fn(),
	afterNavigate: vi.fn(),
	beforeNavigate: vi.fn(),
	pushState: vi.fn()
}));
vi.mock('$app/state', async () => ({
	page: {
		url: new URL(
			'http://localhost/settings/servers/accept?origin=' + encodeURIComponent('https://srv.test')
		)
	}
}));
vi.mock('$lib/api/client', async (original) => ({
	...(await original<typeof import('$lib/api/client')>()),
	apiJson: vi.fn()
}));
vi.mock('$lib/archive/revive', async (original) => ({
	...(await original<typeof import('$lib/archive/revive')>()),
	uploadArchiveFiles: vi.fn()
}));
vi.mock('$lib/idb/db', async (original) => ({
	...(await original<typeof import('$lib/idb/db')>()),
	getSession: vi.fn(async () => ({
		origin: 'https://srv.test',
		name: 'Сервер',
		email: 'anya@example.org',
		token: 'tok-native',
		account_id: 'a1'
	}))
}));
vi.mock('$lib/instance/serverCard', () => ({
	loadServerCard: vi.fn(async () => ({
		info: { name: 'Сервер', allow_name_erasure: true },
		connection: 'ok'
	}))
}));
vi.mock('$lib/instance/source.svelte', () => ({
	loadSourceUrl: vi.fn(),
	sourceUrl: () => 'https://example.org/source'
}));
vi.mock('$lib/session/session.svelte', async (original) => ({
	...(await original<typeof import('$lib/session/session.svelte')>()),
	loadSessions: vi.fn(async () => [
		{ origin: 'https://srv.test', name: 'Сервер', email: 'anya@example.org', account_id: 'a1' }
	])
}));

interface Port {
	postMessage(message: string): void;
	onmessage: ((event: { data: string }) => void) | null;
}

const origin = 'https://srv.test';
const archive = {
	manifest: { circle_name: 'Семья', tables: ['posts'] },
	tables: { posts: { columns: ['body'], rows: [['привет']] } },
	blobs: [
		{
			id: 'b1',
			sha256: 'hash1',
			size: 60,
			mime: 'image/jpeg',
			filename: '1.jpg',
			entry: 'media/b1.jpg'
		},
		{
			id: 'b2',
			sha256: 'hash2',
			size: 40,
			mime: 'image/jpeg',
			filename: '2.jpg',
			entry: 'media/b2.jpg'
		}
	],
	bytes: 100,
	circleColor: 'terracotta',
	emails: [],
	people: []
} as unknown as LoadedArchive;

let nativeTasks: Record<string, unknown>[] = [];
let serverTasks: ReviveTask[] = [];
let enqueued: Record<string, unknown>[] = [];
let dispose: (() => Promise<void>) | undefined;

function setupBridge(backgroundSupported = true) {
	const port: Port = {
		postMessage(message: string) {
			const req = JSON.parse(message) as Record<string, unknown>;
			queueMicrotask(() => {
				let reply: Record<string, unknown>;
				if (req.op === 'revive_caps') reply = { id: req.id, backgroundUpload: backgroundSupported };
				else if (req.op === 'revive_enqueue') {
					enqueued.push(req);
					reply = { id: req.id, ok: true };
				} else if (req.op === 'revive_status') reply = { id: req.id, tasks: nativeTasks };
				else reply = { id: req.id, archive: null };
				port.onmessage?.({ data: JSON.stringify(reply) });
			});
		},
		onmessage: null
	};
	(window as unknown as { __wyndArchive?: Port }).__wyndArchive = port;
}

function task(id = 'rt-n1'): ReviveTask {
	return {
		id,
		status: 'uploading',
		circle_name: 'Семья',
		total_bytes: 100,
		uploaded_bytes: 0,
		created_at: '2026-12-30T00:00:00Z'
	};
}

beforeEach(() => {
	localStorage.clear();
	for (const k of Object.keys(reviveTaskLists)) delete reviveTaskLists[k];
	for (const k of Object.keys(liveUploadProgress)) delete liveUploadProgress[k];
	for (const k of Object.keys(heldReviveSources)) delete heldReviveSources[k];
	reviveAndroidBackground.supported = false;
	nativeTasks = [];
	serverTasks = [task()];
	enqueued = [];
	setupBridge(true);
	vi.mocked(uploadArchiveFiles)
		.mockReset()
		.mockReturnValue(new Promise(() => {}));
	vi.mocked(apiJson)
		.mockReset()
		.mockImplementation(async (_o, path) => {
			if (path === '/revive/tasks') return { tasks: serverTasks.map((t) => ({ ...t })) };
			if (path.startsWith('/revive/room')) return { room_bytes: 1000, fits: true, limit: 'quota' };
			if (path === '/revive/invitable') return { invitable: 0 };
			if (path === '/moves/incoming') return { move: null };
			throw new Error(`unexpected ${path}`);
		});
});

afterEach(async () => {
	await dispose?.();
	dispose = undefined;
	delete (window as unknown as { __wyndArchive?: unknown }).__wyndArchive;
});

async function mountPage(): Promise<HTMLElement> {
	const target = document.createElement('div');
	document.body.append(target);
	const instance = mount(RevivePage, { target });
	dispose = async () => {
		await unmount(instance);
		target.remove();
	};
	await vi.waitFor(() => expect(target.querySelector('button.server-card')).not.toBeNull());
	return target;
}

function card(target: HTMLElement): HTMLElement {
	return [...target.querySelectorAll<HTMLElement>('.task-card')].find((el) =>
		el.textContent?.includes('Семья')
	)!;
}

describe('C253: нативная фоновая заливка архива на Android в вебе', () => {
	it('ставит задачу в нативный мост вместо JS uploadArchiveFiles, ведёт карточку до сбора сервера и даёт подпись про фон', async () => {
		reviveTaskLists[origin] = [task()];
		nativeTasks = [
			{ server_task_id: 'rt-n1', state: 'uploading', uploaded_bytes: 45, total_bytes: 100 }
		];
		await runBackgroundReviveUpload(origin, task(), archive, { sendInvites: true });
		expect(uploadArchiveFiles).not.toHaveBeenCalled();
		expect(enqueued).toHaveLength(1);
		expect(enqueued[0]).toMatchObject({
			op: 'revive_enqueue',
			server_task_id: 'rt-n1',
			origin,
			token: 'tok-native',
			send_invites: true
		});

		const target = await mountPage();
		await vi.waitFor(() =>
			expect(card(target).textContent).toContain('Приложение можно закрыть — загрузка продолжится.')
		);
		expect(card(target).textContent).toContain('Загружаем');
		expect(card(target).textContent).not.toContain('Выбрать файл и продолжить');

		nativeTasks = [
			{ server_task_id: 'rt-n1', state: 'done', uploaded_bytes: 100, total_bytes: 100 }
		];
		serverTasks = [{ ...task(), status: 'collecting', uploaded_bytes: 100 }];
		await syncNativeRevive(origin);
		expect(reviveTaskLists[origin][0].status).toBe('collecting');
		expect(liveUploadProgress['rt-n1']).toBeUndefined();
		await vi.waitFor(() => expect(card(target).textContent).toContain('Сервер собирает'));
	});

	it('при ошибке нативного воркера не обещает фон — предлагает выбрать файл', async () => {
		reviveTaskLists[origin] = [task()];
		await runBackgroundReviveUpload(origin, task(), archive, { sendInvites: false });
		nativeTasks = [
			{ server_task_id: 'rt-n1', state: 'unauthorized', uploaded_bytes: 30, total_bytes: 100 }
		];
		await syncNativeRevive(origin);
		const target = await mountPage();
		await vi.waitFor(() => expect(card(target).textContent).toContain('Загрузка приостановлена'));
		expect(card(target).textContent).toContain('Выберите тот же файл, чтобы продолжить');
		expect(card(target).textContent).not.toContain('Приложение можно закрыть');
	});

	it('при nativeBackground=false (архив с паролем) идёт прежней JS-заливкой с честной подписью без фона', async () => {
		reviveTaskLists[origin] = [task()];
		void runBackgroundReviveUpload(origin, task(), archive, {
			sendInvites: false,
			nativeBackground: false
		});
		await vi.waitFor(() => expect(uploadArchiveFiles).toHaveBeenCalledTimes(1));
		expect(enqueued).toHaveLength(0);
		const target = await mountPage();
		await vi.waitFor(() =>
			expect(card(target).textContent).toContain('не закрывайте приложение — загрузка прервётся.')
		);
	});

	it('если мост не поддерживает фон — прежняя JS-заливка', async () => {
		setupBridge(false);
		reviveTaskLists[origin] = [task()];
		void runBackgroundReviveUpload(origin, task(), archive, { sendInvites: false });
		await vi.waitFor(() => expect(uploadArchiveFiles).toHaveBeenCalledTimes(1));
		expect(enqueued).toHaveLength(0);
		expect(liveUploadProgress['rt-n1']).toMatchObject({ background: false });
	});
});
