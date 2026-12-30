import { afterEach, describe, expect, it } from 'vitest';
import { reviveUploadBackgroundSupported } from './revive';

const win = window as unknown as {
	__wyndReviveBackground?: boolean;
	__wyndDesktop?: { origin: string; backgroundUpload?: boolean };
};

afterEach(() => {
	delete win.__wyndReviveBackground;
	delete win.__wyndDesktop;
});

describe('C253: признак фоновой загрузки архива по оболочке', () => {
	it('без мостов (PWA / обычный браузер) фоновой загрузки нет', () => {
		expect(reviveUploadBackgroundSupported()).toBe(false);
	});

	it('Android с нативным загрузчиком (флаг моста) — фоновая загрузка есть', () => {
		win.__wyndReviveBackground = true;
		expect(reviveUploadBackgroundSupported()).toBe(true);
	});

	it('Настольная: крестик в трей (backgroundUpload: true) — фон есть; окно без трея — фона нет', () => {
		win.__wyndDesktop = { origin: 'https://home.example.org', backgroundUpload: true };
		expect(reviveUploadBackgroundSupported()).toBe(true);
		win.__wyndDesktop = { origin: 'https://home.example.org', backgroundUpload: false };
		expect(reviveUploadBackgroundSupported()).toBe(false);
		// Старая сборка окна без поля не считается фоновой.
		win.__wyndDesktop = { origin: 'https://home.example.org' };
		expect(reviveUploadBackgroundSupported()).toBe(false);
	});
});
