import type { ReadonlyURLSearchParams } from '$app/state';
import { apiJson } from '$lib/api/client';
import { recordEntry } from '$lib/navigation/up';
import type { CircleSearchHit, CircleSearchResponse } from './types';

export interface SearchFilters {
	from?: string;
	to?: string;
	/** Период по дню записи; иначе — по дате публикации. */
	byDay?: boolean;
	/** Границы публикации в UTC (ISO): начало дня «с» и начало дня после «по». */
	postedFrom?: string;
	postedTo?: string;
	hasPhoto?: boolean;
	hasLocation?: boolean;
	author?: string;
}

function appendFilters(params: URLSearchParams, filters?: SearchFilters) {
	if (!filters) return;
	if (filters.from) params.set('from', filters.from);
	if (filters.to) params.set('to', filters.to);
	if (filters.byDay) params.set('day', '1');
	if (filters.postedFrom) params.set('from_ts', filters.postedFrom);
	if (filters.postedTo) params.set('to_ts', filters.postedTo);
	if (filters.hasPhoto) params.set('has_photo', '1');
	if (filters.hasLocation) params.set('has_location', '1');
	if (filters.author) params.set('author', filters.author);
}

/** Начало местного дня «ГГГГ-ММ-ДД» в UTC — для фильтра по дате публикации. */
export function localDayStart(date: string): string | undefined {
	const d = parseDate(date);
	return d ? isoUtc(d) : undefined;
}

/** Начало следующего местного дня в UTC: правая дата периода включается. */
export function localDayAfter(date: string): string | undefined {
	const d = parseDate(date);
	if (!d) return undefined;
	d.setDate(d.getDate() + 1);
	return isoUtc(d);
}

function parseDate(date: string): Date | undefined {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
	if (!m) return undefined;
	const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0);
	return Number.isNaN(d.getTime()) ? undefined : d;
}

/** RFC3339 без долей секунды: так же хранит время сервер. */
function isoUtc(date: Date): string {
	return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export async function searchCircle(
	origin: string,
	circleId: string,
	query: string,
	limit = 50,
	filters?: SearchFilters
): Promise<CircleSearchHit[]> {
	const params = new URLSearchParams({ q: query, limit: String(limit) });
	appendFilters(params, filters);
	const data = await apiJson<CircleSearchResponse>(origin, `/circles/${circleId}/search?${params}`);
	return data.hits ?? [];
}

export async function searchCircleAuthors(
	origin: string,
	circleId: string,
	query: string,
	filters?: Omit<SearchFilters, 'author'>
): Promise<string[]> {
	const params = new URLSearchParams({ q: query });
	appendFilters(params, filters);
	const data = await apiJson<{ authors: string[] }>(
		origin,
		`/circles/${circleId}/search/authors?${params}`
	);
	return data.authors ?? [];
}

/** Chip state on `/search` and `/circles/[id]/search` (UI query, not API `has_photo`). */
export type SearchChipState = {
	q?: string;
	periodFrom?: string;
	periodTo?: string;
	periodActive?: boolean;
	/** Период по дню записи; иначе — по дате публикации. */
	byDay?: boolean;
	hasPhoto?: boolean;
	hasLocation?: boolean;
	author?: string;
	/**
	 * Общий поиск, открытый из круга: id этого круга. Тогда на экране чипы
	 * «Этот круг / Все круги», и в круг можно вернуться одним касанием.
	 */
	circle?: string;
};

export function searchHref(path: string, state: SearchChipState): string {
	const params = new URLSearchParams();
	const q = state.q?.trim();
	if (q) params.set('q', q);
	if (state.periodActive && state.periodFrom) params.set('from', state.periodFrom);
	if (state.periodActive && state.periodTo) params.set('to', state.periodTo);
	if (state.periodActive && state.byDay) params.set('day', '1');
	if (state.hasPhoto) params.set('photo', '1');
	if (state.hasLocation) params.set('location', '1');
	const author = state.author?.trim();
	if (author) params.set('author', author);
	if (state.circle) params.set('circle', state.circle);
	const qs = params.toString();
	return qs ? `${path}?${qs}` : path;
}

/** Найденное слово в кавычках-ёлочках: «как найдено» — без разметки, текстом. */
/**
 * Куда ведёт находка: день — в день, комментарий и файл из комментария — к
 * реплике в обсуждение, файл или звук записи — к его строке, запись — в ленту с фокусом.
 * Экран ленты встаёт на найденную запись и на миг подсвечивает её.
 */
export function searchHitHref(
	circleId: string,
	hit: {
		kind: string;
		post_id: string;
		entry_date: string;
		comment_id?: string;
		media_blob_id?: string;
	}
): string {
	const base = `/circles/${circleId}`;
	if (hit.kind === 'day') return `${base}/days/${hit.entry_date}`;
	// Поиск ведет в ленту с фокусом на найденную запись.
	const post = `${base}/posts/${hit.post_id}`;
	// Файл из комментария приходит с его id — ведём к реплике.
	if (hit.comment_id && (hit.kind === 'comment' || hit.kind === 'file' || hit.kind === 'audio')) {
		return `${post}?comment=${hit.comment_id}`;
	}
	if ((hit.kind === 'file' || hit.kind === 'audio') && hit.media_blob_id) {
		return `${post}?media=${hit.media_blob_id}`;
	}
	return `${base}?post=${hit.post_id}&found=1`;
}

/** Кусок текста результата: найденное слово — жирным (замечание владельца 27.11). */
export interface HighlightPart {
	text: string;
	hit: boolean;
}

/**
 * Найденное в тексте — жирным: слова запроса по отдельности (сервер ищет
 * каждое слово через AND), без учёта регистра, по первому вхождению — как
 * раньше первое найденное бралось в ёлочки.
 */
export function highlightParts(text: string, query: string): HighlightPart[] {
	const terms = [...new Set(query.split(/\s+/).filter(Boolean))];
	if (!text || !terms.length) return [{ text, hit: false }];
	const ranges: Array<[number, number]> = [];
	for (const term of terms) {
		const m = new RegExp(escapeRegExp(term), 'i').exec(text);
		if (m) ranges.push([m.index, m.index + m[0].length]);
	}
	if (!ranges.length) return [{ text, hit: false }];
	ranges.sort((a, b) => a[0] - b[0]);
	const parts: HighlightPart[] = [];
	let from = 0;
	for (let i = 0; i < ranges.length; i++) {
		const start = ranges[i][0];
		let stop = ranges[i][1];
		while (i + 1 < ranges.length && ranges[i + 1][0] <= stop) {
			i++;
			stop = Math.max(stop, ranges[i][1]);
		}
		if (start > from) parts.push({ text: text.slice(from, start), hit: false });
		parts.push({ text: text.slice(start, stop), hit: true });
		from = stop;
	}
	if (from < text.length) parts.push({ text: text.slice(from), hit: false });
	return parts;
}

function escapeRegExp(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Stable placeholder tint when a hit has media but no cached blob URL yet. */
export function searchThumbVariant(seed: string): string {
	let hash = 0;
	for (let i = 0; i < seed.length; i++) {
		hash = (hash * 31 + seed.charCodeAt(i)) | 0;
	}
	return `p${(Math.abs(hash) % 8) + 1}`;
}

export function searchLocation(pathname: string, state: SearchChipState): string {
	return searchHref(pathname, state);
}

/** Sync chip state into the address bar without SvelteKit navigation (avoids query reset loops). */
export function replaceSearchUrl(pathname: string, state: SearchChipState): void {
	if (typeof window === 'undefined') return;
	const href = searchLocation(pathname, state);
	const current = `${pathname}${window.location.search}`;
	if (href !== current) {
		// SvelteKit на шаге назад берёт адрес из состояния записи, а не из
		// location. Без обновления состояния «Назад» из открытой записи
		// возвращал поиск без запроса и фильтров — «другая страница, где нет
		// результатов» (замечание владельца 27.11).
		//
		// SvelteKit 3 (C176) держит адрес в `sveltekit:metadata.pageUrl`;
		// прежние версии — верхним ключом `sveltekit:pageurl`. Записываем
		// туда, где он сейчас живёт, и сохраняем остальные поля metadata
		// (historyIndex и прочие): поверх них замена адреса не должна
		// затирать историю — иначе «Назад» снова пойдёт по таблице родителей.
		const absolute = new URL(href, location.origin).href;
		const next: Record<string, unknown> = { ...(history.state as Record<string, unknown> | null) };
		const meta = next['sveltekit:metadata'];
		if (meta && typeof meta === 'object') {
			next['sveltekit:metadata'] = { ...(meta as Record<string, unknown>), pageUrl: absolute };
		} else {
			next['sveltekit:pageurl'] = absolute;
		}
		history.replaceState(next, '', href);
	}
	// Замена адреса не проходит через afterNavigate, поэтому карта истории
	// иначе хранила бы прежний запрос и «Назад» из записи вёл бы в старый
	// поиск без фильтров (C87).
	recordEntry(new URL(href, location.origin));
}

export function searchChipsFromWindow(): ReturnType<typeof searchChipsFromParams> {
	return searchChipsFromParams(new URL(window.location.href).searchParams);
}

export function searchChipsFromParams(params: ReadonlyURLSearchParams): {
	q: string;
	from: string;
	to: string;
	byDay: boolean;
	hasPhoto: boolean;
	hasLocation: boolean;
	author: string;
	circle: string;
} {
	const from = params.get('from') ?? '';
	const to = params.get('to') ?? '';
	return {
		q: params.get('q') ?? '',
		from,
		to,
		byDay: params.get('day') === '1',
		hasPhoto: params.get('photo') === '1' || params.get('has_photo') === '1',
		hasLocation: params.get('location') === '1' || params.get('has_location') === '1',
		author: params.get('author') ?? '',
		circle: params.get('circle') ?? ''
	};
}
