import { describe, expect, it } from 'vitest';
import { PUSH_RELEASES_PAGE } from './install';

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
