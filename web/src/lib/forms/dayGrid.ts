// Вычисления сетки календаря для DayPicker: чистая логика, тестируется без
// Svelte. Даты — строки «YYYY-MM-DD» в локальном времени, чтобы день не
// съезжал из-за UTC-смещения (C92-урок: даты хранятся как строки).
export type DayCell =
	| { kind: 'empty' }
	| {
			kind: 'day';
			date: string;
			day: number;
			selected: boolean;
			isToday: boolean;
			disabled: boolean;
	  };

const MONTHS = [
	'январь',
	'февраль',
	'март',
	'апрель',
	'май',
	'июнь',
	'июль',
	'август',
	'сентябрь',
	'октябрь',
	'ноябрь',
	'декабрь'
];

export function parseISODate(s: string): Date {
	if (!s) return new Date();
	const parts = s.split('-').map(Number);
	return new Date(parts[0] || 1, (parts[1] || 1) - 1, parts[2] || 1);
}

export function formatISODate(d: Date): string {
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, '0');
	const day = String(d.getDate()).padStart(2, '0');
	return `${y}-${m}-${day}`;
}

export function daysInMonth(year: number, month: number): number {
	return new Date(year, month + 1, 0).getDate();
}

// Понедельник — первый день недели.
export function firstWeekday(year: number, month: number): number {
	return (new Date(year, month, 1).getDay() + 6) % 7;
}

export function monthLabel(year: number, month: number): string {
	const name = MONTHS[month] ?? '';
	return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${year}`;
}

export function shiftMonth(year: number, month: number, delta: number): [number, number] {
	const d = new Date(year, month + delta, 1);
	return [d.getFullYear(), d.getMonth()];
}

export function formatRuDate(s: string): string {
	if (!s) return '';
	const parts = s.split('-');
	if (parts.length !== 3) return s;
	const [y, m, d] = parts;
	return `${d}.${m}.${y}`;
}

export function monthGrid(
	year: number,
	month: number,
	selected: string,
	min: string,
	max: string,
	today: string
): DayCell[] {
	const offset = firstWeekday(year, month);
	const total = daysInMonth(year, month);
	const out: DayCell[] = [];
	for (let i = 0; i < offset; i++) out.push({ kind: 'empty' });
	for (let d = 1; d <= total; d++) {
		const date = formatISODate(new Date(year, month, d));
		const disabled = (min !== '' && date < min) || (max !== '' && date > max);
		out.push({
			kind: 'day',
			date,
			day: d,
			selected: date === selected,
			isToday: date === today,
			disabled
		});
	}
	// Кратность 7 сохраняется, но пустые недели не добавляются — иначе
	// диалог тащит за собой пустую строку ~36 px над кнопками.
	while (out.length % 7 !== 0) out.push({ kind: 'empty' });
	return out;
}
