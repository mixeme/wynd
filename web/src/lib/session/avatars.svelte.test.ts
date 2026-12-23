import { afterEach, describe, expect, it, vi } from 'vitest';

// Кэш медиа подменяем: важно поведение кэша лиц. liveMediaUrl отвечает по
// словарю живых адресов — отозванный адрес из него пропадает, как в настоящем
// кэше при вытеснении по бюджету (MED-1).
const live = new Map<string, string>();

vi.mock('$lib/media/objectUrl', () => ({
	getMediaUrl: vi.fn(async (_origin: string, blobId: string) => {
		const url = `blob:${blobId}`;
		live.set(blobId, url);
		return url;
	}),
	liveMediaUrl: vi.fn((_origin: string, blobId: string) => live.get(blobId))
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

/** Адрес в настоящем кэше медиа создаёт getMediaUrl; в тесте делаем то же. */
function seed(blobId: string): string {
	const url = `blob:${blobId}`;
	live.set(blobId, url);
	return url;
}

afterEach(() => {
	clearAvatarCache();
	live.clear();
	// Сбрасываем и реализацию мока: тест «сеть упала» ставит mockRejectedValue.
	vi.mocked(getMediaUrl).mockReset();
	vi.mocked(getMediaUrl).mockImplementation(async (_origin: string, blobId: string) => {
		const url = `blob:${blobId}`;
		live.set(blobId, url);
		return url;
	});
});

describe('avatarFor', () => {
	it('пусто, пока аватар не загружен', () => {
		expect(avatarFor(ORIGIN, 'face-1')).toBeUndefined();
	});

	it('отдаёт адрес по паре «сервер + лицо»', () => {
		rememberAvatar(ORIGIN, 'face-1', 'blob-a', seed('blob-a'));
		expect(avatarFor(ORIGIN, 'face-1')).toBe('blob:blob-a');
		// Тот же лицевой id на другом сервере — другой ключ.
		expect(avatarFor(OTHER, 'face-1')).toBeUndefined();
	});

	it('без лица адреса нет: пустая строка и undefined не превращаются в общий ключ', () => {
		rememberAvatar(ORIGIN, 'face-1', 'blob-a', seed('blob-a'));
		expect(avatarFor(ORIGIN, '')).toBeUndefined();
		expect(avatarFor(ORIGIN, undefined)).toBeUndefined();
	});

	// Регресс 23.12 (битая картинка в ленте): кэш медиа отзывает адрес под
	// бюджетом или при смене фото, а кэш лиц держал его как рабочий.
	it('адрес, отозванный кэшем медиа, не отдаётся — инициалы вместо битой картинки', () => {
		rememberAvatar(ORIGIN, 'face-1', 'blob-a', seed('blob-a'));
		live.delete('blob-a');
		expect(hasAvatar(ORIGIN, 'face-1', 'blob-a')).toBe(false);
		expect(avatarFor(ORIGIN, 'face-1')).toBeUndefined();
	});

	// Замечание владельца 23.12: инициалы — только пока грузим актуальное фото,
	// а не навсегда до переоткрытия круга. Блоб уже на устройстве (IDB).
	it('отозванный адрес перезапрашивается сразу — инициалы на время загрузки, затем фото', async () => {
		rememberAvatar(ORIGIN, 'face-1', 'blob-a', seed('blob-a'));
		live.delete('blob-a');
		expect(avatarFor(ORIGIN, 'face-1')).toBeUndefined();
		await vi.waitFor(() => expect(avatarFor(ORIGIN, 'face-1')).toBe('blob:blob-a'));
		expect(getMediaUrl).toHaveBeenCalledTimes(1);
	});

	it('повторные обращения во время загрузки не множат запросы', async () => {
		rememberAvatar(ORIGIN, 'face-1', 'blob-a', seed('blob-a'));
		live.delete('blob-a');
		avatarFor(ORIGIN, 'face-1');
		avatarFor(ORIGIN, 'face-1');
		avatarFor(ORIGIN, 'face-1');
		await vi.waitFor(() => expect(avatarFor(ORIGIN, 'face-1')).toBe('blob:blob-a'));
		expect(getMediaUrl).toHaveBeenCalledTimes(1);
	});

	it('если блоб недоступен — пауза перед повтором, не шторм запросов', async () => {
		rememberAvatar(ORIGIN, 'face-1', 'blob-a', seed('blob-a'));
		live.delete('blob-a');
		vi.mocked(getMediaUrl).mockRejectedValue(new Error('offline'));
		avatarFor(ORIGIN, 'face-1');
		await vi.waitFor(() => expect(getMediaUrl).toHaveBeenCalledTimes(1));
		avatarFor(ORIGIN, 'face-1');
		expect(getMediaUrl).toHaveBeenCalledTimes(1);
	});
});

describe('rememberAvatar', () => {
	it('перезаписывает прежний блоб того же лица', () => {
		rememberAvatar(ORIGIN, 'face-1', 'blob-old', seed('blob-old'));
		rememberAvatar(ORIGIN, 'face-1', 'blob-new', seed('blob-new'));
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
		rememberAvatar(ORIGIN, 'face-1', 'blob-a', seed('blob-a'));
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
		rememberAvatar(ORIGIN, 'face-1', 'blob-old', seed('blob-old'));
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
		rememberAvatar(ORIGIN, 'face-1', 'blob-old', seed('blob-old'));
		applyAvatarEvent(ORIGIN, 'face-1', 'blob-new');
		await vi.waitFor(() => expect(avatarFor(ORIGIN, 'face-1')).toBe('blob:blob-new'));
	});

	it('avatar_cleared убирает фото — останутся инициалы', () => {
		rememberAvatar(ORIGIN, 'face-1', 'blob-a', seed('blob-a'));
		applyAvatarEvent(ORIGIN, 'face-1', undefined);
		expect(avatarFor(ORIGIN, 'face-1')).toBeUndefined();
	});
});
