import { afterEach, describe, expect, it, vi } from 'vitest';
import { activateAndroidPushServer } from './push';

describe('activateAndroidPushServer — контракт с мостом Android', () => {
	afterEach(() => {
		delete (window as { __wyndPush?: unknown }).__wyndPush;
	});

	it('шлёт activateServer без account и origin — доставщик переводит все подписки Wynd', async () => {
		const messages: Array<Record<string, unknown>> = [];
		const fakePort: {
			postMessage(message: string): void;
			onmessage: ((event: { data: string }) => void) | null;
		} = {
			postMessage(raw) {
				const msg = JSON.parse(raw) as Record<string, unknown>;
				messages.push(msg);
				queueMicrotask(() => {
					fakePort.onmessage?.({
						data: JSON.stringify({ id: msg.id, result: { started: true } })
					});
				});
			},
			onmessage: null
		};
		(window as { __wyndPush?: unknown }).__wyndPush = fakePort;
		// Мост закрывает ответы не сразу — прогоняем микрозадачи явно.
		const promise = activateAndroidPushServer('https://push.wynd2.example');
		await vi.waitFor(() => expect(messages).toHaveLength(1));
		const result = await promise;
		expect(result).toEqual({ started: true });
		expect(messages[0]).toMatchObject({
			op: 'activateServer',
			address: 'https://push.wynd2.example'
		});
		expect('account' in messages[0]).toBe(false);
		expect('origin' in messages[0]).toBe(false);
		expect('instance' in messages[0]).toBe(false);
	});
});
