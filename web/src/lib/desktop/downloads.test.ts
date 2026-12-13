import { afterEach, describe, expect, it } from 'vitest';
import { resolveDownloadTarget } from './downloads';

function bridge(origin: string, apiBase?: string) {
	(window as unknown as { __wyndDesktop?: { origin: string; apiBase?: string } }).__wyndDesktop = {
		origin,
		apiBase
	};
}

afterEach(() => {
	delete (window as unknown as { __wyndDesktop?: { origin: string; apiBase?: string } })
		.__wyndDesktop;
});

describe('resolveDownloadTarget', () => {
	it('без моста возвращает адрес как есть', () => {
		expect(resolveDownloadTarget('https://home.example.org/api/v1/x')).toBe(
			'https://home.example.org/api/v1/x'
		);
	});

	it('с мостом, без локального порта, возвращает как есть', () => {
		bridge('https://home.example.org');
		expect(resolveDownloadTarget('https://home.example.org/api/v1/x')).toBe(
			'https://home.example.org/api/v1/x'
		);
	});

	it('с локальным портом срезает его, оставляя относительный путь', () => {
		bridge('https://home.example.org', 'http://127.0.0.1:41000');
		expect(resolveDownloadTarget('http://127.0.0.1:41000/api/v1/archive/abc')).toBe(
			'/api/v1/archive/abc'
		);
	});

	it('с локальным портом срезает его с путём и query', () => {
		bridge('https://home.example.org', 'http://127.0.0.1:41000');
		expect(resolveDownloadTarget('http://127.0.0.1:41000/api/v1/sync?cursor=0')).toBe(
			'/api/v1/sync?cursor=0'
		);
	});

	it('чужой адрес не срезается', () => {
		bridge('https://home.example.org', 'http://127.0.0.1:41000');
		expect(resolveDownloadTarget('https://other.example.org/api/v1/x')).toBe(
			'https://other.example.org/api/v1/x'
		);
	});

	it('пустой apiBase не срезает', () => {
		bridge('https://home.example.org', '');
		expect(resolveDownloadTarget('https://home.example.org/api/v1/x')).toBe(
			'https://home.example.org/api/v1/x'
		);
	});
});
