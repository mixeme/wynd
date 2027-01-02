import type { ExifHints } from './exif';

/**
 * Дата съёмки ролика (A14, владелец 2026-10-23): камера телефона пишет её в
 * заголовок MP4 / MOV (`creationTime` контейнера, читает `mediabunny` лениво).
 * Нет даты (ролик из браузера, WebM без даты) или ошибка разбора — пусто: день
 * остаётся сегодняшним, как раньше.
 */

/** Время создания контейнера; нулевой `creationTime` и ошибки разбора — undefined. */
export async function mp4CreationTime(file: Blob): Promise<Date | undefined> {
	try {
		const { ALL_FORMATS, BlobSource, Input } = await import('mediabunny');
		const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
		try {
			const creationTime = (await input.getMetadataTags()).creationTime;
			if (!(creationTime instanceof Date) || Number.isNaN(creationTime.getTime())) return undefined;
			return creationTime;
		} finally {
			input.dispose();
		}
	} catch {
		return undefined;
	}
}

/** Подсказка дня по ролику — того же вида, что `readExif` у снимка. */
export async function readVideoDate(file: Blob, now = new Date()): Promise<ExifHints> {
	try {
		const at = await mp4CreationTime(file);
		// Нули и чепуха в заголовке бывают: дату раньше 2000 года и из будущего
		// (с допуском сутки) не берём.
		if (!at || at.getUTCFullYear() < 2000 || at.getTime() > now.getTime() + 86_400_000) return {};
		const y = at.getFullYear();
		const m = String(at.getMonth() + 1).padStart(2, '0');
		const d = String(at.getDate()).padStart(2, '0');
		return { captured_at: at.toISOString(), entry_date: `${y}-${m}-${d}` };
	} catch {
		return {};
	}
}
