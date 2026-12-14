import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LoginPage from '../../routes/+page.svelte';

vi.mock('$app/navigation', () => ({ goto: vi.fn(async () => {}) }));
vi.mock('$lib/navigation/up', () => ({ navigateBack: vi.fn(), closePanel: vi.fn() }));
vi.mock('$lib/session/session.svelte', async (importOriginal) => {
	const real = await importOriginal<typeof import('$lib/session/session.svelte')>();
	return {
		...real,
		initSession: vi.fn(async () => {}),
		loadSessions: vi.fn(async () => [])
	};
});
// Сервер не ответил, но его имя лежит в снимке с прошлого входа (C100).
// `instance` заполнен — по одному ему кнопка была тёмной под плашкой
// «Сервер не отвечает» (C240).
vi.mock('$lib/instance/serverCard', async (importOriginal) => {
	const real = await importOriginal<typeof import('$lib/instance/serverCard')>();
	return {
		...real,
		loadServerCard: vi.fn(async () => ({
			info: {
				name: 'Семейный сервер',
				version: '0.74.1',
				registration_mode: 'invite',
				loopback: false,
				bootstrapped: true,
				code_delivery: 'mail'
			},
			connection: 'unavailable' as const
		}))
	};
});
vi.mock('$lib/auth/auth', async (importOriginal) => {
	const real = await importOriginal<typeof import('$lib/auth/auth')>();
	return { ...real, sendAuthCode: vi.fn(async () => ({ codeSentAt: Date.now() })) };
});

describe('вход при недоступном сервере', () => {
	let target: HTMLElement | undefined;
	let instance: ReturnType<typeof mount> | undefined;

	afterEach(async () => {
		if (instance) await unmount(instance);
		instance = undefined;
		target?.remove();
		target = undefined;
	});

	it('кнопка «Получить код» заблокирована, Enter код не отправляет', async () => {
		const { sendAuthCode } = await import('$lib/auth/auth');
		vi.mocked(sendAuthCode).mockClear();

		target = document.createElement('div');
		document.body.append(target);
		instance = mount(LoginPage, { target });

		await vi.waitFor(() => {
			flushSync();
			expect(target?.textContent).toContain('Сервер не отвечает');
		});

		const button = target?.querySelector<HTMLButtonElement>('button.btn');
		expect(button?.textContent?.trim()).toBe('Получить код');
		expect(button?.disabled).toBe(true);
		// Нажатие не обходит disabled: разметка и состояние совпадают.
		flushSync();
		expect(button?.getAttribute('disabled')).not.toBeNull();

		const input = target?.querySelector<HTMLInputElement>('input[type="email"]');
		expect(input).toBeTruthy();
		input!.value = 'mix.public@ya.ru';
		input!.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
		input!.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
		);
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(sendAuthCode).not.toHaveBeenCalled();
	});
});
