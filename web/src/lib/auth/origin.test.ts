import { afterEach, describe, expect, it, vi } from 'vitest';
import { isLoopbackPublicURL, parseServerInput, resolveServerOrigin } from './origin';

describe('isLoopbackPublicURL', () => {
	it('treats localhost and loopback IPs as loopback', () => {
		expect(isLoopbackPublicURL('localhost')).toBe(true);
		expect(isLoopbackPublicURL('http://127.0.0.1:7676')).toBe(true);
		expect(isLoopbackPublicURL('https://[::1]')).toBe(true);
	});

	it('treats a public host as not loopback even without a scheme', () => {
		expect(isLoopbackPublicURL('home.example.org')).toBe(false);
		expect(isLoopbackPublicURL('')).toBe(false);
	});
});

describe('resolveServerOrigin', () => {
	const origin = 'http://127.0.0.1:5173';

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('treats loopback on another port as a distinct server', () => {
		vi.stubGlobal('window', {
			location: { origin, hostname: '127.0.0.1', host: '127.0.0.1:5173' }
		});
		expect(resolveServerOrigin('http://127.0.0.1:19999')).toBe('http://127.0.0.1:19999');
	});

	it('maps exact page origin to same-host proxy', () => {
		vi.stubGlobal('window', {
			location: { origin, hostname: '127.0.0.1', host: '127.0.0.1:5173' }
		});
		expect(resolveServerOrigin('http://127.0.0.1:5173')).toBe('');
	});

	it('own host without a scheme is this server, even over plain http (LAN)', () => {
			vi.stubGlobal('window', {
				location: {
					origin: 'http://192.168.1.20:7676',
					hostname: '192.168.1.20',
					host: '192.168.1.20:7676'
				}
			});
			expect(resolveServerOrigin('192.168.1.20:7676')).toBe('');
			expect(resolveServerOrigin('https://192.168.1.20:7676')).toBe('https://192.168.1.20:7676');
		});

		it('C244: spaces inside host and uppercase are normalized', () => {
			vi.stubGlobal('window', {
				location: { origin, hostname: '127.0.0.1', host: '127.0.0.1:5173' }
			});
			expect(parseServerInput('Wynd. Mixfed. Ru')).toBe('https://wynd.mixfed.ru');
			expect(parseServerInput(' wynd2.mixfed.ru ')).toBe('https://wynd2.mixfed.ru');
			expect(parseServerInput('Wynd.Mixfed.Ru:7676')).toBe('https://wynd.mixfed.ru:7676');
			expect(parseServerInput('')).toBe('');
			expect(parseServerInput('https://Wynd.Mixfed.Ru')).toBe('https://wynd.mixfed.ru');
		});
});
