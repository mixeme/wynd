import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JoinPage from '../../routes/join/+page.svelte';
import type { InstanceInfo } from '$lib/auth/auth';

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
	return { ...real, loadSessions: vi.fn(async () => []) };
});

const openInfo: InstanceInfo = {
	name: 'Проверяемый сервер',
	version: '0.78.0',
	registration_mode: 'open',
	loopback: false,
	bootstrapped: true,
	code_delivery: 'mail'
};

vi.mock('$lib/instance/serverCard', async (importOriginal) => {
	const real = await importOriginal<typeof import('$lib/instance/serverCard')>();
	return {
		...real,
		loadServerCard: vi.fn(async () => ({ info: openInfo }))
	};
});
vi.mock('$lib/auth/auth', async (importOriginal) => {
	const real = await importOriginal<typeof import('$lib/auth/auth')>();
	return { ...real, sendAuthCode: vi.fn(async () => ({ codeSentAt: Date.now() })) };
});
vi.mock('$lib/auth/links', async (importOriginal) => {
	const real = await importOriginal<typeof import('$lib/auth/links')>();
	return { ...real, decodeQrFromFile: vi.fn(async () => '') };
});

describe('/join — единое поле «Адрес сервера или приглашение» (план 88)', () => {
	let target: HTMLElement | undefined;
	let instance: ReturnType<typeof mount> | undefined;

	const addrInput = () => target!.querySelector<HTMLInputElement>('input[type="text"]')!;
	const emailInput = () => target!.querySelector<HTMLInputElement>('input[type="email"]')!;
	const codeButton = () =>
		Array.from(target!.querySelectorAll('button')).find(
			(b) => b.textContent?.trim() === 'Получить код'
		)!;

	function setFieldText(el: HTMLInputElement, text: string) {
		el.value = text;
		el.dispatchEvent(new Event('input', { bubbles: true }));
	}

	function paste(el: HTMLInputElement, text: string): boolean {
		const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
		Object.defineProperty(event, 'clipboardData', {
			value: { getData: (type: string) => (type === 'text' || type === 'text/plain' ? text : '') }
		});
		return el.dispatchEvent(event);
	}

	beforeEach(() => {
		sessionStorage.clear();
		localStorage.clear();
	});

	afterEach(async () => {
		if (instance) await unmount(instance);
		instance = undefined;
		target?.remove();
		target = undefined;
		vi.clearAllMocks();
	});

	async function mountJoin() {
		target = document.createElement('div');
		document.body.append(target);
		instance = mount(JoinPage, { target });
		await vi.waitFor(() => {
			flushSync();
			expect(target!.querySelector<HTMLInputElement>('input[type="text"]')).toBeTruthy();
		});
	}

	it('пустой старт: без автоподстановки и проверки адреса, одно поле, кнопка кода пассивна', async () => {
		const { loadServerCard } = await import('$lib/instance/serverCard');
		const { goto } = await import('$app/navigation');
		await mountJoin();
		flushSync();

		expect(addrInput().value).toBe('');
		expect(addrInput().placeholder).toBe('wynd.example.org');
		expect(target!.textContent).not.toContain('Есть приглашение');
		expect(target!.textContent).not.toContain('Дом Ани');
		expect(codeButton().disabled).toBe(true);
		expect(vi.mocked(loadServerCard)).not.toHaveBeenCalled();
		expect(goto).not.toHaveBeenCalled();
	});

	it('чистый путь: адрес → проверка → почта → код; ручная правка адреса блокирует старый код', async () => {
		const { loadServerCard } = await import('$lib/instance/serverCard');
		const { sendAuthCode } = await import('$lib/auth/auth');
		await mountJoin();

		setFieldText(addrInput(), 'first.example.org');
		flushSync();
		expect(codeButton().disabled).toBe(true);

		addrInput().dispatchEvent(new Event('change', { bubbles: true }));
		await vi.waitFor(() => {
			flushSync();
			expect(codeButton().disabled).toBe(false);
			expect(target!.textContent).toContain('Проверяемый сервер');
		});
		expect(vi.mocked(loadServerCard)).toHaveBeenCalledWith('https://first.example.org');

		// Текст поменялся без blur: код на старый сервер уже не уходит.
		setFieldText(addrInput(), 'second.example.org');
		flushSync();
		expect(codeButton().disabled).toBe(true);
		codeButton().click();
		expect(sendAuthCode).not.toHaveBeenCalled();

		addrInput().dispatchEvent(new Event('change', { bubbles: true }));
		await vi.waitFor(() => {
			flushSync();
			expect(codeButton().disabled).toBe(false);
		});

		setFieldText(emailInput(), 'anya@example.com');
		flushSync();
		codeButton().click();
		await vi.waitFor(() => {
			expect(sendAuthCode).toHaveBeenCalledTimes(1);
		});
		expect(vi.mocked(sendAuthCode).mock.calls[0][0]).toMatchObject({
			origin: 'https://second.example.org',
			email: 'anya@example.com'
		});
	});

	it('вставка ссылки быстрого входа подставляет адрес и почту и проходит проверку сервера', async () => {
		const { sendAuthCode } = await import('$lib/auth/auth');
		const { goto } = await import('$app/navigation');
		await mountJoin();

		const notPrevented = paste(
			addrInput(),
			'https://link.example.org:8443/?email=qr%40example.com'
		);
		expect(notPrevented).toBe(false);

		await vi.waitFor(() => {
			flushSync();
			expect(addrInput().value).toBe('link.example.org:8443');
			expect(emailInput().value).toBe('qr@example.com');
			expect(codeButton().disabled).toBe(false);
		});
		expect(goto).not.toHaveBeenCalled();

		codeButton().click();
		await vi.waitFor(() => expect(sendAuthCode).toHaveBeenCalledOnce());
		expect(vi.mocked(sendAuthCode).mock.calls[0][0]).toMatchObject({
			origin: 'https://link.example.org:8443',
			email: 'qr@example.com'
		});
	});

	it('чужое приглашение — подсказка без перехода и без смены сервера (вставка и фото)', async () => {
		const { goto } = await import('$app/navigation');
		const { decodeQrFromFile } = await import('$lib/auth/links');
		await mountJoin();
		setFieldText(addrInput(), 'home.example.org');
		flushSync();

		const notPrevented = paste(addrInput(), 'https://other.example.org/invite/tok123');
		expect(notPrevented).toBe(false);
		await vi.waitFor(() => {
			flushSync();
			expect(target!.textContent).toContain(
				'Ссылка ведёт на другой сервер (https://other.example.org) — откройте её там'
			);
		});
		expect(addrInput().value).toBe('home.example.org');
		expect(goto).not.toHaveBeenCalled();

		// Фото с QR чужого приглашения — та же подсказка через тот же разбор.
		vi.mocked(decodeQrFromFile).mockResolvedValueOnce('https://other.example.org/invite/photo99');
		const fileInput = target!.querySelector<HTMLInputElement>('input[type="file"]')!;
		Object.defineProperty(fileInput, 'files', {
			value: [new File(['x'], 'qr.png', { type: 'image/png' })],
			configurable: true
		});
		fileInput.dispatchEvent(new Event('change', { bubbles: true }));
		await vi.waitFor(() => {
			flushSync();
			expect(target!.textContent).toContain('Ссылка ведёт на другой сервер');
		});
		expect(goto).not.toHaveBeenCalled();
	});

	it('ссылка-приглашение вставкой и вручную набранная по Enter ведёт на штатный путь приглашения', async () => {
		const { goto } = await import('$app/navigation');
		await mountJoin();
		const here = window.location.origin;

		paste(addrInput(), `${here}/invite/abc12345`);
		await vi.waitFor(() => expect(goto).toHaveBeenCalledWith('/invite/abc12345'));

		vi.mocked(goto).mockClear();
		setFieldText(addrInput(), `${here}/invite/manual999`);
		addrInput().dispatchEvent(
			new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
		);
		await vi.waitFor(() => expect(goto).toHaveBeenCalledWith('/invite/manual999'));
	});

	it('QR с фото ссылкой быстрого входа подставляет адрес и почту как вставка', async () => {
		const { decodeQrFromFile } = await import('$lib/auth/links');
		vi.mocked(decodeQrFromFile).mockResolvedValueOnce(
			'https://camera.example.org/?email=photo%40example.com'
		);
		await mountJoin();

		const fileInput = target!.querySelector<HTMLInputElement>('input[type="file"]')!;
		Object.defineProperty(fileInput, 'files', {
			value: [new File(['x'], 'login-qr.png', { type: 'image/png' })],
			configurable: true
		});
		fileInput.dispatchEvent(new Event('change', { bubbles: true }));
		await vi.waitFor(() => {
			flushSync();
			expect(addrInput().value).toBe('camera.example.org');
			expect(emailInput().value).toBe('photo@example.com');
			expect(codeButton().disabled).toBe(false);
		});
	});

	it('при закрытой регистрации кнопки QR остаются доступны, старого блока приглашения нет', async () => {
		const { loadServerCard } = await import('$lib/instance/serverCard');
		vi.mocked(loadServerCard).mockResolvedValueOnce({
			info: { ...openInfo, name: 'Закрытый дом', registration_mode: 'closed' }
		});
		await mountJoin();

		setFieldText(addrInput(), 'closed.example.org');
		addrInput().dispatchEvent(new Event('change', { bubbles: true }));
		await vi.waitFor(() => {
			flushSync();
			expect(target!.textContent).toContain('Регистрация на этом сервере закрыта.');
		});

		const labels = Array.from(target!.querySelectorAll('button')).map((b) => b.textContent?.trim());
		expect(labels).toContain('Сканировать QR-код');
		expect(labels).toContain('Фото с QR-кодом');
		expect(codeButton().disabled).toBe(false);
		expect(target!.querySelectorAll('input[type="text"]').length).toBe(1);
	});
});
