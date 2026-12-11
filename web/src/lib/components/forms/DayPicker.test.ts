import { mount, tick, unmount } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import DayPicker from './DayPicker.svelte';

describe('DayPicker', () => {
	it('рендерит дни месяца и отмечает выбранный день', () => {
		const target = document.createElement('div');
		document.body.appendChild(target);
		const instance = mount(DayPicker, {
			target,
			props: { value: '2026-12-09', label: 'Дата' }
		});
		const cells = target.querySelectorAll('.day-picker-day');
		expect(cells.length).toBe(31); // декабрь 2026 — 31 день
		const selected = target.querySelector('.day-picker-day.sel');
		expect(selected?.textContent?.trim()).toBe('9');
		unmount(instance);
		target.remove();
	});

	it('клик по дню вызывает onpick с датой и закрывает диалог', async () => {
		const target = document.createElement('div');
		document.body.appendChild(target);
		const onpick = vi.fn();
		const ondismiss = vi.fn();
		const instance = mount(DayPicker, {
			target,
			props: { value: '2026-12-09', onpick, ondismiss }
		});
		const day = target.querySelector<HTMLButtonElement>('.day-picker-day:not(.sel)');
		day?.click();
		await tick();
		expect(onpick).toHaveBeenCalledOnce();
		expect(onpick.mock.calls[0][0]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(ondismiss).toHaveBeenCalled();
		unmount(instance);
		target.remove();
	});

	it('навигация по месяцам меняет заголовок', async () => {
		const target = document.createElement('div');
		document.body.appendChild(target);
		const instance = mount(DayPicker, {
			target,
			props: { value: '2026-12-09' }
		});
		const title = target.querySelector('.day-picker-title');
		expect(title?.textContent?.trim()).toBe('Декабрь 2026');
		target.querySelector<HTMLButtonElement>('[aria-label="Следующий месяц"]')?.click();
		await tick();
		expect(title?.textContent?.trim()).toBe('Январь 2027');
		unmount(instance);
		target.remove();
	});

	it('кнопка «Сегодня» выбирает текущий день', async () => {
		const target = document.createElement('div');
		document.body.appendChild(target);
		const onpick = vi.fn();
		const instance = mount(DayPicker, {
			target,
			props: { value: '2025-01-01', onpick }
		});
		const todayBtn = [...target.querySelectorAll('button')].find(
			(b) => b.textContent?.trim() === 'Сегодня'
		);
		todayBtn?.click();
		await tick();
		expect(onpick).toHaveBeenCalledOnce();
		unmount(instance);
		target.remove();
	});
});
