import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appVersion } from '$lib/appinfo';

let options: {
	onRegisteredSW?: (url: string, reg: ServiceWorkerRegistration | undefined) => void;
	onRegisterError?: (e: unknown) => void;
	onNeedRefresh?: () => void;
} = {};

// Возвращаемая registerSW функция: тест подменяет её и управляет перезагрузкой.
let updateSW: (reload?: boolean) => Promise<void> = async () => {};

vi.mock('virtual:pwa-register', () => ({
	registerSW: (o: typeof options) => {
		options = o;
		return (reload?: boolean) => updateSW(reload);
	}
}));

function fakeWorker(state: string) {
	const listeners: (() => void)[] = [];
	return {
		state,
		addEventListener: (_: string, fn: () => void) => listeners.push(fn),
		set(next: string) {
			this.state = next;
			listeners.forEach((fn) => fn());
		}
	};
}

function fakeRegistration(over: Partial<Record<'installing' | 'waiting', unknown>> = {}) {
	return {
		installing: null,
		waiting: null,
		update: vi.fn().mockResolvedValue(undefined),
		...over
	} as unknown as ServiceWorkerRegistration;
}

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
	vi.resetModules();
	options = {};
	updateSW = async () => {};
	// C206 живёт в localStorage: каждый тест начинает с чистого хранилища.
	localStorage.clear();
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('appUpdate', () => {
	it('строка есть, даже когда регистрация на запуске не прошла', async () => {
		const reg = fakeRegistration();
		// Сразу воркера нет — он находится после ошибки регистрации.
		const getRegistration = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValue(reg);
		vi.stubGlobal('navigator', { ...navigator, serviceWorker: { getRegistration } });
		const { appUpdate, initAppUpdate } = await import('./appUpdate.svelte');
		initAppUpdate();
		// registerSW подгружается отдельным модулем — ждём, пока он встанет.
		await vi.waitFor(() => expect(options.onRegisterError).toBeTypeOf('function'));
		expect(appUpdate.supported).toBe(false);
		options.onRegisterError?.(new TypeError('Failed to fetch'));
		await vi.waitFor(() => expect(appUpdate.supported).toBe(true));
	});

	it('пока новая версия скачивается — «загружаем», а не «последняя версия»', async () => {
		vi.useFakeTimers();
		const worker = fakeWorker('installing');
		const reg = fakeRegistration();
		(reg as unknown as { update: () => Promise<void> }).update = vi.fn(async () => {
			(reg as { installing: unknown }).installing = worker;
		});
		vi.stubGlobal('navigator', {
			...navigator,
			serviceWorker: { getRegistration: vi.fn().mockResolvedValue(reg) }
		});
		const { checkAppUpdate, initAppUpdate } = await import('./appUpdate.svelte');
		initAppUpdate();
		await vi.advanceTimersByTimeAsync(0);
		const onDownloading = vi.fn();
		const result = checkAppUpdate(onDownloading);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(onDownloading).toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(60_000);
		await expect(result).resolves.toBe('downloading');
	});

	it('скачалась — «перейти на новую версию»', async () => {
		const worker = fakeWorker('installing');
		const reg = fakeRegistration();
		(reg as unknown as { update: () => Promise<void> }).update = vi.fn(async () => {
			(reg as { installing: unknown }).installing = worker;
		});
		vi.stubGlobal('navigator', {
			...navigator,
			serviceWorker: { getRegistration: vi.fn().mockResolvedValue(reg) }
		});
		const { appUpdate, checkAppUpdate, initAppUpdate } = await import('./appUpdate.svelte');
		initAppUpdate();
		await flush();
		const result = checkAppUpdate();
		await flush();
		(reg as { waiting: unknown }).waiting = worker;
		worker.set('installed');
		await expect(result).resolves.toBe('available');
		expect(appUpdate.pending).toBe(true);
	});

	it('после нажатия «перейти» строка остаётся на месте и говорит о перезагрузке', async () => {
		const worker = fakeWorker('installed');
		const reg = fakeRegistration({ waiting: worker });
		let finishUpdate: (value?: void) => void = () => {};
		updateSW = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					finishUpdate = resolve;
				})
		);
		vi.stubGlobal('navigator', {
			...navigator,
			serviceWorker: { getRegistration: vi.fn().mockResolvedValue(reg) }
		});
		const reload = vi.fn();
		vi.stubGlobal('location', { reload });
		const { appUpdate, applyAppUpdate, initAppUpdate } = await import('./appUpdate.svelte');
		initAppUpdate();
		await vi.waitFor(() => expect(appUpdate.pending).toBe(true));

		const applying = applyAppUpdate();
		await flush();
		// Пока страница перезагружается, строка не превращается в проверку версии.
		expect(appUpdate.applying).toBe(true);
		expect(appUpdate.pending).toBe(true);

		finishUpdate();
		await applying;
		expect(reload).toHaveBeenCalled();
	});

	it('получает ход установки нового воркера', async () => {
		const reg = fakeRegistration();
		const addEventListener = vi.fn();
		vi.stubGlobal('navigator', {
			...navigator,
			serviceWorker: { getRegistration: vi.fn().mockResolvedValue(reg), addEventListener }
		});
		const { appUpdate, initAppUpdate } = await import('./appUpdate.svelte');
		initAppUpdate();
		await flush();
		expect(addEventListener).toHaveBeenCalledWith('message', expect.any(Function));
		const handler = addEventListener.mock.calls[0][1] as (e: MessageEvent) => void;
		handler(
			new MessageEvent('message', { data: { type: 'wynd:sw-progress', done: 12, total: 50 } })
		);
		expect(appUpdate.done).toBe(12);
		expect(appUpdate.total).toBe(50);
		// Чужое сообщение не меняет счёт.
		handler(new MessageEvent('message', { data: { type: 'other' } }));
		expect(appUpdate.done).toBe(12);
		expect(appUpdate.total).toBe(50);
	});

	it('не удалось переключиться — строка снова работает, версия не потеряна', async () => {
		const worker = fakeWorker('installed');
		const reg = fakeRegistration({ waiting: worker });
		updateSW = vi.fn().mockRejectedValue(new Error('no worker'));
		vi.stubGlobal('navigator', {
			...navigator,
			serviceWorker: { getRegistration: vi.fn().mockResolvedValue(reg) }
		});
		const reload = vi.fn();
		vi.stubGlobal('location', { reload });
		const { appUpdate, applyAppUpdate, initAppUpdate } = await import('./appUpdate.svelte');
		initAppUpdate();
		await vi.waitFor(() => expect(appUpdate.pending).toBe(true));

		await applyAppUpdate();
		expect(appUpdate.applying).toBe(false);
		expect(appUpdate.pending).toBe(true);
		expect(reload).not.toHaveBeenCalled();
	});

	it('C206: после перехода та же версия — строка не предлагается', async () => {
		// Симулируем состояние после applyAppUpdate + reload:
		// версия записана, воркер всё ещё waiting (не активировался).
		localStorage.setItem('wynd-update-applied', appVersion);
		const worker = fakeWorker('installed');
		const reg = fakeRegistration({ waiting: worker });
		vi.stubGlobal('navigator', {
			...navigator,
			serviceWorker: { getRegistration: vi.fn().mockResolvedValue(reg) }
		});
		const { appUpdate, initAppUpdate } = await import('./appUpdate.svelte');
		initAppUpdate();
		await flush();
		// Воркер waiting, но версия та же — строка не поднимается.
		expect(appUpdate.supported).toBe(true);
		expect(appUpdate.pending).toBe(false);
	});

	it('C206: версия сменилась — строка предлагается снова', async () => {
		// В хранилище записана другая версия (переход удался, потом вышло новое обновление).
		localStorage.setItem('wynd-update-applied', '0.0.1-old');
		const worker = fakeWorker('installed');
		const reg = fakeRegistration({ waiting: worker });
		vi.stubGlobal('navigator', {
			...navigator,
			serviceWorker: { getRegistration: vi.fn().mockResolvedValue(reg) }
		});
		const { appUpdate, initAppUpdate } = await import('./appUpdate.svelte');
		initAppUpdate();
		await flush();
		// Версия отличается — строка работает как обычно.
		expect(appUpdate.pending).toBe(true);
	});

	it('C206: явная проверка не снимает пометку — строка остаётся погашенной', async () => {
		// На зависшей той же версии «Проверить обновления» не должно снова
		// предлагать обновиться: пометка живёт, пока версия не сменится.
		localStorage.setItem('wynd-update-applied', appVersion);
		const reg = fakeRegistration({ waiting: fakeWorker('installed') });
		vi.stubGlobal('navigator', {
			...navigator,
			serviceWorker: { getRegistration: vi.fn().mockResolvedValue(reg) }
		});
		const { appUpdate, checkAppUpdate, initAppUpdate } = await import('./appUpdate.svelte');
		initAppUpdate();
		await flush();

		const result = await checkAppUpdate();
		// Пометка на месте, строка не поднимается, сервер отвечает «последняя версия».
		expect(localStorage.getItem('wynd-update-applied')).toBe(appVersion);
		expect(appUpdate.pending).toBe(false);
		expect(result).toBe('latest');
	});
});
