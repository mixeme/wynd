import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, unmount } from 'svelte';
import RevivePage from '../../routes/settings/servers/accept/+page.svelte';
import { apiJson } from '$lib/api/client';
import { goto, replaceState } from '$app/navigation';
import {
	loadArchive,
	openFile,
	type LoadedArchive,
	type ReviveRoom,
	type ReviveTask
} from './revive';
import { readRevivePendingSummary } from './revive';

vi.mock('$app/navigation', () => ({
	goto: vi.fn(),
	replaceState: vi.fn(),
	afterNavigate: vi.fn(),
	beforeNavigate: vi.fn()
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
	loadArchive: vi.fn()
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

const archive = {
	manifest: {
		circle_name: 'Семья',
		server: 'https://home.example.org',
		snapshot_at: '2026-11-02T12:00:00Z'
	},
	tables: { circles: { columns: ['id'], rows: [['source-circle']] } },
	posts: 3,
	members: 2,
	circleBytes: 5000,
	circleColor: 'terracotta',
	emails: ['anya@example.org'],
	people: ['Аня']
} as unknown as LoadedArchive;

let serverRequest: NonNullable<ReviveRoom['request']> | undefined;
let serverMove: Record<string, unknown> | null = null;
let serverReviveTasks: ReviveTask[] = [];
let dispose: (() => Promise<void>) | undefined;

beforeEach(() => {
	localStorage.clear();
	vi.mocked(apiJson).mockReset();
	vi.mocked(replaceState).mockClear();
	vi.mocked(goto).mockClear();
	vi.mocked(openFile)
		.mockReset()
		.mockResolvedValue({ encrypted: false, src: {} } as never);
	vi.mocked(loadArchive).mockReset().mockResolvedValue(archive);
	serverRequest = undefined;
	serverMove = null;
	serverReviveTasks = [];
	vi.mocked(apiJson).mockImplementation(async (_origin, path, init) => {
		if (path === '/moves/incoming') return { move: serverMove };
		if (path === '/revive/tasks') return { tasks: serverReviveTasks };
		if (path === '/revive/place_request' && init?.method === 'POST') {
			const body = JSON.parse(String(init.body)) as {
				bytes: number;
				circle_name: string;
				operation_key?: string;
			};
			serverRequest = {
				id: 'req-c253',
				status: 'pending',
				requested_bytes: body.bytes,
				circle_name: body.circle_name,
				operation_key: body.operation_key,
				created_at: '2026-12-26T09:41:00Z'
			};
			return { id: serverRequest.id, status: 'pending' };
		}
		if (path.startsWith('/revive/room')) {
			const bytes = Number(new URL(path, 'http://local').searchParams.get('bytes') || 0);
			return {
				room_bytes: 1000,
				fits: bytes <= 1000,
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

function entryCard(
	target: HTMLElement,
	buttonText = 'Открыть задачу'
): HTMLButtonElement | undefined {
	const card = [...target.querySelectorAll('.task-card')].find((el) =>
		el.querySelector('button.task-btn')?.textContent?.includes(buttonText)
	);
	return card?.querySelector('button.task-btn') as HTMLButtonElement | undefined;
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

describe('C253: возврат на «Место попросили» без повторного выбора файла', () => {
	it('после ухода с 7.31 открывает просьбу карточкой задачи без чтения .wynd заново', async () => {
		const first = await mountPage();
		expect(entryCard(first)).toBeUndefined();
		await pickArchive(first);
		await vi.waitFor(() => expect(first.textContent).toContain('Круг сюда не помещается'));
		textButton(first, 'Попросить место').click();
		await vi.waitFor(() =>
			expect(first.querySelector('.status-card-title')?.textContent).toBe('Место попросили')
		);
		expect(localStorage.length).toBe(1);

		// Полный уход со страницы и новый заход — выбор файла не выполняется.
		await dispose!();
		dispose = undefined;
		vi.mocked(openFile).mockClear();
		vi.mocked(loadArchive).mockClear();

		const second = await mountPage();
		await vi.waitFor(() => expect(entryCard(second)).toBeDefined());
		expect(second.querySelector('.task-card')?.textContent).toContain('Оживление из архива');
		entryCard(second)!.click();
		await vi.waitFor(() =>
			expect(second.querySelector('.status-card-title')?.textContent).toBe('Место попросили')
		);
		expect(second.textContent).toContain('Семья');
		expect(second.textContent).toContain('3 записи');
		expect(second.textContent).toContain('в «Задачах»');
		expect(openFile).not.toHaveBeenCalled();
		expect(loadArchive).not.toHaveBeenCalled();
		expect(vi.mocked(replaceState).mock.calls.at(-1)?.[0].toString()).toContain('pending=req-c253');
	});

	it('находит просьбу на сервере, даже если на этом устройстве нет локального описания архива', async () => {
		const first = await mountPage();
		await pickArchive(first);
		await vi.waitFor(() => expect(first.textContent).toContain('Круг сюда не помещается'));
		textButton(first, 'Попросить место').click();
		await vi.waitFor(() =>
			expect(first.querySelector('.status-card-title')?.textContent).toBe('Место попросили')
		);
		await dispose!();
		dispose = undefined;
		localStorage.clear();
		vi.mocked(openFile).mockClear();

		const second = await mountPage();
		await vi.waitFor(() => expect(entryCard(second)).toBeDefined());
		entryCard(second)!.click();
		await vi.waitFor(() =>
			expect(second.querySelector('.status-card-title')?.textContent).toBe('Место попросили')
		);
		expect(second.textContent).toContain('Семья');
		expect(second.textContent).toContain('просьба на');
		expect(openFile).not.toHaveBeenCalled();
	});

	it('если администратор ответил между отрисовкой карточки и нажатием, не открывает зависшую 7.31', async () => {
		const first = await mountPage();
		await pickArchive(first);
		await vi.waitFor(() => expect(first.textContent).toContain('Круг сюда не помещается'));
		textButton(first, 'Попросить место').click();
		await vi.waitFor(() =>
			expect(first.querySelector('.status-card-title')?.textContent).toBe('Место попросили')
		);
		await dispose!();
		dispose = undefined;

		const second = await mountPage();
		await vi.waitFor(() => expect(entryCard(second)).toBeDefined());
		// Ответ администратора пришёл, когда карточка уже нарисована.
		serverRequest = { ...serverRequest!, status: 'approved' };
		entryCard(second)!.click();
		await vi.waitFor(() => expect(entryCard(second)).toBeUndefined());
		expect(second.querySelector('.status-card')).toBeNull();
		expect(readRevivePendingSummary('wynd:revive-pending:a1:')).toBeUndefined();
	});

	it('показывает параллельно идущий перенос и ожидающую просьбу по архиву двумя карточками', async () => {
		serverMove = {
			id: 'm-1',
			status: 'pulling',
			source_url: 'https://old.example.org',
			expires_at: '2026-12-31T12:00:00Z',
			pulled_bytes: 3000,
			circle: { name: 'Дача', color: 'teal', posts: 10, members: 4, bytes: 6000 }
		};
		serverRequest = {
			id: 'req-c253',
			status: 'pending',
			requested_bytes: 5000,
			circle_name: 'Семья',
			operation_key: 'archive:other',
			created_at: '2026-12-26T09:41:00Z'
		};
		const target = await mountPage();
		await vi.waitFor(() => expect(target.querySelectorAll('.task-card').length).toBe(2));
		expect(target.textContent).toContain('Задачи');
		const cards = [...target.querySelectorAll('.task-card')];
		expect(cards[0].textContent).toContain('Перенос с другого сервера');
		expect(cards[0].textContent).toContain('Дача');
		expect(cards[0].querySelector('.meter u')).not.toBeNull();
		expect(cards[1].textContent).toContain('Оживление из архива');
		expect(cards[1].textContent).toContain('Семья');

		entryCard(target, 'Открыть задачу')!.click();
		expect(vi.mocked(goto).mock.calls.at(-1)?.[0]).toContain('/settings/servers/accept/move');

		const reqBtn = [...target.querySelectorAll('.task-card')][1]?.querySelector(
			'button.task-btn'
		) as HTMLButtonElement;
		expect(reqBtn).toBeDefined();
		reqBtn.click();
		await vi.waitFor(() =>
			expect(target.querySelector('.status-card-title')?.textContent).toBe('Место попросили')
		);
	});

	it('не дублирует просьбу места переноса отдельной карточкой оживления', async () => {
		serverRequest = {
			id: 'req-move',
			status: 'pending',
			requested_bytes: 5000,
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
			circle: { name: 'Семья', color: 'terracotta', posts: 3, members: 2, bytes: 5000 }
		};
		const target = await mountPage();
		await vi.waitFor(() => expect(target.querySelectorAll('.task-card').length).toBe(1));
		expect(target.querySelector('.task-card')?.textContent).toContain('Перенос с другого сервера');
		expect(entryCard(target, 'Открыть задачу')).toBeDefined();
		expect(target.querySelectorAll('.task-card').length).toBe(1);
	});
});

describe('C253: задачи загрузки архива и сборки круга сервером', () => {
	it('карточка незавершённой загрузки открывает шаг продолжения с уже залитым объёмом', async () => {
		serverReviveTasks = [
			{
				id: 'rt-up',
				status: 'uploading',
				circle_name: 'Семья',
				circle_color: 'terracotta',
				total_bytes: 3 * 1024 ** 3,
				uploaded_bytes: 1.5 * 1024 ** 3,
				created_at: '2026-12-29T18:00:00Z'
			}
		];
		const target = await mountPage();
		await vi.waitFor(() => expect(target.querySelectorAll('.task-card').length).toBe(1));
		const card = target.querySelector('.task-card')!;
		expect(card.textContent).toContain('Загружаем');
		expect(card.textContent).toContain('1,5');
		expect(card.querySelector('.meter u')).not.toBeNull();
		(card.querySelector('button.task-btn') as HTMLButtonElement).click();
		await vi.waitFor(() => expect(target.textContent).toContain('Выбрать файл и продолжить'));
		expect(target.textContent).toContain('Загрузка архива');
		expect(target.textContent).toContain('3,0 ГБ');
		expect(openFile).not.toHaveBeenCalled();
	});

	it('карточка сбора сервером открывает «Сервер собирает круг» и доводит до «Круг на месте»', async () => {
		serverReviveTasks = [
			{
				id: 'rt-col',
				status: 'collecting',
				circle_name: 'Семья',
				circle_color: 'terracotta',
				total_bytes: 3 * 1024 ** 3,
				uploaded_bytes: 3 * 1024 ** 3,
				created_at: '2026-12-29T18:00:00Z'
			}
		];
		const target = await mountPage();
		await vi.waitFor(() => expect(target.querySelectorAll('.task-card').length).toBe(1));
		expect(target.querySelector('.task-card')!.textContent).toContain('Сервер собирает');
		(target.querySelector('.task-card button.task-btn') as HTMLButtonElement).click();
		await vi.waitFor(() =>
			expect(target.querySelector('.status-card-title')?.textContent).toBe('Сервер собирает круг')
		);
		expect(openFile).not.toHaveBeenCalled();

		serverReviveTasks = [
			{
				...serverReviveTasks[0],
				status: 'done',
				result: {
					circle_id: 'new-circle',
					posts: 12,
					names: 2,
					bytes: 3 * 1024 ** 3,
					verified: true,
					invited: 1,
					not_joined: 0,
					already_here: 0
				}
			}
		];
		await vi.waitFor(
			() => expect(target.querySelector('.status-card-title')?.textContent).toBe('Круг на месте'),
			{ timeout: 5000 }
		);
	});
});
