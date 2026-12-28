import { mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CircleRow from './CircleRow.svelte';

const baseProps = {
	initial: 'С',
	name: 'Семья',
	preview: 'Аня: привезли яблоки',
	time: '12:40'
};

describe('CircleRow: события строки для лестницы (план 89)', () => {
	let instance: Record<string, unknown> | undefined;
	let target: HTMLDivElement;

	afterEach(() => {
		if (instance) unmount(instance);
		instance = undefined;
		target?.remove();
	});

	function mountRow(props: Record<string, unknown> = {}) {
		target = document.createElement('div');
		document.body.append(target);
		instance = mount(CircleRow, { target, props: { ...baseProps, ...props } }) as Record<
			string,
			unknown
		>;
		return target.querySelector('button.r') as HTMLButtonElement;
	}

	it('передаёт onmouseenter, onfocus и onblur в кнопку строки', async () => {
		const onmouseenter = vi.fn();
		const onfocus = vi.fn();
		const onblur = vi.fn();
		const onmouseleave = vi.fn();
		const btn = mountRow({ onclick: vi.fn(), onmouseenter, onfocus, onblur, onmouseleave });
		await tick();

		btn.dispatchEvent(new MouseEvent('mouseenter'));
		btn.dispatchEvent(new FocusEvent('focus'));
		btn.dispatchEvent(new FocusEvent('blur'));
		btn.dispatchEvent(new MouseEvent('mouseleave'));

		expect(onmouseenter).toHaveBeenCalledTimes(1);
		expect(onfocus).toHaveBeenCalledTimes(1);
		expect(onblur).toHaveBeenCalledTimes(1);
		expect(onmouseleave).toHaveBeenCalledTimes(1);
	});

	it('в режиме card рисует карточку с кнопками действий меню', async () => {
		const onaction = vi.fn();
		const onaction2 = vi.fn();
		mountRow({
			card: true,
			actionLabel: 'Закрепить',
			onaction,
			actionLabel2: 'Убрать из группы',
			onaction2
		});
		await tick();

		const card = target.querySelector('.circle-row-card');
		expect(card).toBeTruthy();
		const actions = [...card!.querySelectorAll<HTMLButtonElement>('.circle-row-action')];
		expect(actions.map((b) => b.textContent?.trim())).toEqual(['Закрепить', 'Убрать из группы']);
		actions[0].click();
		actions[1].click();
		expect(onaction).toHaveBeenCalledTimes(1);
		expect(onaction2).toHaveBeenCalledTimes(1);
	});
});
