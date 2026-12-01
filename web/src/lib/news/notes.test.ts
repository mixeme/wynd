import { beforeEach, describe, expect, it } from 'vitest';
import pkg from '../../../package.json';
import { NEWS } from './notes';
import { hasUnseenNews, latestNewsVersion, markNewsSeen } from './seen';

function minor(version: string): number[] {
	return version.split('.').slice(0, 2).map(Number);
}

function newer(a: string, b: string): boolean {
	const [a1, a2] = minor(a);
	const [b1, b2] = minor(b);
	return a1 !== b1 ? a1 > b1 : a2 > b2;
}

describe('записи «Что нового»', () => {
	it('идут от свежей к старой и не повторяются', () => {
		for (let i = 1; i < NEWS.length; i++) {
			expect(newer(NEWS[i - 1].version, NEWS[i].version)).toBe(true);
		}
	});

	it('начинаются с 0.13 и не забегают дальше версии приложения', () => {
		expect(NEWS[NEWS.length - 1].version).toBe('0.13');
		expect(newer(NEWS[0].version, pkg.version)).toBe(false);
	});
	it('идут по минорным версиям без дырок', () => {
		// 0.60, 0.40 и 0.34 ушли без записи: сторож проверял только верхнюю
		// строку и дыру в середине не видел. Пропуск минорной — такой же сбой
		// выпуска, поэтому записи дописаны и список обязан идти без пропусков.
		for (let i = 1; i < NEWS.length; i++) {
			const [prevMajor, prevMinor] = minor(NEWS[i - 1].version);
			const [nextMajor, nextMinor] = minor(NEWS[i].version);
			// Мажорная версия пока не менялась; сменится — правило поправить здесь.
			expect(prevMajor).toBe(nextMajor);
			expect(prevMinor).toBe(nextMinor + 1);
		}
	});

	it('верхняя запись — текущая минорная версия сборки', () => {
		// Сторож выпуска: 0.60/0.61 ушли без записи, и «Что нового» осталось
		// на 0.59. Если минорная ушла без заметного для людей, запись всё
		// равно нужна — одной честной строкой, иначе сторож снова промолчит.
		const current = pkg.version.split('.').slice(0, 2).join('.');
		expect(NEWS[0].version).toBe(current);
	});

	it('у каждой записи есть день и хотя бы одна строка', () => {
		for (const entry of NEWS) {
			expect(entry.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
			expect(entry.items.length).toBeGreaterThan(0);
		}
	});
});

describe('отметка «видел»', () => {
	beforeEach(() => localStorage.clear());

	it('пока запись не открывали — она новая', () => {
		expect(hasUnseenNews()).toBe(true);
	});

	it('после открытия — уже нет, до следующей записи', () => {
		markNewsSeen();
		expect(hasUnseenNews()).toBe(false);
		localStorage.setItem('wynd:news-read', '0.1');
		expect(hasUnseenNews()).toBe(true);
		expect(latestNewsVersion()).toBe(NEWS[0].version);
	});
});
