import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiJson } from '$lib/api/client';
import { readCachedSnapshot } from '$lib/api/snapshots';
import type { FeedPost } from './types';
import { findPostDeep } from './feed';

vi.mock('$lib/api/client', () => ({
	apiJson: vi.fn(),
	isAccessError: vi.fn(() => false)
}));

vi.mock('$lib/api/snapshots', () => ({
	readCachedSnapshot: vi.fn(),
	writeCachedSnapshot: vi.fn(async () => {})
}));

function post(id: string): FeedPost {
	return {
		id,
		body: id,
		entry_date: '2026-11-17',
		author_name: 'Аня',
		identity_id: `i-${id}`,
		created_at: '2026-11-17T09:00:00Z',
		event_seq: 1
	};
}

describe('findPostDeep', () => {
	beforeEach(() => {
		vi.mocked(apiJson).mockReset();
		vi.mocked(readCachedSnapshot).mockReset();
	});

	it('берёт уже загруженную запись без сети и кэша', async () => {
		const found = await findPostDeep('https://srv', 'c1', 'p1', [post('p1')]);
		expect(found?.id).toBe('p1');
		expect(readCachedSnapshot).not.toHaveBeenCalled();
		expect(apiJson).not.toHaveBeenCalled();
	});

	it('берёт запись из снимка устройства, если в загруженной ленте её нет', async () => {
		vi.mocked(readCachedSnapshot).mockResolvedValue({
			circle_id: 'c1',
			posts: [post('old')]
		});
		const found = await findPostDeep('https://srv', 'c1', 'old', [post('new')]);
		expect(found?.id).toBe('old');
		expect(apiJson).not.toHaveBeenCalled();
	});

	it('запрашивает старую запись одним запросом, не листая порции ленты', async () => {
		vi.mocked(readCachedSnapshot).mockResolvedValue(undefined);
		vi.mocked(apiJson).mockResolvedValue(post('deep'));
		const found = await findPostDeep('https://srv', 'c1', 'deep', [post('new')]);
		expect(found?.id).toBe('deep');
		expect(apiJson).toHaveBeenCalledTimes(1);
		expect(apiJson).toHaveBeenCalledWith('https://srv', '/circles/c1/posts/deep');
	});

	it('при отказе сервера возвращает undefined, а не бросает', async () => {
		vi.mocked(readCachedSnapshot).mockResolvedValue(undefined);
		vi.mocked(apiJson).mockRejectedValue(new Error('404'));
		expect(await findPostDeep('https://srv', 'c1', 'gone')).toBeUndefined();
	});
});
