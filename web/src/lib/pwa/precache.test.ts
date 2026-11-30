import { describe, expect, it, vi } from 'vitest';
import { precache } from './precache';

function fakeCache(add: (url: string) => Promise<void>) {
	return { add: vi.fn(add) } as unknown as Cache;
}

describe('precache', () => {
	it('кладёт все файлы и сообщает ход от 0 до конца', async () => {
		const urls = ['a.js', 'b.js', 'c.js'];
		const added: string[] = [];
		const cache = fakeCache(async (url) => {
			added.push(url);
		});
		const progress: Array<[number, number]> = [];
		await precache(
			cache,
			urls.map((url) => ({ url })),
			(done, total) => progress.push([done, total])
		);
		expect(added.sort()).toEqual([...urls].sort());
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

	it('отказ называет файл и не даёт установке пройти', async () => {
		const cache = fakeCache(async (url) => {
			if (url === 'broken.js') throw new TypeError('Failed to fetch');
		});
		await expect(
			precache(cache, [{ url: 'ok.js' }, { url: 'broken.js' }, { url: 'late.js' }])
		).rejects.toThrow(/broken\.js/);
	});

	it('пустой список — не падение и один нулевой отчёт', async () => {
		const cache = fakeCache(async () => {});
		const progress: Array<[number, number]> = [];
		await precache(cache, [], (done, total) => progress.push([done, total]));
		expect(progress).toEqual([[0, 0]]);
	});
});
