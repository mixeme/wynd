import { describe, expect, it } from 'vitest';
import { PUSH_RELEASES_PAGE, installView } from './install';

describe('установка Wynd Push из строки (план 76, шаг 7)', () => {
	it('ведёт на последний выпуск публичного репозитория по https', () => {
		const url = new URL(PUSH_RELEASES_PAGE);
		// Только https и только свой репозиторий: ссылку открывает телефон
		// в браузере, подменённый хост или схема означали бы чужой APK.
		expect(url.protocol).toBe('https:');
		expect(url.host).toBe('github.com');
		expect(url.pathname).toBe('/mixeme/wynd-push/releases/latest');
		expect(url.search).toBe('');
		expect(url.hash).toBe('');
	});

	it('не закреплена за номером версии', () => {
		// «latest» разрешается в свежий выпуск на стороне GitHub; если сюда
		// попадёт конкретный тег, после 0.1.1 ссылка начнёт вести на старьё.
		expect(PUSH_RELEASES_PAGE).not.toMatch(/push-v\d/);
	});
});

describe('вид блока установки по состоянию контроллера (§63)', () => {
	it('до установки и после успеха показывает приглашение', () => {
		// success скрыт условием installedRelease; вид остаётся исходным.
		for (const state of ['', 'idle', 'success', 'latest']) {
			expect(installView({ state, error: '' })).toBe('install');
		}
		expect(installView(null)).toBe('install');
	});

	it('скачивание показывает проценты', () => {
		expect(installView({ state: 'downloading', error: '' })).toBe('download');
	});

	it('проверка, готовность и установка показываются одинаково', () => {
		for (const state of ['checking', 'verifying', 'ready', 'installing']) {
			expect(installView({ state, error: '' })).toBe('verify');
		}
	});

	it('ожидание системного разрешения не путается с ошибкой', () => {
		expect(installView({ state: 'permission', error: '' })).toBe('permission');
	});

	it('потерянный статус установки даёт отдельное состояние с повтором', () => {
		// §63: ColorOS убила установщик, пакет не появился. Раньше блок
		// навсегда оставался в «Проверяем подпись и сумму…».
		expect(installView({ state: 'error', error: 'incomplete' })).toBe('incomplete');
	});

	it('отмена и сбой установщика ведут к повтору установки', () => {
		expect(installView({ state: 'error', error: 'install' })).toBe('cancelled');
	});

	it('отвергнутый файл отличается от сетевой ошибки', () => {
		for (const error of ['checksum', 'signature', 'package', 'version', 'android']) {
			expect(installView({ state: 'error', error })).toBe('badFile');
		}
		for (const error of ['', 'network', 'unknown']) {
			expect(installView({ state: 'error', error })).toBe('noNetwork');
		}
	});
});
