import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PayPage from '../../routes/pay/+page.svelte';
import type { PayStatus } from './pay';

vi.mock('$app/navigation', () => ({
	goto: vi.fn(async () => {}),
	beforeNavigate: vi.fn(),
	afterNavigate: vi.fn()
}));
vi.mock('$app/state', () => ({
	page: { url: new URL('http://localhost/pay?server=dacha') }
}));
vi.mock('$lib/navigation/up', () => ({ navigateBack: vi.fn(), closePanel: vi.fn() }));
vi.mock('$lib/navigation/afterLogin', () => ({ goToLogin: vi.fn() }));
vi.mock('$lib/auth/auth', () => ({ authErrorHint: (err: unknown) => String(err) }));

const SESSION = {
	origin: 'https://dacha.example.ru',
	name: 'Дача',
	email: 'a@example.com'
};
vi.mock('$lib/session/session.svelte', async (importOriginal) => {
	const real = await importOriginal<typeof import('$lib/session/session.svelte')>();
	return {
		...real,
		initSession: vi.fn(async () => {}),
		loadSessions: vi.fn(async () => [SESSION])
	};
});
vi.mock('$lib/pay/closed.svelte', () => ({
	sessionForParam: vi.fn(() => SESSION)
}));

const status: PayStatus = {
	required: true,
	expires_at: null,
	expired: false,
	pending: false,
	requisites: 'перевод на карту',
	has_requisites: true,
	banner: null,
	dismissed: false,
	reminder: false
};
vi.mock('$lib/pay/pay', () => ({
	fetchPayStatus: vi.fn(async () => status),
	submitPayRequest: vi.fn(async () => {})
}));
vi.mock('$lib/journal/posts', () => ({
	fetchCompression: vi.fn(async () => ({ attachment_max_bytes: 104_857_600 })),
	uploadBlob: vi.fn(async () => 'blob-1')
}));
vi.mock('$lib/media/compress', () => ({
	isImageFile: () => true,
	compressImage: async () => ({ size: 1024 }),
	fileToQueueBuffer: async () => ({ size: 0 })
}));

// C166: с /pay уходим заменой записи. Иначе экран оплаты остаётся в истории
// стеной: «Назад» с «Ждём ответа» шагает на /pay, тот видит pending и снова
// уводит на улицу — вспышка и растущая история, к прошлым экранам не вернуться.
describe('уход с /pay заменяет запись истории', () => {
	let target: HTMLElement | undefined;
	let instance: ReturnType<typeof mount> | undefined;

	beforeEach(async () => {
		const { goto } = await import('$app/navigation');
		vi.mocked(goto).mockClear();
	});

	afterEach(async () => {
		if (instance) await unmount(instance);
		instance = undefined;
		target?.remove();
		target = undefined;
	});

	function mountPage(): HTMLElement {
		target = document.createElement('div');
		document.body.append(target);
		instance = mount(PayPage, { target });
		return target;
	}

	it('после отправки заявки улица заменяет /pay', { timeout: 8000 }, async () => {
		const { goto } = await import('$app/navigation');
		const root = mountPage();

		const input = await vi.waitFor(() => {
			flushSync();
			const el = root.querySelector<HTMLInputElement>('input.file-picker');
			expect(el).toBeTruthy();
			return el as HTMLInputElement;
		});
		const file = new File(['shot'], 'shot.png', { type: 'image/png' });
		Object.defineProperty(input, 'files', { value: [file], configurable: true });
		input.dispatchEvent(new Event('change', { bubbles: true }));
		await vi.waitFor(() => {
			flushSync();
			expect(root.textContent).toContain('shot.png');
		});

		const submit = await vi.waitFor(() => {
			flushSync();
			const el = [...root.querySelectorAll('button')].find((b) =>
				b.textContent?.includes('Отправить заявку')
			);
			expect(el).toBeTruthy();
			return el as HTMLButtonElement;
		});
		submit.click();

		await vi.waitFor(() => {
			expect(goto).toHaveBeenCalledWith('/circles', { replaceState: true });
		});
	});

	it('уже отправленная заявка: улица заменяет /pay', { timeout: 8000 }, async () => {
		const { fetchPayStatus } = await import('$lib/pay/pay');
		vi.mocked(fetchPayStatus).mockResolvedValueOnce({ ...status, pending: true });
		const { goto } = await import('$app/navigation');
		mountPage();
		await vi.waitFor(() => {
			expect(goto).toHaveBeenCalledWith('/circles', { replaceState: true });
		});
	});
});
