import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadServerCard, loadServerCardCached, registrationCaption } from './serverCard';
import { fetchInstance } from '$lib/auth/auth';
import { getSnapshot, putSnapshot } from '$lib/idb/db';

vi.mock('$lib/auth/auth', () => ({ fetchInstance: vi.fn() }));
vi.mock('$lib/idb/db', () => ({
	getSnapshot: vi.fn(),
	putSnapshot: vi.fn(),
	snapshotKey: (origin: string, kind: string, id: string) => `${origin}:${kind}:${id}`
}));
const known = {
	name: 'Дом Ани',
	registration_mode: 'invite' as const,
	allow_name_erasure: true,
	version: '0.78.0',
	loopback: false,
	bootstrapped: true
};
beforeEach(() => {
	vi.resetAllMocks();
	vi.mocked(putSnapshot).mockResolvedValue();
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('server card information', () => {
	it('различает закрытую регистрацию и приглашения', () => {
		expect((['open', 'invite', 'closed'] as const).map(registrationCaption)).toEqual([
			'Открыт для новых',
			'Только по приглашению',
			'Регистрация закрыта'
		]);
	});
	// Сбой связи не превращает подтверждённую возможность в false.
	it('сохраняет известное имя и GDPR при недоступном сервере', async () => {
		vi.mocked(getSnapshot).mockResolvedValue({ data: known, fetched_at: 1 });
		vi.mocked(fetchInstance).mockRejectedValue(new Error('offline'));
		expect(await loadServerCard('https://one.example')).toEqual({
			info: known,
			connection: 'unavailable'
		});
	});
	// Сохранённые сведения другого origin не заменяют неизвестность.
	it('не переносит свойства между серверами', async () => {
		vi.mocked(getSnapshot).mockImplementation(async (key) =>
			key.startsWith('https://one.example:') ? { data: known, fetched_at: 1 } : undefined
		);
		vi.mocked(fetchInstance).mockRejectedValue(new Error('offline'));
		expect((await loadServerCard('https://two.example')).info).toBeUndefined();
	});
	it('свежий ответ заменяет прежнюю возможность, а ошибка кэша не скрывает связь', async () => {
		vi.mocked(getSnapshot).mockResolvedValue({ data: known, fetched_at: 1 });
		const fresh = { ...known, name: 'Новое имя', allow_name_erasure: undefined };
		vi.mocked(fetchInstance).mockResolvedValue(fresh);
		vi.mocked(putSnapshot).mockRejectedValue(new Error('no storage'));
		expect(await loadServerCard('', '0.78.0')).toEqual({ info: fresh });
	});

	// C123, шаг 5: сервер без CORS слышен, но браузер не пускает вход с чужого
	// адреса — это «устарел» с corsBlocked (кнопка письма неактивна по факту сети).
	it('старый сервер без CORS распознаётся как устаревший с corsBlocked', async () => {
		vi.mocked(fetchInstance).mockRejectedValue(new TypeError('Failed to fetch'));
		const probe = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
		vi.stubGlobal('fetch', probe);
		expect(await loadServerCard('https://old.example')).toEqual({
			connection: 'outdated',
			corsBlocked: true
		});
		expect(probe).toHaveBeenCalledOnce();
		expect(probe.mock.calls[0][0]).toBe('https://old.example/api/v1/instance');
	});

	// C123, §34 (решение владельца 31.12): любая версия ниже клиента — устарел,
	// но вход НЕ запирается: свежий info возвращается, corsBlocked не ставится.
	it('сервер ниже версии клиента — устаревший, но с открытым входом', async () => {
		const old = { ...known, version: '0.77.5' };
		vi.mocked(fetchInstance).mockResolvedValue(old);
		expect(await loadServerCard('https://old.example', '0.78.0')).toEqual({
			info: old,
			connection: 'outdated'
		});
	});

	it('патч клиента новее сервера тоже показывает предупреждение, а равная версия — нет', async () => {
		const patchOld = { ...known, version: '0.78.0' };
		vi.mocked(fetchInstance).mockResolvedValue(patchOld);
		expect(await loadServerCard('https://patch.example', '0.78.1')).toEqual({
			info: patchOld,
			connection: 'outdated'
		});
		expect(await loadServerCard('https://same.example', '0.78.0')).toEqual({
			info: patchOld
		});
	});

	it('мёртвый сервер остаётся «не отвечает»', async () => {
		vi.mocked(fetchInstance).mockRejectedValue(new TypeError('Failed to fetch'));
		vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network down')));
		expect(await loadServerCard('https://down.example')).toEqual({ connection: 'unavailable' });
	});

	it('HTTP-ошибка живого сервера не считается устареванием', async () => {
		vi.mocked(fetchInstance).mockRejectedValue(new Error('500'));
		const probe = vi.fn();
		vi.stubGlobal('fetch', probe);
		expect(await loadServerCard('https://err.example')).toEqual({ connection: 'unavailable' });
		expect(probe).not.toHaveBeenCalled();
	});
});

// C100, «Серверы»: первый кадр строки рисует снимок, сеть не ждём.
describe('cached server card first frame', () => {
	it('отдаёт снимок, не обращаясь к сети', async () => {
		vi.mocked(getSnapshot).mockResolvedValue({ data: known, fetched_at: 1 });
		expect(await loadServerCardCached('https://one.example')).toEqual({ info: known });
		expect(vi.mocked(fetchInstance)).not.toHaveBeenCalled();
	});
	it('без снимка строка пуста и без признака связи', async () => {
		vi.mocked(getSnapshot).mockResolvedValue(undefined);
		expect(await loadServerCardCached('https://one.example')).toEqual({});
	});
	it('сбой локального хранилища не ломает первый кадр', async () => {
		vi.mocked(getSnapshot).mockRejectedValue(new Error('no storage'));
		expect(await loadServerCardCached('https://one.example')).toEqual({});
	});
});
