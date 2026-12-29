import { describe, expect, it } from 'vitest';
import {
	MAX_FEED_DROP,
	assignFeedDropClasses,
	nextScrollTopAfterPrepend,
	pickNewLeadingIds,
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
