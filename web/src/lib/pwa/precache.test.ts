import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchClean, precache } from './precache';

type FakeResponse = {
	ok: boolean;
	status: number;
	redirected: boolean;
	url: string;
};

function resp(init: Partial<FakeResponse> = {}): Response {
	return {
		ok: init.ok ?? true,
		status: init.status ?? 200,
		redirected: init.redirected ?? false,
		url: init.url ?? 'https://wynd.test/x'
	} as unknown as Response;
}

function fakeCache() {
	const puts: Array<[string, Response]> = [];
	return {
		puts,
		put: vi.fn(async (url: string, response: Response) => {
			puts.push([url, response]);
		})
	} as unknown as Cache & { puts: Array<[string, Response]>; put: ReturnType<typeof vi.fn> };
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('precache', () => {
	it('кладёт все файлы и сообщает ход от 0 до конца', async () => {
		const urls = ['a.js', 'b.js', 'c.js'];
		const cache = fakeCache();
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => resp())
		);
		const progress: Array<[number, number]> = [];
		await precache(
			cache,
			urls.map((url) => ({ url })),
			(done, total) => progress.push([done, total])
		);
		expect(cache.puts.map(([url]) => url).sort()).toEqual([...urls].sort());
		// Первый отчёт — «ничего ещё»: строка в настройках показывает ход с нуля.
		expect(progress[0]).toEqual([0, urls.length]);
		expect(progress[progress.length - 1]).toEqual([urls.length, urls.length]);
		// Счёт монотонный и не забегает вперёд.
		let last = -1;
		for (const [done] of progress) {
			expect(done).toBeGreaterThanOrEqual(last);
			last = done;
		}
	});

	it('отказ сети называет файл и не даёт установке пройти', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_input: RequestInfo) => {
				if (String(_input).includes('broken')) throw new TypeError('Failed to fetch');
				return resp();
			})
		);
		await expect(
			precache({ put: vi.fn() } as unknown as Cache, [{ url: 'ok.js' }, { url: 'broken.js' }])
		).rejects.toThrow(/broken\.js/);
	});

	it('не-2xx кладёт ошибку с адресом файла и не кладёт файл в кэш', async () => {
		const cache = fakeCache();
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => resp({ ok: false, status: 500 }))
		);
		await expect(precache(cache, [{ url: 'shell.js' }])).rejects.toThrow(/shell\.js/);
		expect(cache.put).not.toHaveBeenCalled();
	});

	it('redirect-ответ не кладётся: конечный адрес качается отдельно (C201)', async () => {
		const cache = fakeCache();
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(resp({ redirected: true, url: 'https://wynd.test/' }))
			.mockResolvedValueOnce(resp());
		vi.stubGlobal('fetch', fetchMock);
		await precache(cache, [{ url: 'index.html' }]);
		// Второй запрос — к конечному адресу после редиректа, минуя HTTP-кэш.
		expect(fetchMock).toHaveBeenCalledTimes(2);
		const refetch = fetchMock.mock.calls[1][0] as Request | string;
		expect(typeof refetch === 'string' ? refetch : refetch.url).toBe('https://wynd.test/');
		// Ключ — адрес из манифеста, содержимое — начисто скачанный ответ.
		expect(cache.puts).toEqual([['index.html', resp()]]);
	});

	it('redirect-петля — ошибка с адресом файла', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => resp({ redirected: true, url: 'https://wynd.test/' }))
		);
		await expect(fetchClean('index.html')).rejects.toThrow(/redirect loop/);
	});

	it('пустой список — не падение и один нулевой отчёт', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => resp())
		);
		const progress: Array<[number, number]> = [];
		await precache({ put: vi.fn() } as unknown as Cache, [], (done, total) =>
			progress.push([done, total])
		);
		expect(progress).toEqual([[0, 0]]);
	});
});
