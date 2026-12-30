import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushSync, mount, unmount } from 'svelte';
import MovePage from '../../routes/settings/servers/accept/move/+page.svelte';
import RevivePage from '../../routes/settings/servers/accept/+page.svelte';
import { apiJson, ApiError } from '$lib/api/client';
import { goto, replaceState } from '$app/navigation';
import { loadArchive, openFile, archiveOperationKey, type LoadedArchive } from './revive';
import { uploadArchiveFiles, type ReviveTask } from './revive';
import { heldReviveSources, liveUploadProgress, reviveTaskLists } from './reviveActive.svelte';

vi.mock('$app/navigation', () => ({
	goto: vi.fn(),
	replaceState: vi.fn(),
	afterNavigate: vi.fn(),
	beforeNavigate: vi.fn()
}));
vi.mock('$app/state', async () => {
	return { page: { url: new URL('http://localhost/settings/servers/accept') } };
});
vi.mock('$lib/api/client', async (original) => ({
	...(await original<typeof import('$lib/api/client')>()),
	apiJson: vi.fn()
}));
vi.mock('$lib/archive/revive', async (original) => ({
	...(await original<typeof import('$lib/archive/revive')>()),
	openFile: vi.fn(),
	loadArchive: vi.fn(),
	uploadArchiveFiles: vi.fn(),
	reviveCircle: vi.fn()
}));
vi.mock('$lib/instance/serverCard', () => ({
	loadServerCard: vi.fn(async (origin: string) => ({
		info: { name: origin ? 'Новый сервер' : 'Прежний сервер', allow_name_erasure: true }
	}))
}));
vi.mock('$lib/instance/source.svelte', () => ({
	loadSourceUrl: vi.fn(),
	sourceUrl: () => 'https://example.org/source'
}));
vi.mock('$lib/session/session.svelte', async (original) => ({
	...(await original<typeof import('$lib/session/session.svelte')>()),
	loadSessions: vi.fn(async () => [
		{ origin: '', name: 'Прежний сервер', email: 'old@example.org' },
		{ origin: 'https://next.example', name: 'Новый сервер', email: 'new@example.org' }
	])
}));

const link = 'https://source.example/move/ABCD-EFGH-IJKL-MNOP';
const archive = {
	manifest: {
		circle_name: 'Семья',
		server: 'https://source.example',
		snapshot_at: '2026-11-02T12:00:00Z'
	},
	tables: { circles: { columns: ['id'], rows: [['source-circle']] } },
	posts: 3,
	members: 2,
	circleBytes: 5000,
	circleColor: 'terracotta',
	emails: ['old@example.org', 'new@example.org'],
	people: ['Кот', 'Аня']
} as unknown as LoadedArchive;
let requestKey: string;
let withdrawn: boolean;
let failWithdrawal: boolean;
let serverTasks: ReviveTask[] = [];
let reviewFits = false;
let dispose: (() => Promise<void>) | undefined;

beforeEach(() => {
	localStorage.clear();
	for (const k of Object.keys(reviveTaskLists)) delete reviveTaskLists[k];
	for (const k of Object.keys(liveUploadProgress)) delete liveUploadProgress[k];
	for (const k of Object.keys(heldReviveSources)) delete heldReviveSources[k];
	vi.mocked(apiJson).mockReset();
	vi.mocked(replaceState).mockClear();
	vi.mocked(goto).mockClear();
	vi.mocked(loadArchive).mockClear();
	vi.mocked(openFile).mockClear();
	vi.mocked(uploadArchiveFiles).mockReset().mockResolvedValue({});
	withdrawn = false;
	serverTasks = [];
	reviewFits = false;
	requestKey = 'move:source-circle';
	vi.mocked(openFile).mockResolvedValue({ encrypted: false, src: {} } as never);
	vi.mocked(loadArchive).mockResolvedValue(archive);
	vi.mocked(apiJson).mockImplementation(async (origin, path, init) => {
		const room = origin
			? { room_bytes: 8000, fits: true, limit: 'quota' }
			: {
					room_bytes: reviewFits ? 8000 : 1000,
					fits: reviewFits,
					limit: 'quota',
					...(!withdrawn
						? {
								request: {
									id: 'request-old',
									operation_key: requestKey,
									status: 'pending',
									circle_name: 'Семья',
									requested_bytes: 5000,
									created_at: '2026-11-02T12:00:00Z'
								}
							}
						: {})
				};
		const move = {
			send_invites: false,
			id: 'draft',
			operation_key: 'move:source-circle',
			status: 'draft',
			link,
			source_url: 'https://source.example',
			source_name: 'Источник',
			expires_at: '2026-11-05T12:00:00Z',
			link_alive: true,
			circle: { name: 'Семья', color: 'terracotta', posts: 3, members: 2, bytes: 5000 },
			people: [],
			...room
		};
		if (path === '/moves/incoming') return init?.method === 'POST' ? move : { move };
		if (path.startsWith('/revive/room')) return room;
		if (path === '/revive/tasks' && init?.method === 'POST') {
			const body = JSON.parse(String(init.body)) as { circle_name: string; total_bytes: number };
			const task: ReviveTask = {
				id: 'revive-task-1',
				status: 'uploading',
				circle_name: body.circle_name,
				circle_color: 'terracotta',
				total_bytes: body.total_bytes,
				uploaded_bytes: 0,
				created_at: '2026-12-26T09:41:00Z'
			};
			serverTasks = [...serverTasks, task];
			return task;
		}
		if (path === '/revive/tasks/revive-task-1/start') {
			const updated: ReviveTask = {
				...(serverTasks[0] ?? {
					id: 'revive-task-1',
					circle_name: 'Семья',
					total_bytes: 5000,
					uploaded_bytes: 5000,
					created_at: '2026-12-26T09:41:00Z'
				}),
				status: 'collecting'
			};
			serverTasks = [updated];
			return updated;
		}
		if (path === '/revive/tasks') {
			return { tasks: serverTasks.map((t) => ({ ...t })) };
		}
		if (path === '/revive/invitable') return { invitable: origin ? 0 : 1 };
		if (path === '/revive/place_requests/request-old') {
			if (failWithdrawal) throw new Error('offline');
			withdrawn = true;
			return { status: 'withdrawn' };
		}
		throw new Error(`Unexpected request ${origin} ${path}`);
	});
});
afterEach(async () => {
	await dispose?.();
	dispose = undefined;
});

async function open(kind: 'move' | 'archive') {
	const target = document.createElement('div');
	document.body.append(target);
	const instance = mount(kind === 'move' ? MovePage : RevivePage, { target });
	dispose = async () => {
		await unmount(instance);
		target.remove();
	};
	await vi.waitFor(() => expect(target.querySelector('button.server-card')).not.toBeNull());
	if (kind === 'archive') {
		requestKey = archiveOperationKey(archive);
		// Для тестов смены сервера открываем форму подготовки review: комната
		// вмещает архив, а pending-просьба operation_key остаётся предметом отзыва.
		reviewFits = true;
		const field = target.querySelector('input[type=file]')!;
		Object.defineProperty(field, 'files', { value: [new File(['archive'], 'family.wynd')] });
		field.dispatchEvent(new Event('change', { bubbles: true }));
		await vi.waitFor(() =>
			expect(
				[...target.querySelectorAll('button')].some(
					(el) => el.textContent?.trim() === 'Оживить круг'
				) || target.querySelector('.status-card')?.textContent?.includes('Место попросили')
			).toBe(true)
		);
	}
	return target;
}
function button(target: HTMLElement, text: string) {
	return [...target.querySelectorAll('button')].find((el) => el.textContent?.includes(text))!;
}
async function choose(target: HTMLElement) {
	(target.querySelector('button.server-card') as HTMLButtonElement).click();
	await vi.waitFor(() => expect(target.textContent).toContain('Ваши серверы'));
	await vi.waitFor(() => expect(button(target, 'Новый сервер')).toBeDefined());
	await vi.waitFor(() => expect(target.textContent).not.toContain('Проверяем связь…'));
	button(target, 'Новый сервер').click();
	flushSync();
}

describe('receiving server', () => {
	it('не меняет сервер, если прежний сервер ещё не умеет отзывать просьбы', async () => {
		const run = vi.mocked(apiJson).getMockImplementation()!;
		vi.mocked(apiJson).mockImplementation(async (...args) => {
			const result = await run(...args);
			if (!args[0] && args[1] === '/moves/incoming' && !args[2]?.method) {
				const response = result as { move: { request: { id?: string; operation_key?: string } } };
				delete response.move.request.id;
				delete response.move.request.operation_key;
			}
			return result;
		});
		const target = await open('move');
		await choose(target);
		await vi.waitFor(() =>
			expect(target.textContent).toContain('Сервер не поддерживает отзыв просьбы')
		);
		expect(replaceState).not.toHaveBeenCalled();
		expect(withdrawn).toBe(false);
	});
	it('повторное нажатие не отправляет второй отзыв', async () => {
		const run = vi.mocked(apiJson).getMockImplementation()!;
		let finish!: () => void;
		const pending = new Promise<void>((resolve) => {
			finish = resolve;
		});
		vi.mocked(apiJson).mockImplementation(async (...args) => {
			if (args[2]?.method === 'DELETE') await pending;
			return run(...args);
		});
		const target = await open('move');
		await choose(target);
		button(target, 'Новый сервер').click();
		expect(
			vi.mocked(apiJson).mock.calls.filter((call) => call[2]?.method === 'DELETE')
		).toHaveLength(1);
		finish();
		await vi.waitFor(() => expect(replaceState).toHaveBeenCalled());
	});
	it('сохраняет ссылку и выбранный сервер при ошибке проверки ссылки', async () => {
		const run = vi.mocked(apiJson).getMockImplementation()!;
		vi.mocked(apiJson).mockImplementation(async (...args) => {
			if (args[0] && args[1] === '/moves/incoming') throw new ApiError(502, 'source_unreachable');
			return run(...args);
		});
		const target = await open('move');
		await choose(target);
		await vi.waitFor(() => expect(replaceState).toHaveBeenCalled());
		expect((target.querySelector('input') as HTMLInputElement).value).toBe(link);
		expect(target.textContent).toContain('Сервер по ссылке не отвечает');
	});
	for (const kind of ['move', 'archive'] as const) {
		it(`${kind}: сохраняет форму и отзывает прежнюю просьбу до смены`, async () => {
			const target = await open(kind);
			await choose(target);
			await vi.waitFor(() => expect(replaceState).toHaveBeenCalled());
			expect(withdrawn).toBe(true);
			expect(target.textContent).toContain('Новый сервер');
			if (kind === 'move')
				expect((target.querySelector('input') as HTMLInputElement).value).toBe(link);
			else {
				expect(loadArchive).toHaveBeenCalledTimes(1);
				expect(target.textContent).toContain('Семья');
				expect(target.querySelector<HTMLButtonElement>('[role=switch]')?.disabled).toBe(true);
			}
			const writes = vi
				.mocked(apiJson)
				.mock.calls.filter((call) => ['POST', 'DELETE'].includes(call[2]?.method ?? ''));
			const withdrawalIndex = writes.findIndex((call) => call[2]?.method === 'DELETE');
			expect(writes[withdrawalIndex].slice(0, 2)).toEqual([
				'',
				'/revive/place_requests/request-old'
			]);
			expect(
				writes.slice(0, withdrawalIndex).some((call) => call[0] === 'https://next.example')
			).toBe(false);
			expect(writes.some((call) => call[1] === '/revive' || call[1].endsWith('/start'))).toBe(
				false
			);
		});
	}
	it('сбой отзыва сохраняет выбор и ссылку, повтор успешен', async () => {
		failWithdrawal = true;
		const target = await open('move');
		await choose(target);
		await vi.waitFor(() =>
			expect(target.textContent).toContain('Не удалось отозвать прежнюю просьбу')
		);
		expect(replaceState).not.toHaveBeenCalled();
		expect(
			vi.mocked(apiJson).mock.calls.some((call) => call[0] && call[2]?.method === 'POST')
		).toBe(false);
		failWithdrawal = false;
		button(target, 'Новый сервер').click();
		await vi.waitFor(() => expect(replaceState).toHaveBeenCalled());
		expect((target.querySelector('input') as HTMLInputElement).value).toBe(link);
	});
	it('не отзывает просьбу другого одноимённого круга', async () => {
		requestKey = 'move:another-circle';
		const target = await open('move');
		await choose(target);
		await vi.waitFor(() => expect(replaceState).toHaveBeenCalled());
		expect(withdrawn).toBe(false);
	});
	it('выбор текущего сервера не отзывает просьбу', async () => {
		const target = await open('move');
		(target.querySelector('button.server-card') as HTMLButtonElement).click();
		await vi.waitFor(() => expect(target.textContent).toContain('Ваши серверы'));
		button(target, 'Прежний сервер').click();
		await vi.waitFor(() => expect(target.textContent).not.toContain('Ваши серверы'));
		expect(withdrawn).toBe(false);
	});
});

describe('revive: «Сервер собирает» на единой карточке задачи (C253)', () => {
	// Файлы загружены, но серверная задача ещё собирает круг — карточка в
	// «Задачах» на «Принять круг» показывает «Сервер собирает» и сама доводится
	// до «Готово», без отдельного экрана состояния и без повторного файла.
	it('после загрузки файлов показывает «Сервер собирает» на карточке и доводит её до «Готово»', async () => {
		vi.mocked(loadArchive).mockResolvedValue({
			...archive,
			owner: undefined,
			blobs: [
				{
					id: 'b1',
					sha256: 'aa',
					size: 5000,
					mime: 'image/jpeg',
					filename: 'a.jpg',
					entry: 'media/b1.jpg'
				}
			],
			bytes: 5000
		} as unknown as LoadedArchive);
		const run = vi.mocked(apiJson).getMockImplementation()!;
		vi.mocked(apiJson).mockImplementation(async (origin, path, init) => {
			// В этом тесте сервер даёт место, чтобы дойти до оживления.
			if (path.startsWith('/revive/room')) {
				return { room_bytes: 8000, fits: true, limit: 'quota' };
			}
			return run(origin, path, init);
		});
		let finishUpload!: (v: Record<string, string>) => void;
		vi.mocked(uploadArchiveFiles).mockReturnValueOnce(
			new Promise((resolve) => (finishUpload = resolve))
		);
		const target = await open('archive');
		await vi.waitFor(() => expect(target.textContent).toContain('Оживить круг'));
		button(target, 'Оживить круг').click();

		// Сразу карточка «Загружаем» на «Принять круг», а не экран «Загружаем круг».
		await vi.waitFor(() => {
			const card = [...target.querySelectorAll('.task-card')].find((el) =>
				el.textContent?.includes('Загружаем')
			);
			expect(card).toBeDefined();
		});

		serverTasks = serverTasks.map((t) => ({ ...t, status: 'collecting', uploaded_bytes: 5000 }));
		finishUpload({ b1: 'server-blob-id' });
		await vi.waitFor(() => {
			const card = [...target.querySelectorAll('.task-card')].find((el) =>
				el.querySelector('.task-pill')?.textContent?.includes('Сервер собирает')
			);
			expect(card).toBeDefined();
			expect(card!.querySelectorAll('button')).toHaveLength(0);
		});
		expect(target.querySelector('.status-card')).toBeNull();
		expect(target.textContent).not.toContain('Загружаем круг');

		serverTasks = serverTasks.map((t) => ({
			...t,
			status: 'done',
			result: {
				circle_id: 'new-circle',
				posts: 3,
				names: 2,
				bytes: 5000,
				verified: true,
				invited: 0,
				not_joined: 0,
				already_here: 0
			}
		}));
		await vi.waitFor(
			() =>
				expect(
					[...target.querySelectorAll('.task-card')].some((el) =>
						el.querySelector('.task-pill')?.textContent?.includes('Готово')
					)
				).toBe(true),
			{ timeout: 6000 }
		);
		expect(openFile).toHaveBeenCalledTimes(1);
		const doneCard = [...target.querySelectorAll('.task-card')].find((el) =>
			el.querySelector('.task-pill')?.textContent?.includes('Готово')
		)!;
		const openCircle = [...doneCard.querySelectorAll('button')].find((b) =>
			b.textContent?.includes('Открыть круг')
		) as HTMLButtonElement;
		openCircle.click();
		expect(goto).toHaveBeenCalledWith('/circles/new-circle');
	});
});
