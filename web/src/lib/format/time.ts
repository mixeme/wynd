import { WORD, plural } from './plural';

const timeFmt = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });
const dateFmt = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });
const dayYearFmt = new Intl.DateTimeFormat('ru-RU', {
	day: 'numeric',
	month: 'long',
	year: 'numeric'
});

function startOfDay(d: Date): Date {
	return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function daysBetween(a: Date, b: Date): number {
	const ms = startOfDay(a).getTime() - startOfDay(b).getTime();
	return Math.round(ms / 86_400_000);
}

/** Строка-разделитель дня в «Откликах» (3.18): «сегодня», «вчера», «6 августа». */
export function formatDayLabel(iso: string, now: Date = new Date()): string {
	const at = new Date(iso);
	const diff = daysBetween(now, at);
	if (diff === 0) return 'сегодня';
	if (diff === 1) return 'вчера';
	return dateFmt.format(at);
}

/**
 * «Был(а) …» сессии устройства (план 72): только что, N минут/часов назад,
 * вчера, дальше — дата. Пол в приложении не известен — «был(а)».
 */
export function formatSessionSeen(iso: string, now: Date = new Date()): string {
	const at = new Date(iso);
	if (Number.isNaN(at.getTime())) return '';
	const diff = daysBetween(now, at);
	if (diff > 1) return `был(а) ${dateFmt.format(at)}`;
	if (diff === 1) return 'был(а) вчера';
	const minutes = Math.max(0, Math.floor((now.getTime() - at.getTime()) / 60_000));
	if (minutes < 1) return 'был(а) только что';
	if (minutes < 60) {
		return `был(а) ${plural(minutes, ['минуту', 'минуты', 'минут'])} назад`;
	}
	const hours = Math.floor(minutes / 60);
	if (hours < 24) {
		return `был(а) ${plural(hours, ['час', 'часа', 'часов'])} назад`;
	}
	return `был(а) ${dateFmt.format(at)}`;
}

/** Локальный календарный день метки — ключ для разделителей. */
export function localDayKey(iso: string): string {
	const d = new Date(iso);
	return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** Только часы для реплики в обсуждении: «14:20». */
export function formatClock(createdAt: string): string {
	return timeFmt.format(new Date(createdAt));
}

/**
 * Когда запись внесли: «сегодня, 14:20», «20 октября, 14:20». День записи,
 * если он другой, показывается отдельно значком календаря (C49): склейка
 * дня записи со временем внесения давала время, которого не было.
 */
// Мемоизация форматов ленты: сотни карточек форматируют одни и те же даты на
// каждом монтировании и проходе реактивности. У formatPostTime ключ включает
// текущий календарный день — «сегодня/вчера» верны и после полуночи.
const postTimeCache = new Map<string, string>();
const entryDateCache = new Map<string, string>();

function cachedPut(cache: Map<string, string>, key: string, value: string, max: number): string {
	if (cache.size >= max) {
		const oldest = cache.keys().next().value;
		if (oldest !== undefined) cache.delete(oldest);
	}
	cache.set(key, value);
	return value;
}

export function formatPostTime(createdAt: string): string {
	if (!createdAt) return '';
	const now = new Date();
	const key = `${createdAt}|${startOfDay(now).getTime()}`;
	const hit = postTimeCache.get(key);
	if (hit !== undefined) return hit;
	const created = new Date(createdAt);
	const diff = daysBetween(now, created);
	const time = timeFmt.format(created);

	if (diff === 0) return cachedPut(postTimeCache, key, `сегодня, ${time}`, 8192);
	if (diff === 1) return cachedPut(postTimeCache, key, `вчера, ${time}`, 8192);
	return cachedPut(postTimeCache, key, `${dateFmt.format(created)}, ${time}`, 8192);
}

/** Короткая дата для бейджа «задним числом». */
export function formatEntryDate(entryDate: string): string {
	if (!entryDate) return '';
	const hit = entryDateCache.get(entryDate);
	if (hit !== undefined) return hit;
	const [y, m, d] = entryDate.split('-').map(Number);
	const date = new Date(y, m - 1, d);
	// Не дата — пустая строка, а не RangeError на весь экран.
	return cachedPut(
		entryDateCache,
		entryDate,
		Number.isNaN(date.getTime()) ? '' : dateFmt.format(date),
		8192
	);
}

/** Отсечка архивации: «30 июня», с годом — если год не нынешний («30 июня 2025»). */
export function formatCutoffDate(entryDate: string, now: Date = new Date()): string {
	if (!entryDate) return '';
	const [y, m, d] = entryDate.split('-').map(Number);
	const date = new Date(y, m - 1, d);
	if (Number.isNaN(date.getTime())) return '';
	if (y === now.getFullYear()) return dateFmt.format(date);
	return dayYearFmt.format(date).replace(/\s*г\.$/, '');
}

/** День входа на устройстве: локальный календарный день ISO-метки. */
export function formatSessionDay(iso: string): string {
	if (!iso) return '';
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '';
	return dateFmt.format(d);
}

/**
 * Дата в панели: «15 сентября» и «15 сентября 2026». Три копии с одним и
 * тем же `Intl.DateTimeFormat` жили в экранах хранилища, людей и учётки
 * (план 42, волна 5). Нечитаемую метку отдаём как есть — в панели лучше
 * показать сырое значение, чем пустоту.
 */
export function formatAdminDay(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return dateFmt.format(d);
}

export function formatAdminDayYear(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	// Без «г.», который дописывает Intl: «24 октября 2026», как на кадрах.
	return dayYearFmt.format(d).replace(/\s*г\.$/, '');
}

/** Дедлайн архивации: «до 15 сентября». */
export function formatDeadline(iso: string): string {
	if (!iso) return '';
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '';
	return `до ${dateFmt.format(d)}`;
}

/** Дней до даты (ISO), не меньше нуля. */
export function daysUntil(iso: string): number {
	const target = new Date(iso);
	const now = new Date();
	return Math.max(0, daysBetween(target, now));
}

/** Окно правок: «завтра, 14:02». */
export function formatEditableUntil(iso: string): string {
	const d = new Date(iso);
	const now = new Date();
	const diff = daysBetween(d, now);
	const time = timeFmt.format(d);
	if (diff === 0) return `сегодня, ${time}`;
	if (diff === 1) return `завтра, ${time}`;
	return `${dateFmt.format(d)}, ${time}`;
}

export function isEditableActive(editableUntil?: string | null): boolean {
	if (!editableUntil) return false;
	if (editableUntil.startsWith('9999-')) return true;
	return new Date(editableUntil) > new Date();
}

const monthYearFmt = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' });

/** Месяц и год для сетки и дней: «Август 2026». */
export function formatMonthYear(entryDate: string): string {
	const [y, m] = entryDate.split('-').map(Number);
	return monthYearFmt.format(new Date(y, m - 1, 1));
}

/** Склонение «файл / файла / файлов». */
export function pluralFiles(count: number): string {
	return plural(count, WORD.file);
}

/** Склонение «фотография / фотографии / фотографий». */
export function pluralPhotos(count: number): string {
	return plural(count, WORD.photo);
}

/** Склонение «запись / записи / записей». */
export function pluralPosts(count: number): string {
	return plural(count, WORD.post);
}

/** Склонение «N человек / человека». */
export function pluralPeople(count: number): string {
	return plural(count, WORD.person);
}

/** Подпись карточки дня: «12 августа · 4 записи». */
export function formatDayCardSubtitle(entryDate: string, postCount: number): string {
	return `${formatEntryDate(entryDate)} · ${pluralPosts(postCount)}`;
}
