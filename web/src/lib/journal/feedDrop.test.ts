import { describe, expect, it } from 'vitest';
import {
	MAX_FEED_DROP,
	assignFeedDropClasses,
	initialPrependFlipItems,
	nextScrollTopAfterPrepend,
	pickNewLeadingIds,
	recallFeedSeen,
	rememberFeedSeen,
	withoutFeedDropIds
} from './feedDrop';

describe('pickNewLeadingIds', () => {
	it('не анимирует первое наполнение пустой ленты', () => {
		expect(pickNewLeadingIds([], ['a', 'b'])).toEqual([]);
	});

	it('берёт только новые записи, вставленные сверху', () => {
		expect(
			pickNewLeadingIds(['old1', 'old2', 'old3'], ['n1', 'n2', 'old1', 'old2', 'old3'])
		).toEqual(['n1', 'n2']);
	});

	it('не считает обновление реакций/текста и перестановку тех же записей новыми', () => {
		expect(pickNewLeadingIds(['a', 'b', 'c'], ['a', 'b', 'c'])).toEqual([]);
		expect(pickNewLeadingIds(['a', 'b', 'c'], ['b', 'a', 'c'])).toEqual([]);
	});

	it('игнорирует записи, вставленные не сверху, если сверху ничего не пришло', () => {
		expect(pickNewLeadingIds(['a', 'b'], ['a', 'mid', 'b'])).toEqual([]);
	});

	it('ограничивает пачку шестью карточками и не берёт неизвестную замену всего списка', () => {
		const prev = ['o1', 'o2'];
		const next = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8', ...prev];
		expect(pickNewLeadingIds(prev, next)).toEqual(['n1', 'n2', 'n3', 'n4', 'n5', 'n6']);
		expect(pickNewLeadingIds(prev, ['x1', 'x2'])).toEqual([]);
	});
});

describe('assignFeedDropClasses и withoutFeedDropIds', () => {
	it('раздаёт слоты по порядку и сохраняет класс уже падающих карточек при второй волне', () => {
		const first = assignFeedDropClasses({}, ['a', 'b']);
		expect(first).toEqual({ a: 'feed-drop feed-drop-0', b: 'feed-drop feed-drop-1' });
		const second = assignFeedDropClasses(first, ['c']);
		expect(second).toEqual({
			a: 'feed-drop feed-drop-0',
			b: 'feed-drop feed-drop-1',
			c: 'feed-drop feed-drop-2'
		});
	});

	it('не даёт больше MAX_FEED_DROP слотов одновременно и убирает ушедшие из ленты записи', () => {
		const full = assignFeedDropClasses({}, ['a', 'b', 'c', 'd', 'e', 'f']);
		expect(Object.keys(full)).toHaveLength(MAX_FEED_DROP);
		const withGone = assignFeedDropClasses({ ...full, ghost: 'feed-drop feed-drop-0' }, ['z']);
		expect(withGone.ghost).toBeUndefined();
		expect(withGone.z).toBeUndefined();
		const afterDone = withoutFeedDropIds(
			{ a: 'feed-drop feed-drop-0', b: 'feed-drop feed-drop-1' },
			['a']
		);
		expect(afterDone).toEqual({ b: 'feed-drop feed-drop-1' });
	});
});

describe('nextScrollTopAfterPrepend', () => {
	it('сохраняет положение карточки-якоря на экране после вставки сверху', () => {
		expect(nextScrollTopAfterPrepend(363, -8, 255)).toBe(626);
		expect(nextScrollTopAfterPrepend(100, 20, -30)).toBe(50);
		expect(nextScrollTopAfterPrepend(10, 0, -60)).toBe(0);
	});
});

describe('память увиденного списка при возврате в ленту (C259)', () => {
	it('хранит копию списка по ключу и переживает уничтожение компонента', () => {
		const ids = ['b1', 'b2', 'b3'];
		rememberFeedSeen('https://srv|circle-memory-1', ids);
		ids[0] = 'mutated';
		const recalled = recallFeedSeen('https://srv|circle-memory-1');
		expect(recalled).toEqual(['b1', 'b2', 'b3']);
		recalled![0] = 'mutated-again';
		expect(recallFeedSeen('https://srv|circle-memory-1')).toEqual(['b1', 'b2', 'b3']);
		expect(recallFeedSeen('https://srv|circle-memory-unknown')).toBeUndefined();
	});

	it('по последнему увиденному списку находит новые записи при возврате', () => {
		rememberFeedSeen('https://srv|circle-memory-2', ['old1', 'old2']);
		const fresh = ['n1', 'n2', 'old1', 'old2'];
		expect(pickNewLeadingIds(recallFeedSeen('https://srv|circle-memory-2') ?? [], fresh)).toEqual([
			'n1',
			'n2'
		]);
		rememberFeedSeen('https://srv|circle-memory-2', fresh);
		expect(pickNewLeadingIds(recallFeedSeen('https://srv|circle-memory-2') ?? [], fresh)).toEqual(
			[]
		);
	});
});

describe('initialPrependFlipItems (FLIP для пачки уже в DOM при монтировании)', () => {
	it('сдвигает старые узлы на сумму внешних высот новых карточек, не трогая шапку над вставкой', () => {
		const scroller = document.createElement('div');
		const header = document.createElement('div');
		const n1 = document.createElement('div');
		n1.className = 'post';
		n1.dataset.postId = 'n1';
		n1.style.marginBottom = '8px';
		const n2 = document.createElement('div');
		n2.className = 'post';
		n2.dataset.postId = 'n2';
		const b1 = document.createElement('div');
		b1.className = 'post';
		b1.dataset.postId = 'b1';
		for (const el of [header, n1, n2, b1]) scroller.appendChild(el);
		scroller.scrollTop = 0;
		Object.defineProperty(n1, 'offsetHeight', { value: 100 });
		Object.defineProperty(n2, 'offsetHeight', { value: 80 });
		const tops = new Map<HTMLElement, number>([
			[header, 0],
			[n1, 0],
			[n2, 108],
			[b1, 188]
		]);
		for (const el of [header, n1, n2, b1]) {
			el.getBoundingClientRect = () =>
				({ top: tops.get(el) ?? 0, bottom: (tops.get(el) ?? 0) + 80 }) as DOMRect;
		}
		const items = initialPrependFlipItems(scroller, ['n1', 'n2']);
		const byEl = new Map(items.map((i) => [i.el, i.prevContentTop]));
		expect(byEl.get(b1)).toBe(0);
		expect(byEl.get(header)).toBe(0);
	});
});
