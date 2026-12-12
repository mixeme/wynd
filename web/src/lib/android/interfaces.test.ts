import { afterEach, describe, expect, it, vi } from 'vitest';
import { androidInterfacesAvailable, openStartupScreen } from './interfaces';

const bag = window as unknown as {
	__wyndInterfaces?: {
		postMessage: (data: string) => void;
		onmessage: ((event: { data: string }) => void) | null;
	};
};
afterEach(() => {
	delete bag.__wyndInterfaces;
	vi.useRealTimers();
});
describe('Android interface protocol (стартовый экран)', () => {
	it('is unavailable in the browser and does not call the update port', async () => {
		expect(androidInterfacesAvailable()).toBe(false);
		const target = (window as unknown as { __wyndInterfaces?: unknown }).__wyndInterfaces;
		expect(target).toBeUndefined();
	});
	it('opens the startup screen by the startup op (план 50, возврат к адресу)', async () => {
		bag.__wyndInterfaces = {
			onmessage: null,
			postMessage: (raw) => {
				const value = JSON.parse(raw);
				queueMicrotask(() =>
					bag.__wyndInterfaces?.onmessage?.({
						data: JSON.stringify({ id: value.id, protocol: 1 })
					})
				);
			}
		};
		const sent: Record<string, unknown>[] = [];
		const original = bag.__wyndInterfaces!.postMessage;
		bag.__wyndInterfaces!.postMessage = (raw) => {
			sent.push(JSON.parse(raw));
			original(raw);
		};
		await openStartupScreen();
		expect(sent).toHaveLength(1);
		expect(sent[0].op).toBe('startup');
	});
	it('times out without a correlated response', async () => {
		vi.useFakeTimers();
		bag.__wyndInterfaces = { postMessage: () => {}, onmessage: null };
		const request = openStartupScreen();
		const rejected = expect(request).rejects.toThrow('timeout');
		await vi.advanceTimersByTimeAsync(25_000);
		await rejected;
	});
});
