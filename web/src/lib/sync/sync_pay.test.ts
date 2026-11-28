import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Поток гоняется вечно; тестам хватает заглушек хранилища и сессии.
vi.mock('$lib/idb/db', () => ({
	getCursor: vi.fn(async () => ({ seq: 0 })),
	getSession: vi.fn(async () => ({ token: 't' })),
	listSessions: vi.fn(async () => []),
	putCursor: vi.fn(async () => {}),
	invalidateSnapshots: vi.fn(async () => {}),
	invalidateCircleSnapshots: vi.fn(async () => {})
}));
vi.mock('$lib/session/session.svelte', () => ({
	dropParticipantSession: vi.fn(async () => {}),
	isSessionRejected: () => false
}));
vi.mock('$lib/queue/queue', () => ({ drainQueueFor: vi.fn(async () => {}) }));
vi.mock('$lib/session/connection.svelte', () => ({
	forgetServer: vi.fn(),
	reportServerSilent: vi.fn(),
	reportServerUp: vi.fn()
}));

import { ApiError, apiFetch } from '$lib/api/client';
import { registerPayRefetch } from '$lib/pay/pay';
import { handleSyncFrame, startSync, stopSync } from './sync';

// ApiError и normalizeOrigin остаются настоящими: их читают isPaymentRequired и сам поток.
vi.mock('$lib/api/client', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/api/client')>();
	return { ...actual, apiFetch: vi.fn() };
});

const origin = 'https://wynd.example';

afterEach(() => {
	stopSync(origin);
	vi.clearAllMocks();
});

// Решение по подписке (C165): шлюз и полосы оплаты перечитывают /pay/status
// сами — ворота поднимаются без перезагрузки.
describe('pay refetch по живым сигналам (C165)', () => {
	it('рамка notify с типом subscription перечитывает статус своего сервера', async () => {
		let refetched = 0;
		const off = registerPayRefetch(origin, () => void refetched++);
		await handleSyncFrame(
			origin,
			'{"circle_id":"","type":"subscription","body":"заявка утверждена"}'
		);
		off();
		expect(refetched).toBe(1);
	});

	it('журнальный сигнал подписку не трогает', async () => {
		let refetched = 0;
		const off = registerPayRefetch(origin, () => void refetched++);
		await handleSyncFrame(origin, '{"circle_id":"c1","type":"post","title":"Круг"}');
		off();
		expect(refetched).toBe(0);
	});

	it('решение другого сервера не перечитывает чужой статус', async () => {
		let refetched = 0;
		const off = registerPayRefetch('https://other.example', () => void refetched++);
		await handleSyncFrame(origin, '{"circle_id":"","type":"subscription"}');
		off();
		expect(refetched).toBe(0);
	});
});

// Пока доступ закрыт подпиской, поток /sync сервер рвёт, и живого кадра нет.
// Первое открытие потока после отказа — единственный момент, когда клиент
// узнаёт, что решение могло пройти: перечитывание делает ровно один раз.
describe('pay refetch после открытия потока (C165)', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('открытие потока после отказа оплаты перечитывает статус один раз', async () => {
		const refetched = vi.fn();
		const off = registerPayRefetch(origin, refetched);
		vi.mocked(apiFetch)
			.mockRejectedValueOnce(new ApiError(403, 'payment_required'))
			.mockImplementation(
				async () =>
					new Response('', { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
			);
		startSync(origin);
		await vi.advanceTimersByTimeAsync(1);
		expect(refetched).not.toHaveBeenCalled();

		// Пауза после первого отказа ~5 с: поток открылся — ворота перечитались.
		await vi.advanceTimersByTimeAsync(7_000);
		expect(refetched).toHaveBeenCalledTimes(1);

		// Следующие открытия потока — уже без отказа: перечитываний больше нет.
		await vi.advanceTimersByTimeAsync(12_000);
		expect(refetched).toHaveBeenCalledTimes(1);
		off();
	});
});
