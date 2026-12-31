import { describe, expect, it } from 'vitest';
import { compareSemver, isServerOutdated } from './serverVersion';

describe('isServerOutdated (C123, §34)', () => {
	it('любая версия ниже клиента — устаревший сервер', () => {
		expect(isServerOutdated('0.77.5', '0.78.0')).toBe(true);
		expect(isServerOutdated('0.78.0', '0.78.1')).toBe(true);
		expect(isServerOutdated('0.77.0-2541bb43', '0.78.0')).toBe(true);
		expect(isServerOutdated('0.78.0-rc.1', '0.78.0')).toBe(true);
		expect(isServerOutdated('v0.79.0', '0.78.0')).toBe(false);
		expect(isServerOutdated('0.53.6', '0.78.0')).toBe(true);
	});

	it('равная и более новая версия не устаревшая', () => {
		expect(isServerOutdated('0.78.0', '0.78.0')).toBe(false);
		expect(isServerOutdated('0.79.0', '0.78.0')).toBe(false);
		expect(isServerOutdated('1.0.0', '0.99.9')).toBe(false);
	});

	it('нечитаемая версия не помечается как устаревшая и не запирает вход', () => {
		expect(isServerOutdated('', '0.78.0')).toBe(false);
		expect(isServerOutdated(undefined, '0.78.0')).toBe(false);
		expect(isServerOutdated('dev', '0.78.0')).toBe(false);
		expect(isServerOutdated('0.78', '0.78.0')).toBe(false);
	});

	it('числовое сравнение, а не строковое', () => {
		expect(compareSemver('0.9.0', '0.10.0')).toBe(-1);
		expect(compareSemver('0.78.10', '0.78.9')).toBe(1);
		expect(compareSemver('0.78.0', '0.78.0')).toBe(0);
	});
});
