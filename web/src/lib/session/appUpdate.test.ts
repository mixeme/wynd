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

/**
 * Ожидающий воркер, который отвечает на `wynd:sw-version` (C206). Старые
 * сборки молчат — их изображает `fakeWorker` без `postMessage`.
 */
function versionedWorker(version: string, state = 'installed') {
	const listeners: (() => void)[] = [];
	return {
		state,
		addEventListener: (_: string, fn: () => void) => listeners.push(fn),
		postMessage: (_message: unknown, ports?: MessagePort[]) => {
			ports?.[0]?.postMessage({ type: 'wynd:sw-version', version });
		},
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

	it('ожидающий воркер той же сборки не предлагает переход (C206)', async () => {
		const reg = fakeRegistration({ waiting: versionedWorker(appVersion) });
		vi.stubGlobal('navigator', {
			...navigator,
			serviceWorker: { getRegistration: vi.fn().mockResolvedValue(reg) }
		});
		const { appUpdate, checkAppUpdate, initAppUpdate } = await import('./appUpdate.svelte');
		initAppUpdate();
		await vi.waitFor(() => expect(appUpdate.supported).toBe(true));
		// Дубль запущенной сборки: версия не новая, строка не появляется.
		await expect(checkAppUpdate()).resolves.toBe('latest');
		expect(appUpdate.pending).toBe(false);
	});

	it('ожидающий воркер новее запущенной — строка есть', async () => {
		const reg = fakeRegistration({ waiting: versionedWorker('9.9.9') });
		vi.stubGlobal('navigator', {
			...navigator,
			serviceWorker: { getRegistration: vi.fn().mockResolvedValue(reg) }
		});
		const { appUpdate, checkAppUpdate, initAppUpdate } = await import('./appUpdate.svelte');
		initAppUpdate();
		await vi.waitFor(() => expect(appUpdate.supported).toBe(true));
		await expect(checkAppUpdate()).resolves.toBe('available');
		expect(appUpdate.pending).toBe(true);
	});

	it('ожидающий воркер старее запущенной — строки нет', async () => {
		const reg = fakeRegistration({ waiting: versionedWorker('0.0.1') });
		vi.stubGlobal('navigator', {
			...navigator,
			serviceWorker: { getRegistration: vi.fn().mockResolvedValue(reg) }
		});
		const { appUpdate, checkAppUpdate, initAppUpdate } = await import('./appUpdate.svelte');
		initAppUpdate();
		await vi.waitFor(() => expect(appUpdate.supported).toBe(true));
		await expect(checkAppUpdate()).resolves.toBe('latest');
		expect(appUpdate.pending).toBe(false);
	});

	it('воркер без рукопожатия: та же оболочка в прекэше — строки нет', async () => {
		const script = document.createElement('script');
		script.src = 'https://wynd.test/_app/immutable/entry/start.AbC123.js';
		document.head.append(script);
		vi.stubGlobal('caches', {
			keys: vi.fn().mockResolvedValue(['wynd-precache-v3', 'wynd-precache-v4']),
			open: vi.fn().mockResolvedValue({
				match: vi.fn().mockResolvedValue({
					text: vi
						.fn()
						.mockResolvedValue('<script src="/_app/immutable/entry/start.AbC123.js"></script>')
				})
			})
		});
		const reg = fakeRegistration({ waiting: fakeWorker('installed') });
		vi.stubGlobal('navigator', {
			...navigator,
			serviceWorker: { getRegistration: vi.fn().mockResolvedValue(reg) }
		});
		try {
			const { appUpdate, checkAppUpdate, initAppUpdate } = await import('./appUpdate.svelte');
			initAppUpdate();
			await vi.waitFor(() => expect(appUpdate.supported).toBe(true));
			// Самый новый кэш содержит ровно ту сборку, которая запущена.
			await expect(checkAppUpdate()).resolves.toBe('latest');
			expect(appUpdate.pending).toBe(false);
		} finally {
			script.remove();
		}
	});

	it('воркер без рукопожатия: в прекэше другая оболочка — строка есть', async () => {
		const script = document.createElement('script');
		script.src = 'https://wynd.test/_app/immutable/entry/start.Running.js';
		document.head.append(script);
		vi.stubGlobal('caches', {
			keys: vi.fn().mockResolvedValue(['wynd-precache-v4']),
			open: vi.fn().mockResolvedValue({
				match: vi.fn().mockResolvedValue({
					text: vi
						.fn()
						.mockResolvedValue('<script src="/_app/immutable/entry/start.Fresh99.js"></script>')
				})
			})
		});
		const reg = fakeRegistration({ waiting: fakeWorker('installed') });
		vi.stubGlobal('navigator', {
			...navigator,
			serviceWorker: { getRegistration: vi.fn().mockResolvedValue(reg) }
		});
		try {
			const { appUpdate, checkAppUpdate, initAppUpdate } = await import('./appUpdate.svelte');
			initAppUpdate();
			await vi.waitFor(() => expect(appUpdate.supported).toBe(true));
			await expect(checkAppUpdate()).resolves.toBe('available');
			expect(appUpdate.pending).toBe(true);
		} finally {
			script.remove();
		}
	});
});
