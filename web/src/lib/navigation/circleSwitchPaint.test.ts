import { describe, expect, it } from 'vitest';
import {
	beginCircleFirstPaint,
	noteCircleFirstPaint,
	waitCircleFirstPaint
} from './circleSwitchPaint';

describe('circleSwitchPaint (C255)', () => {
	it('ждёт сигнала макета, если сигнал пришёл раньше — возвращается сразу', async () => {
		const key = '/circles/early';
		beginCircleFirstPaint(key);
		noteCircleFirstPaint(key);
		await waitCircleFirstPaint(key, 1000);
	});

	it('будит ожидающего по сигналу без таймаута', async () => {
		const key = '/circles/signal';
		beginCircleFirstPaint(key);
		setTimeout(() => noteCircleFirstPaint(key), 20);
		await waitCircleFirstPaint(key, 2000);
	});

	it('не держит дольше maxMs без сигнала и повторно используем после завершения', async () => {
		const key = '/circles/slow';
		beginCircleFirstPaint(key);
		const start = Date.now();
		await waitCircleFirstPaint(key, 50);
		expect(Date.now() - start).toBeGreaterThanOrEqual(35);
		// Ключ снова свободен: следующий переход в тот же круг создаёт новое ожидание.
		beginCircleFirstPaint(key);
		noteCircleFirstPaint(key);
		await waitCircleFirstPaint(key, 100);
	});
});
