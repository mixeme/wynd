import { flushSync, mount, unmount, createRawSnippet } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionRecord } from '$lib/idb/db';
import { fetchPayStatus, type PayStatus } from './pay';
import PayGateLayout from '../layouts/PayGateLayout.svelte';

vi.mock('$app/navigation', () => ({
	goto: vi.fn(async () => {}),
	beforeNavigate: vi.fn(),
	afterNavigate: vi.fn()
}));
vi.mock('$app/state', () => ({
	page: { url: new URL('http://localhost/circles'), state: {} }
}));
vi.mock('$lib/navigation/afterLogin', () => ({ goToLogin: vi.fn() }));
vi.mock('$lib/navigation/up', () => ({ navigateBack: vi.fn(), goUp: vi.fn() }));

const SESSION = {
	origin: 'https://dacha.example.ru',
	name: 'Дача',
	email: 'a@example.com'
} as SessionRecord;

// Сессию меняет тест: кеш статусов живёт на модуль pay и между тестами,
// холодному старту нужен origin, который никто не грел.
const current: { session: SessionRecord } = { session: SESSION };

vi.mock('$lib/session/session.svelte', async (importOriginal) => {
	const real = await importOriginal<typeof import('$lib/session/session.svelte')>();
	return {
		...real,
		initSession: vi.fn(async () => {}),
		loadSessions: vi.fn(async () => [current.session])
	};
});

// Ответы /pay/status выдаёт тест. Отданный до запроса ждёт первого вызова,
// не выданный — «ещё едет»: шлюз уже должен стоять (или не стоять) по
// предыдущему.
let queue: Array<PayStatus | undefined> = [];
let resolvers: Array<(s: PayStatus) => void> = [];
function reply(status: PayStatus | undefined): void {
	const resolve = resolvers.shift();
	if (resolve) {
		if (status) resolve(status);
		return;
	}
	queue.push(status);
}
vi.mock('$lib/api/client', async (importOriginal) => {
	const real = await importOriginal<typeof import('$lib/api/client')>();
	return {
		...real,
		apiJson: vi.fn((_origin: string, path: string) => {
			if (path !== '/pay/status') return Promise.reject(new Error('неожиданный путь'));
			return new Promise<PayStatus>((resolve) => {
				const next = queue.shift();
				if (next !== undefined) resolve(next);
				else resolvers.push(resolve);
			});
		})
	};
});

const BLOCKED: PayStatus = {
	required: true,
	expires_at: '2026-11-01T00:00:00Z',
	expired: true,
	pending: false,
	requisites: 'Карта 0000 0000 0000 0000',
	has_requisites: true,
	banner: null,
	dismissed: false,
	reminder: false
};

const OPEN: PayStatus = { ...BLOCKED, required: false, expired: false };

const street = createRawSnippet(() => ({
	render: () => '<div data-test="street">Список кругов</div>',
	setup: () => () => {}
}));

let target: HTMLElement | undefined;
let instance: ReturnType<typeof mount> | undefined;

function mountGate(): void {
	target = document.createElement('div');
	document.body.append(target);
	instance = mount(PayGateLayout, { target, props: { children: street } });
	flushSync();
}

async function settled(): Promise<void> {
	// Цепочка onMount: initSession → loadSessions → засев и фоновый запрос;
	// затем рендер от статусов.
	await new Promise((r) => setTimeout(r, 0));
	flushSync();
}

beforeEach(() => {
	vi.clearAllMocks();
	current.session = SESSION;
	queue = [];
	resolvers = [];
});

afterEach(async () => {
	if (instance) await unmount(instance);
	instance = undefined;
	target?.remove();
	target = undefined;
});

// Возврат с «Я оплатил» (и из настроек, и из поиска): шлюз встаёт по последнему
// известному статусу сразу — круги закрытого сервера не показываются второй
// раз, пока едет свежий ответ. Холодный старт (C109) живёт как был.
describe('шлюз оплаты при возврате на улочку', () => {
	it('по кешу — сразу, не дожидаясь свежего ответа', async () => {
		reply(BLOCKED); // прогрев: где-то статус уже спрашивали
		await fetchPayStatus(SESSION.origin);

		mountGate();
		await settled();

		expect(target?.textContent).toContain('Доступ закрыт');
		expect(target?.textContent).toContain('Карта 0000 0000 0000 0000');
		expect(target?.querySelector('[data-test="street"]')).toBeNull();
	});

	it('без кеша (холодный старт, C109) сперва улочка, шлюз — от ответа', async () => {
		current.session = { ...SESSION, origin: 'https://home.example.org' };
		mountGate();
		await settled();
		expect(target?.querySelector('[data-test="street"]')).not.toBeNull();
		expect(target?.textContent).not.toContain('Доступ закрыт');

		reply(BLOCKED);
		await settled();
		expect(target?.textContent).toContain('Доступ закрыт');
	});

	it('свежий ответ поправляет кеш: доступ открыли — шлюз уходит', async () => {
		reply(BLOCKED);
		await fetchPayStatus(SESSION.origin);

		mountGate();
		await settled();
		expect(target?.textContent).toContain('Доступ закрыт');

		reply(OPEN);
		await settled();
		expect(target?.querySelector('[data-test="street"]')).not.toBeNull();
		expect(target?.textContent).not.toContain('Доступ закрыт');
	});
});
