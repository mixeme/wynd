import { afterEach, describe, expect, it, vi } from 'vitest';

// getMediaUrl тянет блоб через сеть — в тестах подменяем: важно поведение кэша.
vi.mock('$lib/media/objectUrl', () => ({
	getMediaUrl: vi.fn(async (_origin: string, blobId: string) => `blob:${blobId}`)
}));

import { getMediaUrl } from '$lib/media/objectUrl';
import {
	applyAvatarEvent,
	avatarFor,
	clearAvatarCache,
	ensureAvatar,
	forgetAvatar,
	hasAvatar,
	rememberAvatar
} from './avatars.svelte';

const ORIGIN = 'https://circle.example.org';
const OTHER = 'https://other.example.org';

afterEach(() => {
	clearAvatarCache();
	vi.mocked(getMediaUrl).mockClear();
});

describe('avatarFor', () => {
	it('пусто, пока аватар не загружен', () => {
		expect(avatarFor(ORIGIN, 'face-1')).toBeUndefined();
	});

	it('отдаёт адрес по паре «сервер + лицо»', () => {
		rememberAvatar(ORIGIN, 'face-1', 'blob-a', 'blob:blob-a');
		expect(avatarFor(ORIGIN, 'face-1')).toBe('blob:blob-a');
		// Тот же лицевой id на другом сервере — другой ключ.
		expect(avatarFor(OTHER, 'face-1')).toBeUndefined();
	});

	it('без лица адреса нет: пустая строка и undefined не превращаются в общий ключ', () => {
		rememberAvatar(ORIGIN, 'face-1', 'blob-a', 'blob:blob-a');
		expect(avatarFor(ORIGIN, '')).toBeUndefined();
		expect(avatarFor(ORIGIN, undefined)).toBeUndefined();
	});
});

describe('rememberAvatar', () => {
	it('перезаписывает прежний блоб того же лица', () => {
		rememberAvatar(ORIGIN, 'face-1', 'blob-old', 'blob:blob-old');
		rememberAvatar(ORIGIN, 'face-1', 'blob-new', 'blob:blob-new');
		expect(avatarFor(ORIGIN, 'face-1')).toBe('blob:blob-new');
		expect(hasAvatar(ORIGIN, 'face-1', 'blob-new')).toBe(true);
		expect(hasAvatar(ORIGIN, 'face-1', 'blob-old')).toBe(false);
	});

	it('пустой адрес и пустое лицо запись не создают', () => {
		rememberAvatar(ORIGIN, 'face-1', 'blob-a', '');
		rememberAvatar(ORIGIN, '', 'blob-a', 'blob:blob-a');
		expect(avatarFor(ORIGIN, 'face-1')).toBeUndefined();
		expect(avatarFor(ORIGIN, '')).toBeUndefined();
	});
});

describe('forgetAvatar', () => {
	it('убирает запись — следующий кадр покажет инициалы', () => {
		rememberAvatar(ORIGIN, 'face-1', 'blob-a', 'blob:blob-a');
		forgetAvatar(ORIGIN, 'face-1');
		expect(avatarFor(ORIGIN, 'face-1')).toBeUndefined();
	});

	it('несуществующая запись — не ошибка', () => {
		expect(() => forgetAvatar(ORIGIN, 'nobody')).not.toThrow();
		expect(() => forgetAvatar(ORIGIN, '')).not.toThrow();
	});
});

describe('ensureAvatar', () => {
	it('первая загрузка: тянет блоб и запоминает', async () => {
		const url = await ensureAvatar(ORIGIN, 'face-1', 'blob-a');
		expect(url).toBe('blob:blob-a');
		expect(getMediaUrl).toHaveBeenCalledTimes(1);
		expect(avatarFor(ORIGIN, 'face-1')).toBe('blob:blob-a');
	});

	it('тот же блоб второй раз не скачивается', async () => {
		await ensureAvatar(ORIGIN, 'face-1', 'blob-a');
		await ensureAvatar(ORIGIN, 'face-1', 'blob-a');
		expect(getMediaUrl).toHaveBeenCalledTimes(1);
	});

	it('новый блоб перезапрашивается и обновляет адрес', async () => {
		await ensureAvatar(ORIGIN, 'face-1', 'blob-old');
		const url = await ensureAvatar(ORIGIN, 'face-1', 'blob-new');
		expect(url).toBe('blob:blob-new');
		expect(getMediaUrl).toHaveBeenCalledTimes(2);
		expect(avatarFor(ORIGIN, 'face-1')).toBe('blob:blob-new');
	});

	it('сеть упала: прежний адрес остаётся, ошибка не выходит наружу', async () => {
		rememberAvatar(ORIGIN, 'face-1', 'blob-old', 'blob:blob-old');
		vi.mocked(getMediaUrl).mockRejectedValueOnce(new Error('offline'));
		const url = await ensureAvatar(ORIGIN, 'face-1', 'blob-new');
		expect(url).toBe('blob:blob-old');
		expect(avatarFor(ORIGIN, 'face-1')).toBe('blob:blob-old');
	});

	it('без блоба или лица — пустая строка без запроса', async () => {
		expect(await ensureAvatar(ORIGIN, 'face-1', '')).toBe('');
		expect(await ensureAvatar(ORIGIN, '', 'blob-a')).toBe('');
		expect(getMediaUrl).not.toHaveBeenCalled();
	});
});

describe('applyAvatarEvent', () => {
	it('avatar_set обновляет кэш на новый блоб', async () => {
		rememberAvatar(ORIGIN, 'face-1', 'blob-old', 'blob:blob-old');
		applyAvatarEvent(ORIGIN, 'face-1', 'blob-new');
		await vi.waitFor(() => expect(avatarFor(ORIGIN, 'face-1')).toBe('blob:blob-new'));
	});

	it('avatar_cleared убирает фото — останутся инициалы', () => {
		rememberAvatar(ORIGIN, 'face-1', 'blob-a', 'blob:blob-a');
		applyAvatarEvent(ORIGIN, 'face-1', undefined);
		expect(avatarFor(ORIGIN, 'face-1')).toBeUndefined();
	});
});
