import { describe, expect, it } from 'vitest';
import { moveDestinationUrl } from './move';

// Адрес нового сервера — поле сервера, и оно попадает в переход: только
// веб-адрес (правило source_url, аудит 2026-11-29).
describe('адрес нового сервера круга', () => {
	it('веб-адрес проходит как есть', () => {
		expect(moveDestinationUrl('https://wynd.example.org')).toBe('https://wynd.example.org');
		expect(moveDestinationUrl('http://127.0.0.1:7676/circles/abc')).toBe(
			'http://127.0.0.1:7676/circles/abc'
		);
	});

	it('не веб-схема не ведёт на переход', () => {
		for (const bad of [
			'javascript:alert(1)',
			'JavaScript:fetch("/__secrets")',
			'data:text/html,<script>alert(1)</script>',
			'file:///C:/Windows/win.ini',
			'wynd:open?url=x',
			'  ',
			'не адрес'
		]) {
			expect(moveDestinationUrl(bad)).toBeNull();
		}
	});

	it('нет адреса — нет перехода', () => {
		expect(moveDestinationUrl(undefined)).toBeNull();
		expect(moveDestinationUrl('')).toBeNull();
	});
});
