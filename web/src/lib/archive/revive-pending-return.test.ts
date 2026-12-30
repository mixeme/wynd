import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, unmount } from 'svelte';
import RevivePage from '../../routes/settings/servers/accept/+page.svelte';
import { apiJson } from '$lib/api/client';
import { goto } from '$app/navigation';
import {
	archiveOperationKey,
	loadArchive,
	openFile,
	revivePendingStorageKey,
	revivePendingSummaryFromArchive,
	saveRevivePendingSummary,
	uploadArchiveFiles,
	type LoadedArchive,
	type ReviveRoom,
	type ReviveTask
} from './revive';
import {
	heldReviveSource,
	heldReviveSources,
	liveUploadProgress,
	reviveTaskLists,
	tasksForOrigin
} from './reviveActive.svelte';

vi.mock('$app/navigation', () => ({
	goto: vi.fn(),
	replaceState: vi.fn(),
	afterNavigate: vi.fn(),
	beforeNavigate: vi.fn(),
	pushState: vi.fn()
}));
vi.mock('$app/state', async () => ({
	page: { url: new URL('http://localhost/settings/servers/accept') }
}));
vi.mock('$lib/api/client', async (original) => ({
	...(await original<typeof import('$lib/api/client')>()),
	apiJson: vi.fn()
}));
vi.mock('$lib/archive/revive', async (original) => ({
	...(await original<typeof import('$lib/archive/revive')>()),
	openFile: vi.fn(),
	loadArchive: vi.fn(),
	uploadArchiveFiles: vi.fn()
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
		{ origin: '', name: 'Сервер', email: 'anya@example.org', account_id: 'a1' }
	])
}));

const GB = 1024 ** 3;

const archive = {
	manifest: {
		circle_name: 'Семья',
		server: 'https://home.example.org',
		snapshot_at: '2026-11-02T12:00:00Z'
	},
	tables: { circles: { columns: ['id'], rows: [['source-circle']] } },
	posts: 3,
	members: 2,
	circleBytes: 3 * GB,
	bytes: 3 * GB,
	circleColor: 'terracotta',
	emails: ['anya@example.org'],
	people: ['Аня']
} as unknown as LoadedArchive;

let serverRequest: NonNullable<ReviveRoom['request']> | undefined;
let serverMove: Record<string, unknown> | null = null;
let serverReviveTasks: ReviveTask[] = [];
let roomBytes = GB;
let dispose: (() => Promise<void>) | undefined;

function clearModuleState() {
	for (const k of Object.keys(reviveTaskLists)) delete reviveTaskLists[k];
	for (const k of Object.keys(liveUploadProgress)) delete liveUploadProgress[k];
	for (const k of Object.keys(heldReviveSources)) delete heldReviveSources[k];
	delete (window as unknown as { __wyndReviveBackground?: boolean }).__wyndReviveBackground;
}

function requestBody(init?: RequestInit): {
	bytes: number;
	circle_name: string;
	operation_key?: string;
} {
	return JSON.parse(String(init?.body ?? '{}')) as {
		bytes: number;
		circle_name: string;
		operation_key?: string;
	};
}

beforeEach(() => {
	localStorage.clear();
	clearModuleState();
	vi.mocked(apiJson).mockReset();
	vi.mocked(goto).mockClear();
	vi.mocked(uploadArchiveFiles).mockReset();
	// По умолчанию заливка висит незавершённой — тесты карточек не ждут её.
	vi.mocked(uploadArchiveFiles).mockReturnValue(new Promise(() => {}));
	vi.mocked(openFile)
		.mockReset()
		.mockResolvedValue({ encrypted: false, src: {} } as never);
	vi.mocked(loadArchive).mockReset().mockResolvedValue(archive);
	serverRequest = undefined;
	serverMove = null;
	serverReviveTasks = [];
	roomBytes = GB;
	vi.mocked(apiJson).mockImplementation(async (_origin, path, init) => {
		if (path === '/moves/incoming') return { move: serverMove };
		if (path === '/revive/tasks' && init?.method === 'POST') {
			const body = JSON.parse(String(init.body)) as {
				circle_name: string;
				circle_color?: string;
				total_bytes: number;
			};
			const task: ReviveTask = {
				id: `rt-bg-${serverReviveTasks.length + 1}`,
				status: 'uploading',
				circle_name: body.circle_name,
				circle_color: body.circle_color,
				total_bytes: body.total_bytes,
				uploaded_bytes: 0,
				created_at: '2026-12-30T00:00:00Z'
			};
			serverReviveTasks = [...serverReviveTasks, task];
			return task;
		}
		if (path === '/revive/tasks') return { tasks: serverReviveTasks.map((t) => ({ ...t })) };
		if (path.startsWith('/revive/tasks/') && path.endsWith('/start')) {
			const id = path.slice('/revive/tasks/'.length, -'/start'.length);
			const existing = serverReviveTasks.find((t) => t.id === id);
			const updated: ReviveTask = {
				...(existing ?? {
					id,
					circle_name: 'Семья',
					total_bytes: 3 * GB,
					uploaded_bytes: 3 * GB,
					created_at: '2026-12-30T00:00:00Z'
				}),
				status: 'collecting',
				uploaded_bytes: 3 * GB
			};
			serverReviveTasks = serverReviveTasks.map((t) => (t.id === id ? updated : t));
			return updated;
		}
		if (path === '/revive/place_request' && init?.method === 'POST') {
			const body = requestBody(init);
			serverRequest = {
				id: serverRequest?.id ?? 'req-c253',
				status: 'pending',
				requested_bytes: body.bytes,
				circle_name: body.circle_name,
				operation_key: body.operation_key ?? serverRequest?.operation_key,
				created_at: serverRequest?.created_at ?? '2026-12-26T09:41:00Z'
			};
			return { id: serverRequest.id, status: 'pending' };
		}
		if (path.startsWith('/revive/room')) {
			return {
				room_bytes: roomBytes,
				fits: roomBytes >= 3 * GB,
				limit: 'quota',
				...(serverRequest ? { request: serverRequest } : {})
			};
		}
		if (path === '/revive/invitable') return { invitable: 0 };
		throw new Error(`Unexpected request ${path}`);
	});
});

afterEach(async () => {
	await dispose?.();
	dispose = undefined;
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

async function unmountPage() {
	await dispose?.();
	dispose = undefined;
}

function cardByText(target: HTMLElement, text: string): HTMLElement | undefined {
	return [...target.querySelectorAll<HTMLElement>('.task-card')].find((el) =>
		el.textContent?.includes(text)
	);
}

function cardButton(card: HTMLElement, label: string): HTMLButtonElement {
	return [...card.querySelectorAll('button')].find((b) =>
		b.textContent?.trim().includes(label)
	) as HTMLButtonElement;
}

function textButton(target: HTMLElement, text: string): HTMLButtonElement {
	return [...target.querySelectorAll('button')].find((el) => el.textContent?.trim() === text)!;
}

async function pickArchive(target: HTMLElement) {
	const field = target.querySelector('input[type=file]') as HTMLInputElement;
	Object.defineProperty(field, 'files', {
		value: [new File(['archive'], 'family.wynd')],
		configurable: true
	});
	field.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('C253: все состояния задачи рисуются на одной карточке в «Задачах»', () => {
	it('«Попросить место» сразу возвращает на «Принять круг» с карточкой «Место попросили» (без 7.31 и без кнопки открытия)', async () => {
		const target = await mountPage();
		await pickArchive(target);
		await vi.waitFor(() => expect(target.textContent).toContain('Круг сюда не помещается'));
		textButton(target, 'Попросить место').click();

		await vi.waitFor(() => expect(cardByText(target, 'Место попросили')).toBeDefined());
		const card = cardByText(target, 'Место попросили')!;
		// Это секция «Задачи» на «Принять круг», а не отдельный экран просьбы.
		expect(target.textContent).toContain('Задачи');
		expect(target.querySelectorAll('.row2').length).toBeGreaterThan(0);
		for (const row of target.querySelectorAll('.row2')) {
			expect(row.textContent).not.toContain('Место попросили');
		}
		expect(target.querySelector('.status-card')).toBeNull();
		expect(card.querySelector('.task-pill')?.textContent).toContain('Место попросили');
		expect(card.textContent).toContain('Семья');
		// Ожидание — живая карточка без кнопок действия и без «Открыть задачу».
		expect(card.querySelectorAll('button')).toHaveLength(0);
		expect(card.querySelector('.task-foot')).toBeNull();
		expect(card.querySelector('.task-extra')).toBeNull();
		expect(localStorage.length).toBe(1);
	});

	it('при новом заходе находит серверную просьбу сразу карточкой, без чтения .wynd и без localStorage', async () => {
		serverRequest = {
			id: 'req-c253',
			status: 'pending',
			requested_bytes: 3 * GB,
			circle_name: 'Семья',
			created_at: '2026-12-26T09:41:00Z'
		};
		const target = await mountPage();
		await vi.waitFor(() => expect(cardByText(target, 'Место попросили')).toBeDefined());
		expect(cardByText(target, 'Место попросили')!.textContent).toContain('Семья');
		expect(openFile).not.toHaveBeenCalled();
		expect(loadArchive).not.toHaveBeenCalled();
	});

	it('после перезапуска (без архива в памяти) «Место дали» честно оставляет запасную кнопку «Выбрать архив»', async () => {
		serverRequest = {
			id: 'req-c253',
			status: 'pending',
			requested_bytes: 3 * GB,
			circle_name: 'Семья',
			created_at: '2026-12-26T09:41:00Z'
		};
		const target = await mountPage();
		await vi.waitFor(() => expect(cardByText(target, 'Место попросили')).toBeDefined());

		// Администратор дал место, страница не перезагружается — срабатывает опрос раз в 3 с.
		serverRequest = { ...serverRequest, status: 'approved' };
		await vi.waitFor(() => expect(cardByText(target, 'Место дали')).toBeDefined(), {
			timeout: 6000
		});
		const card = cardByText(target, 'Место дали')!;
		expect(cardByText(target, 'Место попросили')).toBeUndefined();
		expect(card.querySelector('.task-pill')?.classList.contains('task-pill-done')).toBe(true);
		expect(card.textContent).toContain('Приложение перезапускали');
		const button = cardButton(card, 'Выбрать архив');
		expect(button.closest('.task-foot')).not.toBeNull();
		expect(openFile).not.toHaveBeenCalled();
	});

	it('при отказе карточка «В месте отказали» показывает SizeField и кнопку «Попросить ещё раз» прямо в себе', async () => {
		serverRequest = {
			id: 'req-c253',
			status: 'rejected',
			requested_bytes: 3 * GB,
			circle_name: 'Семья',
			operation_key: archiveOperationKey(archive),
			created_at: '2026-12-26T09:41:00Z',
			resolved_at: '2026-12-27T10:00:00Z'
		};
		saveRevivePendingSummary(
			revivePendingStorageKey('', 'a1'),
			revivePendingSummaryFromArchive('req-c253', archive)
		);
		const target = await mountPage();
		await vi.waitFor(() => expect(cardByText(target, 'В месте отказали')).toBeDefined());
		const card = cardByText(target, 'В месте отказали')!;
		expect(card.querySelector('.task-pill')?.classList.contains('task-pill-bad')).toBe(true);
		expect(card.querySelector('.task-extra input')).not.toBeNull();
		expect(card.querySelector('.task-extra')?.textContent).toContain('Сколько попросить');
		expect(cardByText(target, 'Место попросили')).toBeUndefined();

		cardButton(card, 'Попросить ещё раз').click();
		await vi.waitFor(() => expect(cardByText(target, 'Место попросили')).toBeDefined());
		const updated = cardByText(target, 'Место попросили')!;
		expect(updated.querySelector('input')).toBeNull();
		expect(updated.querySelectorAll('button')).toHaveLength(0);
		const posts = vi
			.mocked(apiJson)
			.mock.calls.filter((c) => c[1] === '/revive/place_request' && c[2]?.method === 'POST');
		expect(posts).toHaveLength(1);
	});

	it('не дублирует задачу оживления карточкой просьбы того же круга ни во время работы, ни в «Готово»', async () => {
		serverRequest = {
			id: 'req-same',
			status: 'approved',
			requested_bytes: 3 * GB,
			circle_name: 'Семья',
			created_at: '2026-12-26T09:41:00Z'
		};
		serverReviveTasks = [
			{
				id: 'rt-same',
				status: 'uploading',
				circle_name: 'Семья',
				total_bytes: 3 * GB,
				uploaded_bytes: 1 * GB,
				created_at: '2026-12-30T00:00:00Z'
			}
		];
		liveUploadProgress['rt-same'] = { uploaded: 1.5 * GB, total: 3 * GB };
		const target = await mountPage();
		await vi.waitFor(() => expect(cardByText(target, 'Загружаем')).toBeDefined());
		expect(target.querySelectorAll('.task-card')).toHaveLength(1);
		const card = cardByText(target, 'Загружаем')!;
		expect(card.textContent).not.toContain('Место дали');
		expect(card.querySelector('.meter u')).not.toBeNull();
		// Идёт загрузка в открытом приложении — выбирать файл заново не нужно, кнопок нет.
		expect(card.querySelectorAll('button')).toHaveLength(0);

		// Серверная просьба в ответе /room ещё approved, но задача уже готова:
		// карточка «Место дали» не должна всплывать рядом с «Готово».
		serverReviveTasks = [
			{
				...serverReviveTasks[0],
				status: 'done',
				uploaded_bytes: 3 * GB,
				result: {
					circle_id: 'c-done',
					posts: 3,
					names: 2,
					bytes: 3 * GB,
					verified: true,
					invited: 0,
					not_joined: 0,
					already_here: 0
				}
			}
		];
		await vi.waitFor(() => expect(cardByText(target, 'Готово')).toBeDefined(), {
			timeout: 6000
		});
		expect(target.querySelectorAll('.task-card')).toHaveLength(1);
		expect(cardByText(target, 'Место дали')).toBeUndefined();
	});

	it('задача uploading без живой заливки модуля показывает «Загрузка приостановлена» и «Выбрать файл и продолжить»', async () => {
		serverReviveTasks = [
			{
				id: 'rt-stall',
				status: 'uploading',
				circle_name: 'Семья',
				total_bytes: 3 * GB,
				uploaded_bytes: GB,
				created_at: '2026-12-30T00:00:00Z'
			}
		];
		const target = await mountPage();
		await vi.waitFor(() => expect(cardByText(target, 'Загрузка приостановлена')).toBeDefined());
		const card = cardByText(target, 'Загрузка приостановлена')!;
		expect(card.textContent).toContain('Приложение перезапускали');
		expect(cardButton(card, 'Выбрать файл и продолжить')).toBeDefined();
	});

	it('задача failed показывает «Не удалось» и кнопку повтора на карточке', async () => {
		serverReviveTasks = [
			{
				id: 'rt-fail',
				status: 'failed',
				circle_name: 'Семья',
				total_bytes: 3 * GB,
				uploaded_bytes: 3 * GB,
				created_at: '2026-12-30T00:00:00Z',
				error: 'контрольная сумма'
			}
		];
		const target = await mountPage();
		await vi.waitFor(() => expect(cardByText(target, 'Не удалось')).toBeDefined());
		const card = cardByText(target, 'Не удалось')!;
		expect(cardButton(card, 'Выбрать файл и повторить')).toBeDefined();
	});

	it('показывает параллельно идущий перенос, ожидающую просьбу архива и сборку тремя карточками одного вида', async () => {
		serverMove = {
			id: 'm-1',
			status: 'pulling',
			source_url: 'https://old.example.org',
			expires_at: '2026-12-31T12:00:00Z',
			pulled_bytes: 3000,
			circle: { name: 'Дача', color: 'teal', posts: 10, members: 4, bytes: 6000 }
		};
		serverRequest = {
			id: 'req-2',
			status: 'pending',
			requested_bytes: 3 * GB,
			circle_name: 'Книги',
			operation_key: 'archive:other',
			created_at: '2026-12-26T09:41:00Z'
		};
		serverReviveTasks = [
			{
				id: 'rt-col-2',
				status: 'collecting',
				circle_name: 'Работа',
				total_bytes: GB,
				uploaded_bytes: GB,
				created_at: '2026-12-30T00:00:00Z'
			}
		];
		const target = await mountPage();
		await vi.waitFor(() => expect(target.querySelectorAll('.task-card')).toHaveLength(3));
		const cards = [...target.querySelectorAll<HTMLElement>('.task-card')];
		expect(cards[0].textContent).toContain('Перенос с другого сервера');
		expect(cards[0].textContent).toContain('Дача');
		expect(cards[0].querySelector('.meter u')).not.toBeNull();
		expect(cardButton(cards[0], 'Открыть перенос')).toBeDefined();
		expect(cards[1].textContent).toContain('Место попросили');
		expect(cards[1].querySelectorAll('button')).toHaveLength(0);
		expect(cards[2].textContent).toContain('Сервер собирает');
		expect(cards[2].querySelectorAll('button')).toHaveLength(0);

		cardButton(cards[0], 'Открыть перенос').click();
		expect(vi.mocked(goto).mock.calls.at(-1)?.[0]).toContain('/settings/servers/accept/move');
	});

	it('не дублирует просьбу места переноса отдельной карточкой оживления', async () => {
		serverRequest = {
			id: 'req-move',
			status: 'pending',
			requested_bytes: 3 * GB,
			circle_name: 'Семья',
			operation_key: 'move:source-circle',
			created_at: '2026-12-26T09:41:00Z'
		};
		serverMove = {
			id: 'm-draft',
			status: 'draft',
			operation_key: 'move:source-circle',
			source_url: 'https://old.example.org',
			expires_at: '2026-12-31T12:00:00Z',
			link_alive: true,
			fits: false,
			request: serverRequest,
			pulled_bytes: 0,
			circle: { name: 'Семья', color: 'terracotta', posts: 3, members: 2, bytes: 3 * GB }
		};
		const target = await mountPage();
		await vi.waitFor(() => expect(target.querySelectorAll('.task-card')).toHaveLength(1));
		expect(target.querySelector('.task-card')?.textContent).toContain('Перенос с другого сервера');
	});
});

describe('C253: одобрение места автозапускает загрузку уже выбранного архива, «Готово» сохраняет итог (7.33/7.34)', () => {
	it('после «Попросить место» при одобрении администратором заливка стартует сама, без повторного выбора и чтения файла', async () => {
		const target = await mountPage();
		await pickArchive(target);
		await vi.waitFor(() => expect(target.textContent).toContain('Круг сюда не помещается'));
		textButton(target, 'Попросить место').click();
		await vi.waitFor(() => expect(cardByText(target, 'Место попросили')).toBeDefined());
		expect(heldReviveSource('')).toBeDefined();
		expect(cardByText(target, 'Место попросили')!.textContent).toContain(
			'файл выбирать заново не нужно'
		);

		// Администратор дал место: человек ничего не нажимает — опрос сам запускает заливку.
		roomBytes = 10 * GB;
		serverRequest = { ...serverRequest!, status: 'approved' };
		await vi.waitFor(() => expect(cardByText(target, 'Загружаем')).toBeDefined(), {
			timeout: 6000
		});
		expect(openFile).toHaveBeenCalledTimes(1);
		expect(loadArchive).toHaveBeenCalledTimes(1);
		expect(heldReviveSource('')).toBeUndefined();
		expect(cardByText(target, 'Место дали')).toBeUndefined();
		expect(vi.mocked(uploadArchiveFiles)).toHaveBeenCalledTimes(1);

		// Следующий тик опроса не создаёт вторую задачу по той же одобренной просьбе.
		await new Promise((r) => setTimeout(r, 3300));
		const created = vi
			.mocked(apiJson)
			.mock.calls.filter((c) => c[1] === '/revive/tasks' && c[2]?.method === 'POST');
		expect(created).toHaveLength(1);
	}, 15000);

	it('карточка «Готово» содержит всё с прежнего экрана «Круг на месте»: сверку с именами, варианты приглашений и напоминание', async () => {
		serverReviveTasks = [
			{
				id: 'rt-done-1',
				status: 'done',
				circle_name: 'Семья',
				circle_color: 'terracotta',
				total_bytes: 3 * GB,
				uploaded_bytes: 3 * GB,
				created_at: '2026-12-30T00:00:00Z',
				result: {
					circle_id: 'c-done-1',
					posts: 248,
					names: 2,
					bytes: 3 * GB,
					verified: true,
					invited: 0,
					not_joined: 3,
					already_here: 0
				}
			}
		];
		const target = await mountPage();
		await vi.waitFor(() => expect(cardByText(target, 'Готово')).toBeDefined());
		const card = cardByText(target, 'Готово')!;
		// Никакого отдельного экрана итога: всё на карточке в секции «Задачи».
		expect(target.querySelector('.status-card')).toBeNull();
		expect(card.textContent).toContain(
			'248 записей, 2 имени, 3,0 ГБ — сверено с файлом архива, ничего не потерялось.'
		);
		expect(card.textContent).toContain('Приглашения не отправлены');
		expect(card.textContent).toContain('позвать можно сейчас или позже — в участниках круга');
		expect(card.textContent).toContain('Кто войдёт сюда той же почтой, попадёт в своё имя.');
		expect(cardButton(card, 'Открыть круг')).toBeDefined();
		// Дверь к «Позвать всех письмом» (6.6) сохранена: строка ведёт в участников круга.
		cardButton(card, 'Приглашения не отправлены').click();
		expect(goto).toHaveBeenCalledWith(
			expect.stringMatching(/^\/circles\/c-done-1\/settings\/members\?back=/)
		);
	});

	it('карточка «Готово»: при отправленных приглашениях показывает число, а когда все уже здесь — строку без напоминания', async () => {
		serverReviveTasks = [
			{
				id: 'rt-done-inv',
				status: 'done',
				circle_name: 'Семья',
				circle_color: 'terracotta',
				total_bytes: 3 * GB,
				uploaded_bytes: 3 * GB,
				created_at: '2026-12-30T00:00:00Z',
				result: {
					circle_id: 'c-inv',
					posts: 10,
					names: 4,
					bytes: 3 * GB,
					verified: true,
					invited: 4,
					not_joined: 1,
					already_here: 0
				}
			}
		];
		const target = await mountPage();
		await vi.waitFor(() => expect(cardByText(target, 'Готово')).toBeDefined());
		const card = cardByText(target, 'Готово')!;
		expect(card.textContent).toContain('Приглашения отправлены');
		expect(card.querySelector('.val')?.textContent?.trim()).toBe('4');
		expect(card.textContent).toContain('Кто войдёт сюда той же почтой, попадёт в своё имя.');

		// Все остальные уже на сервере (7.33 / C51).
		serverReviveTasks = [
			{
				...serverReviveTasks[0],
				result: { ...serverReviveTasks[0].result!, invited: 0, not_joined: 0, already_here: 3 }
			}
		];
		await vi.waitFor(
			() => expect(cardByText(target, 'Готово')!.textContent).toContain('Все уже на этом сервере'),
			{ timeout: 6000 }
		);
		const updated = cardByText(target, 'Готово')!;
		expect(updated.textContent).toContain('круг уже в их списке кругов — письма не нужны');
		expect(updated.textContent).not.toContain('Приглашения не отправлены');
		expect(updated.textContent).not.toContain('Кто войдёт сюда той же почтой');
		expect(cardButton(updated, 'Открыть круг')).toBeDefined();
	});
});

describe('C253: подпись «Загружаем» разная с фоновой загрузкой и без неё (решение владельца 30.12)', () => {
	it('с фоновой загрузкой говорит «Приложение можно закрыть», без фона — не закрывать приложение', async () => {
		serverReviveTasks = [
			{
				id: 'rt-up-bg',
				status: 'uploading',
				circle_name: 'Семья',
				total_bytes: 3 * GB,
				uploaded_bytes: GB,
				created_at: '2026-12-30T00:00:00Z'
			}
		];
		liveUploadProgress['rt-up-bg'] = { uploaded: GB, total: 3 * GB };

		// Без фоновой загрузки (PWA/браузер, Android до нативного воркера).
		let target = await mountPage();
		await vi.waitFor(() => expect(cardByText(target, 'Загружаем')).toBeDefined());
		expect(cardByText(target, 'Загружаем')!.textContent).toContain(
			'Можно перейти на другой экран, но не закрывайте приложение — загрузка прервётся.'
		);
		expect(cardByText(target, 'Загружаем')!.textContent).not.toContain('Приложение можно закрыть');
		await unmountPage();

		// С фоновой загрузкой (нативный загрузчик Android / окно в трее).
		(window as unknown as { __wyndReviveBackground?: boolean }).__wyndReviveBackground = true;
		target = await mountPage();
		await vi.waitFor(() => expect(cardByText(target, 'Загружаем')).toBeDefined());
		expect(cardByText(target, 'Загружаем')!.textContent).toContain(
			'Приложение можно закрыть — загрузка продолжится.'
		);
		expect(cardByText(target, 'Загружаем')!.textContent).not.toContain('не закрывайте приложение');
	});
});

describe('C253: фоновая загрузка и сбор сервером на одной карточке без повторного выбора файла', () => {
	it('заливка продолжается после ухода с экрана, затем карточка сама проходит «Сервер собирает» → «Готово»', async () => {
		roomBytes = 10 * GB;
		const taskId = 'rt-bg-1';
		let progressFn: ((sent: number, total: number) => void) | undefined;
		let finishUpload!: (map: Record<string, string>) => void;
		vi.mocked(uploadArchiveFiles).mockImplementationOnce(
			(_origin, _arc, onProgress) =>
				new Promise((resolve) => {
					progressFn = onProgress;
					finishUpload = resolve;
				})
		);

		const first = await mountPage();
		await pickArchive(first);
		await vi.waitFor(() => expect(first.textContent).toContain('Оживить круг'));
		textButton(first, 'Оживить круг').click();

		// Сразу «Принять круг» с живой карточкой «Загружаем» — отдельного экрана заливки нет.
		await vi.waitFor(() => expect(cardByText(first, 'Загружаем')).toBeDefined());
		expect(vi.mocked(uploadArchiveFiles)).toHaveBeenCalledTimes(1);
		progressFn!(1 * GB, 3 * GB);
		await vi.waitFor(() => expect(cardByText(first, 'Загружаем')!.textContent).toContain('1,0'));
		expect(openFile).toHaveBeenCalledTimes(1);

		// Уход со страницы внутри приложения: компонент размонтирован, но заливка идёт.
		await unmountPage();
		progressFn!(2 * GB, 3 * GB);
		expect(liveUploadProgress[taskId]?.uploaded).toBe(2 * GB);

		// Файлы долились — модуль сам запускает сбор сервером (`/start`).
		finishUpload({ b1: 'server-blob' });
		await vi.waitFor(() =>
			expect(tasksForOrigin('').find((t) => t.id === taskId)?.status).toBe('collecting')
		);
		const startCalls = vi
			.mocked(apiJson)
			.mock.calls.filter((c) => c[1] === `/revive/tasks/${taskId}/start`);
		expect(startCalls).toHaveLength(1);

		// Возвращаемся на «Принять круг»: файл заново не выбирали, карточка уже «Сервер собирает».
		const second = await mountPage();
		await vi.waitFor(() => expect(cardByText(second, 'Сервер собирает')).toBeDefined());
		expect(openFile).toHaveBeenCalledTimes(1);
		expect(loadArchive).toHaveBeenCalledTimes(1);
		expect(cardByText(second, 'Сервер собирает')!.querySelectorAll('button')).toHaveLength(0);
		expect(second.querySelector('.status-card')).toBeNull();

		// Сервер закончил сборку — карточка сама становится «Готово» с «Открыть круг».
		serverReviveTasks = serverReviveTasks.map((t) =>
			t.id === taskId
				? {
						...t,
						status: 'done',
						result: {
							circle_id: 'new-circle',
							posts: 248,
							names: 2,
							bytes: 3 * GB,
							verified: true,
							invited: 0,
							not_joined: 0,
							already_here: 0
						}
					}
				: t
		);
		await vi.waitFor(() => expect(cardByText(second, 'Готово')).toBeDefined(), { timeout: 7000 });
		const doneCard = cardByText(second, 'Готово')!;
		expect(doneCard.querySelector('.task-pill')?.classList.contains('task-pill-done')).toBe(true);
		cardButton(doneCard, 'Открыть круг').click();
		expect(goto).toHaveBeenCalledWith('/circles/new-circle');
	});
});
