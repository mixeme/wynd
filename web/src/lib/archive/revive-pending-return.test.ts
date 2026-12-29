import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, unmount } from 'svelte';
import RevivePage from '../../routes/settings/servers/accept/+page.svelte';
import { apiJson } from '$lib/api/client';
import { replaceState } from '$app/navigation';
import { loadArchive, openFile, type LoadedArchive, type ReviveRoom } from './revive';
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
let dispose: (() => Promise<void>) | undefined;

beforeEach(() => {
	localStorage.clear();
	vi.mocked(apiJson).mockReset();
	vi.mocked(replaceState).mockClear();
	vi.mocked(openFile)
		.mockReset()
		.mockResolvedValue({ encrypted: false, src: {} } as never);
	vi.mocked(loadArchive).mockReset().mockResolvedValue(archive);
	serverRequest = undefined;
	vi.mocked(apiJson).mockImplementation(async (_origin, path, init) => {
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

function entryRow(target: HTMLElement): HTMLButtonElement | undefined {
	return [...target.querySelectorAll('button')].find(
		(el) => el.classList.contains('row2') && el.textContent?.includes('Место попросили')
	) as HTMLButtonElement | undefined;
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
	it('после ухода с 7.31 открывает просьбу с «Принять круг» без чтения .wynd заново', async () => {
		const first = await mountPage();
		expect(entryRow(first)).toBeUndefined();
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
		await vi.waitFor(() => expect(entryRow(second)).toBeDefined());
		entryRow(second)!.click();
		await vi.waitFor(() =>
			expect(second.querySelector('.status-card-title')?.textContent).toBe('Место попросили')
		);
		expect(second.textContent).toContain('Семья');
		expect(second.textContent).toContain('3 записи');
		expect(second.textContent).toContain('через «Принять круг»');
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
		await vi.waitFor(() => expect(entryRow(second)).toBeDefined());
		entryRow(second)!.click();
		await vi.waitFor(() =>
			expect(second.querySelector('.status-card-title')?.textContent).toBe('Место попросили')
		);
		expect(second.textContent).toContain('Семья');
		expect(second.textContent).toContain('просьба на');
		expect(openFile).not.toHaveBeenCalled();
	});

	it('если администратор ответил между отрисовкой строки и нажатием, не открывает зависшую 7.31', async () => {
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
		await vi.waitFor(() => expect(entryRow(second)).toBeDefined());
		// Ответ администратора пришёл, когда строка уже нарисована.
		serverRequest = { ...serverRequest!, status: 'approved' };
		entryRow(second)!.click();
		await vi.waitFor(() => expect(entryRow(second)).toBeUndefined());
		expect(second.querySelector('.status-card')).toBeNull();
		expect(readRevivePendingSummary('wynd:revive-pending:a1:')).toBeUndefined();
	});
});
