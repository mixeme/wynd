import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	androidUpdate,
	androidUpdateNote,
	applyAndroidUpdate,
	androidDownloadPercent,
	initAndroidUpdates
} from './update.svelte';

function baseStatus(): Record<string, unknown> {
	return {
		protocol: 1,
		capabilities: { updates: true, developmentUpdateBypass: false },
		version: '0.1.14',
		debug: false,
		development: false,
		immediately: false,
		state: 'idle',
		available: false,
		nextVersion: '',
		ready: false,
		error: '',
		blocked: false,
		installing: false,
		permission: false,
		done: 0,
		total: 0
	};
}

type Sent = { id: number; method: string };

function fakePort() {
	const sent: Sent[] = [];
	let listener: ((e: { data: string }) => void) | null = null;
	return {
		postMessage: vi.fn((data: string) => {
			sent.push(JSON.parse(data) as Sent);
		}),
		get onmessage() {
			return listener;
		},
		set onmessage(fn: ((e: { data: string }) => void) | null) {
			listener = fn;
		},
		/** Ответ на последний запрос указанного метода. */
		reply(method: string, status: Record<string, unknown>) {
			const request = [...sent].reverse().find((m) => m.method === method);
			if (!request || !listener) throw new Error(`no request ${method}`);
			listener({ data: JSON.stringify({ id: request.id, method, result: status }) });
		}
	};
}

describe('Android обновление', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		(window as unknown as { __wyndAndroid?: ReturnType<typeof fakePort> }).__wyndAndroid =
			fakePort();
		// Модуль живёт один на файл: приводим состояние к исходному.
		androidUpdate.done = 0;
		androidUpdate.total = 0;
		androidUpdate.state = 'idle';
		androidUpdate.available = false;
		androidUpdate.ready = false;
		androidUpdate.error = '';
		androidUpdate.blocked = false;
		androidUpdate.installing = false;
		androidUpdate.nextVersion = '';
	});

	afterEach(() => {
		vi.useRealTimers();
		delete (window as unknown as { __wyndAndroid?: unknown }).__wyndAndroid;
	});

	it('загрузка с известным размером — проценты в подписи', () => {
		androidUpdate.state = 'downloading';
		androidUpdate.done = 123;
		androidUpdate.total = 1000;
		expect(androidDownloadPercent()).toBe(12);
		expect(androidUpdateNote()).toBe('скачиваем 12 %…');

		androidUpdate.total = 0;
		expect(androidUpdateNote()).toBe('скачиваем и проверяем…');
	});

	it('опрашивает статус во время скачивания и показывает прогресс', async () => {
		const port = (window as unknown as { __wyndAndroid: ReturnType<typeof fakePort> })
			.__wyndAndroid;
		const prepare = applyAndroidUpdate();

		// Первый опрос — через 300 мс; prepare всё ещё ждёт ответа.
		await vi.advanceTimersByTimeAsync(300);
		port.reply('status', {
			...baseStatus(),
			state: 'downloading',
			done: 10,
			total: 100
		});
		await vi.advanceTimersByTimeAsync(0);
		expect(androidUpdate.done).toBe(10);
		expect(androidUpdate.total).toBe(100);
		expect(androidUpdateNote()).toBe('скачиваем 10 %…');

		// prepare ответил: файл скачан и проверен.
		port.reply('prepare', {
			...baseStatus(),
			state: 'ready',
			ready: true,
			nextVersion: '0.1.15'
		});
		await vi.advanceTimersByTimeAsync(0);
		expect(androidUpdate.state).toBe('ready');
		expect(androidUpdate.ready).toBe(true);

		// Следующий запрос — install; без ответа он держит промис.
		expect(port.postMessage).toHaveBeenCalled();
		port.reply('install', { ...baseStatus(), state: 'installing', installing: true });
		await prepare;
		expect(androidUpdate.state).toBe('installing');
	});

	it('подписи проверки и готового обновления — общие', () => {
		expect(androidUpdateNote()).toBe('это последняя версия');
		androidUpdate.available = true;
		androidUpdate.nextVersion = '0.1.22';
		expect(androidUpdateNote()).toBe('Android подтвердит установку');
		androidUpdate.available = false;
		androidUpdate.error = 'check';
		expect(androidUpdateNote()).toBe('не удалось проверить — попробуйте ещё раз');
	});

	it('сеть при проверке и при установке различается', () => {
		androidUpdate.error = 'network';
		expect(androidUpdateNote()).toBe('не удалось проверить — попробуйте ещё раз');
		androidUpdate.available = true;
		expect(androidUpdateNote()).toBe('не удалось обновить — попробуйте позже');
	});

	it('версию приложения подвалу отдаёт и сборка без обновлений (fdroid)', async () => {
		androidUpdate.version = '';
		const port = (window as unknown as { __wyndAndroid: ReturnType<typeof fakePort> })
			.__wyndAndroid;
		const stop = initAndroidUpdates();
		await vi.advanceTimersByTimeAsync(0);
		port.reply('status', {
			...baseStatus(),
			capabilities: { updates: false, developmentUpdateBypass: false }
		});
		await vi.advanceTimersByTimeAsync(0);
		expect(androidUpdate.version).toBe('0.1.14');
		// Строки обновления остаются скрытыми: обновления выключены.
		expect(androidUpdate.supported).toBe(false);
		stop();
	});

	it('версия не принимается от моста другого протокола', async () => {
		androidUpdate.version = '';
		const port = (window as unknown as { __wyndAndroid: ReturnType<typeof fakePort> })
			.__wyndAndroid;
		const stop = initAndroidUpdates();
		await vi.advanceTimersByTimeAsync(0);
		port.reply('status', { ...baseStatus(), protocol: 2 });
		await vi.advanceTimersByTimeAsync(0);
		expect(androidUpdate.version).toBe('');
		stop();
	});
});
