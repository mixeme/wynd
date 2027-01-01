import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LoginPage from '../../routes/+page.svelte';
import JoinPage from '../../routes/join/+page.svelte';

vi.mock('$app/state', () => ({
	page: { url: new URL('https://server.example/join?from=servers') }
}));
vi.mock('$lib/session/addServer', () => ({ ADD_SERVER_IN_APP: true }));

vi.mock('$app/navigation', () => ({
	goto: vi.fn(async () => {}),
	beforeNavigate: vi.fn(),
	afterNavigate: vi.fn()
}));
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

	it('при добавлении сервера из кеша плашка и кнопка отражают связь, а не режим приёма новых', async () => {
		const { loadServerCard } = await import('$lib/instance/serverCard');
		const { sendAuthCode } = await import('$lib/auth/auth');
		vi.mocked(sendAuthCode).mockClear();
		vi.mocked(loadServerCard).mockClear();
		target = document.createElement('div');
		document.body.append(target);
		instance = mount(JoinPage, { target });
		const button = () =>
			Array.from(target!.querySelectorAll('button')).find(
				(b) => b.textContent?.trim() === 'Получить код'
			)!;
		// Пустой старт «Войти на сервер»: адрес не подставлен и не проверен.
		await vi.waitFor(() => {
			flushSync();
			expect(target?.querySelector<HTMLInputElement>('input[type="text"]')?.value).toBe('');
			expect(button().disabled).toBe(true);
		});
		expect(vi.mocked(loadServerCard).mock.calls.length).toBe(0);

		const addrInput = target.querySelector<HTMLInputElement>('input[type="text"]')!;
		addrInput.value = 'family.example.org';
		addrInput.dispatchEvent(new Event('input', { bubbles: true }));
		addrInput.dispatchEvent(new Event('change', { bubbles: true }));
		await vi.waitFor(() => {
			flushSync();
			expect(target?.textContent).toContain('Сервер не отвечает');
			expect(button().disabled).toBe(true);
		});
		const email = target.querySelector<HTMLInputElement>('input[type="email"]')!;
		email.value = 'test@example.org';
		email.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
		email.dispatchEvent(
			new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
		);
		expect(sendAuthCode).not.toHaveBeenCalled();
		const cached = await loadServerCard('');
		vi.mocked(loadServerCard).mockClear();
		let resolveCheck!: (card: Awaited<ReturnType<typeof loadServerCard>>) => void;
		vi.mocked(loadServerCard).mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					resolveCheck = resolve;
				})
		);
		addrInput.value = 'family.example.org:8443';
		addrInput.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
		// Пока текст не перепроверен, даже с прошлым instance кнопка пассивна.
		expect(button().disabled).toBe(true);
		addrInput.dispatchEvent(new Event('change', { bubbles: true }));
		await vi.waitFor(() => {
			flushSync();
			expect(resolveCheck).toBeTypeOf('function');
		});
		expect(button().disabled).toBe(true);
		resolveCheck({ info: cached.info });
		await vi.waitFor(() => {
			flushSync();
			expect(button().disabled).toBe(false);
		});
	});

	it('устаревший сервер показывает предупреждение, но не запирает вход (C123/§34)', async () => {
		const { loadServerCard } = await import('$lib/instance/serverCard');
		const { sendAuthCode } = await import('$lib/auth/auth');
		vi.mocked(sendAuthCode).mockClear();
		vi.mocked(loadServerCard).mockResolvedValueOnce({
			info: {
				name: 'Старый сервер',
				version: '0.77.0',
				registration_mode: 'invite',
				loopback: false,
				bootstrapped: true,
				code_delivery: 'mail'
			},
			connection: 'outdated' as const
		});
		target = document.createElement('div');
		document.body.append(target);
		instance = mount(JoinPage, { target });
		const button = () =>
			Array.from(target!.querySelectorAll('button')).find(
				(b) => b.textContent?.trim() === 'Получить код'
			)!;
		const addrInput = target.querySelector<HTMLInputElement>('input[type="text"]')!;
		addrInput.value = 'old.example.org';
		addrInput.dispatchEvent(new Event('input', { bubbles: true }));
		addrInput.dispatchEvent(new Event('change', { bubbles: true }));
		await vi.waitFor(() => {
			flushSync();
			expect(target?.textContent).toContain('Сервер устарел');
			expect(button().disabled).toBe(false);
		});
		expect(target.textContent).not.toContain('Обновите сервер — и вход откроется');

		const email = target.querySelector<HTMLInputElement>('input[type="email"]')!;
		email.value = 'test@example.org';
		email.dispatchEvent(new Event('input', { bubbles: true }));
		flushSync();
		button().click();
		await vi.waitFor(() => expect(sendAuthCode).toHaveBeenCalledOnce());
	});
});
