import { mount, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import PostCard from './PostCard.svelte';

// Карточка передаёт HTML-атрибуты на корневой элемент: по `data-post-id` лента
// находит запись и прокручивает к ней (`?post=` — уведомление, поиск, «В ленте»).
// До 05.12 атрибут собирался в `rest`, но в разметку не попадал — фокус в ленте
// не срабатывал ни разу (C220).
describe('PostCard — атрибуты на корневом элементе', () => {
	let target: HTMLElement | undefined;
	let instance: ReturnType<typeof mount> | undefined;

	function renderCard(props: Record<string, unknown>): HTMLElement {
		target = document.createElement('div');
		document.body.append(target);
		instance = mount(PostCard, { target, props });
		const el = target.firstElementChild;
		if (!(el instanceof HTMLElement)) throw new Error('у карточки нет корневого элемента');
		return el;
	}

	afterEach(async () => {
		if (instance) await unmount(instance);
		instance = undefined;
		target?.remove();
		target = undefined;
	});

	it('data-post-id попадает в разметку карточки ленты', () => {
		const el = renderCard({ 'data-post-id': '01a20e64-5d31' });
		expect(el.classList.contains('post')).toBe(true);
		expect(el.getAttribute('data-post-id')).toBe('01a20e64-5d31');
	});

	it('свои class и style атрибутами не подменяются', () => {
		const el = renderCard({ class: 'extra', style: 'opacity:.5', 'data-post-id': 'p2' });
		expect([...el.classList]).toEqual(['post', 'extra']);
		expect(el.style.opacity).toBe('0.5');
		expect(el.getAttribute('data-post-id')).toBe('p2');
	});
});
