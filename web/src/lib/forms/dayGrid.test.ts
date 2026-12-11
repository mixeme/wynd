import { describe, expect, it } from 'vitest';
import {
	daysInMonth,
	firstWeekday,
	formatISODate,
	formatRuDate,
	monthGrid,
	monthLabel,
	parseISODate,
	shiftMonth
} from './dayGrid';

describe('dayGrid', () => {
	it('ISO-дата и обратно — без сдвига дня', () => {
		expect(formatISODate(parseISODate('2026-12-09'))).toBe('2026-12-09');
		expect(formatISODate(new Date(2024, 1, 29))).toBe('2024-02-29');
	});

	it('число дней в месяце: февраль високосного и обычного года', () => {
		expect(daysInMonth(2024, 1)).toBe(29);
		expect(daysInMonth(2026, 1)).toBe(28);
		expect(daysInMonth(2026, 11)).toBe(31);
	});

	it('первый день недели — с понедельника', () => {
		// 1 января 2024 — понедельник.
		expect(firstWeekday(2024, 0)).toBe(0);
		// 1 сентября 2024 — воскресенье.
		expect(firstWeekday(2024, 8)).toBe(6);
	});

	it('подпись месяца и переход через год', () => {
		expect(monthLabel(2026, 11)).toBe('Декабрь 2026');
		expect(shiftMonth(2026, 0, -1)).toEqual([2025, 11]);
		expect(shiftMonth(2026, 11, 1)).toEqual([2027, 0]);
	});

	it('сетка кратна 7 и покрывает месяц (без пустых недель)', () => {
		// Январь 2024 — понедельник, 31 день → 5 недель (35 ячеек).
		const cells = monthGrid(2024, 0, '', '', '', '2024-01-15');
		expect(cells).toHaveLength(35);
		expect(cells[0]).toEqual({
			kind: 'day',
			date: '2024-01-01',
			day: 1,
			selected: false,
			isToday: false,
			disabled: false
		});
		expect(cells[30]).toMatchObject({ kind: 'day', date: '2024-01-31' });
		expect(cells[31]).toEqual({ kind: 'empty' });
		// Март 2026 — 6 недель (42 ячейки).
		const cells6 = monthGrid(2026, 2, '', '', '', '2026-03-01');
		expect(cells6).toHaveLength(42);
	});

	it('выбранный и сегодняшний день отмечены', () => {
		const cells = monthGrid(2026, 11, '2026-12-09', '', '', '2026-12-10');
		const selected = cells.find((c) => c.kind === 'day' && c.date === '2026-12-09');
		const today = cells.find((c) => c.kind === 'day' && c.date === '2026-12-10');
		expect(selected).toMatchObject({ selected: true, isToday: false });
		expect(today).toMatchObject({ selected: false, isToday: true });
	});

	it('границы min/max отключают дни вне диапазона', () => {
		const cells = monthGrid(2026, 11, '', '2026-12-05', '2026-12-07', '');
		const before = cells.find((c) => c.kind === 'day' && c.date === '2026-12-04');
		const inside = cells.find((c) => c.kind === 'day' && c.date === '2026-12-06');
		const after = cells.find((c) => c.kind === 'day' && c.date === '2026-12-08');
		expect(before).toMatchObject({ disabled: true });
		expect(inside).toMatchObject({ disabled: false });
		expect(after).toMatchObject({ disabled: true });
	});

	it('дата для поля — день.месяц.год', () => {
		expect(formatRuDate('2026-12-09')).toBe('09.12.2026');
		expect(formatRuDate('')).toBe('');
	});
});
