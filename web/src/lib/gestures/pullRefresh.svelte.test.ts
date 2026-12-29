import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PullRefresh } from './pullRefresh.svelte';
import { PTR, pullHeight, pullVisible } from './pullToRefresh';

function touch(y: number, x = 0): TouchEvent {
	return { touches: [{ clientY: y, clientX: x }] } as unknown as TouchEvent;
}

describe('PullRefresh (контроллер жеста с плавным возвратом)', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it('отпустили ниже порога: возврат занимает PTR.returnMs, обновление не вызывается', () => {
		const refresh = vi.fn().mockResolvedValue(undefined);
		const ptr = new PullRefresh(() => 0, refresh);
		ptr.start(touch(0));
		ptr.move(touch(30));
		expect(ptr.state.phase).toBe('pulling');
		expect(pullVisible(ptr.state)).toBe(true);
		ptr.end();
		expect(ptr.state.phase).toBe('returning');
		expect(pullHeight(ptr.state)).toBe(0);
		expect(pullVisible(ptr.state)).toBe(true);
		vi.advanceTimersByTime(PTR.returnMs - 1);
		expect(ptr.state.phase).toBe('returning');
		vi.advanceTimersByTime(1);
		expect(ptr.state.phase).toBe('idle');
		expect(pullVisible(ptr.state)).toBe(false);
		expect(refresh).not.toHaveBeenCalled();
		ptr.destroy();
	});

	it('отпустили за порогом: пауза, обновление, затем плавный возврат к idle', async () => {
		let finish: () => void = () => {};
		const refresh = vi.fn(
			() =>
				new Promise<void>((res) => {
					finish = res;
				})
		);
		const ptr = new PullRefresh(() => 0, refresh);
		ptr.start(touch(100));
		ptr.move(touch(100 + PTR.threshold + 12));
		ptr.end();
		expect(ptr.state.phase).toBe('settling');
		expect(pullHeight(ptr.state)).toBe(PTR.restHeight + PTR.gap);
		vi.advanceTimersByTime(PTR.settleMs);
		expect(ptr.state.phase).toBe('refreshing');
		expect(refresh).toHaveBeenCalledTimes(1);
		finish();
		await vi.runAllTicks();
		expect(ptr.state.phase).toBe('returning');
		expect(pullHeight(ptr.state)).toBe(0);
		vi.advanceTimersByTime(PTR.returnMs);
		expect(ptr.state.phase).toBe('idle');
		expect(pullVisible(ptr.state)).toBe(false);
		ptr.destroy();
	});

	it('destroy во время возврата и во время обновления не оставляет живых таймеров', async () => {
		const ptr = new PullRefresh(() => 0, vi.fn().mockResolvedValue(undefined));
		ptr.start(touch(0));
		ptr.move(touch(30));
		ptr.end();
		ptr.destroy();
		vi.advanceTimersByTime(PTR.returnMs * 5);
		expect(ptr.state.phase).toBe('returning');

		let finish: () => void = () => {};
		const ptr3 = new PullRefresh(
			() => 0,
			() =>
				new Promise<void>((res) => {
					finish = res;
				})
		);
		ptr3.start(touch(0));
		ptr3.move(touch(70));
		ptr3.end();
		vi.advanceTimersByTime(PTR.settleMs);
		expect(ptr3.state.phase).toBe('refreshing');
		ptr3.destroy();
		finish();
		await vi.runAllTicks();
		expect(ptr3.state.phase).toBe('refreshing');
	});

	it('новое касание во время плавного возврата перехватывает жест без старого таймера', () => {
		const ptr = new PullRefresh(() => 0, vi.fn().mockResolvedValue(undefined));
		ptr.start(touch(0));
		ptr.move(touch(35));
		ptr.end();
		expect(ptr.state.phase).toBe('returning');
		ptr.start(touch(200));
		expect(ptr.state.phase).toBe('pulling');
		vi.advanceTimersByTime(PTR.returnMs + 50);
		expect(ptr.state.phase).toBe('pulling');
		ptr.destroy();
	});
});
