/**
 * C256: анимация появления пачки новых записей сверху при обновлении уже
 * видимой ленты — как листы на иконке Wynd Push падают в поднос с лёгким
 * наклоном и выпрямляются на месте.
 *
 * Сама анимация новых карточек — CSS (`feed-drop-in` и классы `feed-drop-0..5`
 * в ui.css), без инлайн-стилей и обёрток вокруг PostCard. Старые карточки
 * плавно опускаются на освободившееся место через FLIP (Web Animations API),
 * иначе они прыгнули бы вниз до падения пачки. Работает только при движении:
 * при prefers-reduced-motion вызывающий код просто не включает классы.
 */

/** Сколько карточек падают в одной пачке: больше шести — верхние шесть падают, остальные уже на месте. */
export const MAX_FEED_DROP = 6;
/** Длительность полёта одной карточки (совпадает с --anim-feed-drop-dur в tokens.css). */
export const FEED_DROP_DUR_MS = 420;
/** Когда можно снять классы пачки с экрана: длительность полёта 420 мс + запас. */
export const FEED_DROP_CLEAR_MS = 620;
/** Запас у верха ленты, при котором новая пачка видна глазам без прокрутки. */
export const FEED_DROP_NEAR_TOP_PX = 120;

/**
 * ID новых записей, вставленных строго сверху (до первой уже знакомой записи).
 * Первое наполнение пустой ленты (`prevIds` пуст) — загрузка, а не обновление: [].
 * Обновление тех же карточек (реакции, правка текста, счётчики) не даёт ID — [].
 */
export function pickNewLeadingIds(
	prevIds: readonly string[],
	nextIds: readonly string[],
	max: number = MAX_FEED_DROP
): string[] {
	if (!prevIds.length || !nextIds.length || max <= 0) return [];
	const known = new Set(prevIds);
	const firstKnownIdx = nextIds.findIndex((id) => known.has(id));
	if (firstKnownIdx < 0) return [];
	const added: string[] = [];
	for (let i = 0; i < firstKnownIdx && added.length < max; i++) {
		const id = nextIds[i];
		if (!known.has(id) && !added.includes(id)) added.push(id);
	}
	return added;
}

/**
 * Карта postId → CSS-класс слота пачки. Карточки, которые ещё падают из прошлой
 * волны, сохраняют свой класс и не перезапускают анимацию; новые занимают
 * свободные слоты `0..max-1`. Занятых слотов больше нет — лишняя запись
 * появляется на месте без падения (свойство `''` не записываем в карту).
 */
export function assignFeedDropClasses(
	current: Readonly<Record<string, string>>,
	addedIds: readonly string[],
	validIds?: ReadonlySet<string>,
	max: number = MAX_FEED_DROP
): Record<string, string> {
	const next: Record<string, string> = {};
	const usedSlots = new Set<number>();
	for (const [id, cls] of Object.entries(current)) {
		if (validIds && !validIds.has(id)) continue;
		const m = /^feed-drop feed-drop-(\d+)$/.exec(cls);
		if (!m) continue;
		const slot = Number(m[1]);
		if (slot < 0 || slot >= max || usedSlots.has(slot)) continue;
		usedSlots.add(slot);
		next[id] = cls;
	}
	let slot = 0;
	for (const id of addedIds) {
		if (next[id]) continue;
		while (slot < max && usedSlots.has(slot)) slot++;
		if (slot >= max) break;
		usedSlots.add(slot);
		next[id] = `feed-drop feed-drop-${slot}`;
		slot++;
	}
	return next;
}

/** Убирает завершившие пачку записи из карты (пустые записи не хранятся). */
export function withoutFeedDropIds(
	current: Readonly<Record<string, string>>,
	doneIds: readonly string[]
): Record<string, string> {
	if (!Object.keys(current).length) return current as Record<string, string>;
	const done = new Set(doneIds);
	const next: Record<string, string> = {};
	for (const [id, cls] of Object.entries(current)) {
		if (!done.has(id) && cls) next[id] = cls;
	}
	return next;
}

/**
 * FLIP для уже стоявших элементов ленты (карточки, разделители «выше — новое»):
 * от их прежней позиции в контенте к новой после вставки пачки сверху.
 * Берутся только узлы, которые пережили патч (`isConnected` и те же ссылки) —
 * пересозданные узлы не трогаем. Без `fill` по окончании стиль не остаётся.
 */
export function nextScrollTopAfterPrepend(
	currentScrollTop: number,
	prevAnchorTop: number,
	nextAnchorTop: number
): number {
	return Math.max(0, currentScrollTop + (nextAnchorTop - prevAnchorTop));
}

export interface FeedFlipItem {
	el: HTMLElement;
	prevContentTop: number;
}

export function animateShiftDown(
	items: readonly FeedFlipItem[],
	scroller: HTMLElement,
	durationMs: number = FEED_DROP_DUR_MS
): void {
	if (durationMs <= 0 || typeof Element === 'undefined' || !('animate' in Element.prototype))
		return;
	for (const item of items) {
		const el = item.el;
		if (!el.isConnected || el.parentElement !== scroller) continue;
		const dy = item.prevContentTop - (el.getBoundingClientRect().top + scroller.scrollTop);
		if (Math.abs(dy) < 1) continue;
		el.animate(
			[{ transform: `translate3d(0, ${dy}px, 0)` }, { transform: 'translate3d(0, 0, 0)' }],
			{ duration: durationMs, easing: 'cubic-bezier(0.24, 0.82, 0.3, 1)', id: 'feed-flip' }
		);
	}
}

const MAX_SEEN_FEEDS = 40;
const seenFeedIds = new Map<string, string[]>();

/**
 * C259: последний отрисованный список ID ленты в этой сессии вкладки. Живёт в
 * модуле, а не в компоненте, чтобы пережить уход на запись или на улочку.
 */
export function rememberFeedSeen(key: string, ids: readonly string[]): void {
	if (!ids.length) return;
	if (seenFeedIds.has(key)) seenFeedIds.delete(key);
	seenFeedIds.set(key, [...ids]);
	if (seenFeedIds.size > MAX_SEEN_FEEDS) {
		const oldest = seenFeedIds.keys().next().value;
		if (oldest !== undefined) seenFeedIds.delete(oldest);
	}
}

/** Последний увиденный список ленты круга или undefined, если в неё ещё не входили. */
export function recallFeedSeen(key: string): string[] | undefined {
	const ids = seenFeedIds.get(key);
	return ids ? [...ids] : undefined;
}

/**
 * FLIP для старых элементов при первичном рендере возврата, когда новые карточки
 * уже присутствуют в `posts` с первого кадра (C259): их верхние вставленные
 * карточки стоят в потоке и сдвинули соседей вниз на свою внешнюю высоту. Перед
 * падением пачки старые элементы визуально стоят на прежних местах (dy < 0).
 */
export function initialPrependFlipItems(
	scroller: HTMLElement,
	addedIds: readonly string[]
): FeedFlipItem[] {
	const addedSet = new Set(addedIds);
	const st = scroller.scrollTop;
	let insertedOuterHeight = 0;
	const items: FeedFlipItem[] = [];
	for (const child of Array.from(scroller.children)) {
		if (!(child instanceof HTMLElement)) continue;
		const id = child.dataset?.postId ?? '';
		if (id && addedSet.has(id)) {
			const cs = getComputedStyle(child);
			insertedOuterHeight +=
				child.offsetHeight +
				(Number.parseFloat(cs.marginTop) || 0) +
				(Number.parseFloat(cs.marginBottom) || 0);
			continue;
		}
		items.push({
			el: child,
			prevContentTop: child.getBoundingClientRect().top + st - insertedOuterHeight
		});
	}
	return items;
}
