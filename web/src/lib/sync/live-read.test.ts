import { describe, expect, it } from 'vitest';
import { LiveRead } from './live-read';

interface Pending {
	resolve: () => void;
	reject: (error: Error) => void;
}

/** Запрос, который завершает тест: видно, сколько чтений реально стартовало. */
function controlled() {
	const pending: Pending[] = [];
	let started = 0;
	return {
		run: () => {
			started++;
			return new Promise<void>((resolve, reject) => pending.push({ resolve, reject }));
		},
		pending,
		started: () => started
	};
}

async function until(check: () => boolean): Promise<void> {
	for (let i = 0; i < 50 && !check(); i++) await Promise.resolve();
}

describe('LiveRead', () => {
	it('держит один активный запрос, а повторный превращает в догоняющий', async () => {
		const c = controlled();
		const live = new LiveRead(c.run);

		const first = live.request();
		const second = live.request();
		expect(c.started()).toBe(1);

		c.pending[0].resolve();
		await until(() => c.pending.length === 2);
		expect(c.started()).toBe(2);

		c.pending[1].resolve();
		await Promise.all([first, second]);
		expect(c.started()).toBe(2);
	});

	it('событие в догоняющем ставит ещё один прогон, а не теряется', async () => {
		const c = controlled();
		const live = new LiveRead(c.run);

		const first = live.request();
		void live.request();
		c.pending[0].resolve();
		await until(() => c.pending.length === 2);

		// Событие во время догоняющего чтения.
		void live.request();
		c.pending[1].resolve();
		await until(() => c.pending.length === 3);
		c.pending[2].resolve();

		await first;
		expect(c.started()).toBe(3);
	});

	it('ошибка первого запроса не теряет догоняющий и не всплывает наружу', async () => {
		const c = controlled();
		const live = new LiveRead(c.run);

		const first = live.request();
		void live.request();
		c.pending[0].reject(new Error('network'));
		await until(() => c.pending.length === 2);
		c.pending[1].resolve();

		await expect(first).resolves.toBeUndefined();
		expect(c.started()).toBe(2);
	});

	it('после stop догоняющих нет', async () => {
		const c = controlled();
		const live = new LiveRead(c.run);

		const first = live.request();
		void live.request();
		live.stop();
		c.pending[0].resolve();
		await first;

		await expect(live.request()).resolves.toBeUndefined();
		expect(c.started()).toBe(1);
	});
});
