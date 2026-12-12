import { describe, expect, it } from 'vitest';
import {
	foreignWyndLinkOrigin,
	inviteLinkTarget,
	inviteTarget,
	loginLinkTarget,
	parseWyndLink
} from './links';

describe('parseWyndLink', () => {
	const here = 'https://home.example.org';

	it('parses circle invite paths', () => {
		expect(parseWyndLink('https://home.example.org/invite/abc123', here)).toBe('/invite/abc123');
		expect(parseWyndLink('/invite/abc123?members=1', here)).toBe('/invite/abc123?members=1');
	});

	it('parses server invite paths', () => {
		expect(parseWyndLink('https://home.example.org/join/xyz', here)).toBe('/join/xyz');
	});

	// Аудит 2026-09-22: ссылка на другой сервер не разбирается — её токен
	// иначе уходил на текущий сервер и оседал в его логах.
	it('rejects links to another server', () => {
		expect(parseWyndLink('https://other.example.org/invite/abc123', here)).toBeNull();
		expect(parseWyndLink('https://home.example.org:8443/invite/abc123', here)).toBeNull();
		expect(foreignWyndLinkOrigin('https://other.example.org/invite/abc123', here)).toBe(
			'https://other.example.org'
		);
		expect(foreignWyndLinkOrigin('https://home.example.org/invite/abc123', here)).toBeNull();
		expect(foreignWyndLinkOrigin('/invite/abc123', here)).toBeNull();
	});

	it('returns null for unrelated text', () => {
		expect(parseWyndLink('home.example.org', here)).toBeNull();
		expect(parseWyndLink('', here)).toBeNull();
	});
});

// Один разбор для вставки и для сканера: путь приглашения или отказ словами.
describe('inviteTarget', () => {
	const here = 'https://wynd.example';
	it('opens an invite of this server', () => {
		expect(inviteTarget(`${here}/invite/abc`, here)).toEqual({ path: '/invite/abc' });
	});
	it('refuses a link to another server without sending its token here', () => {
		const t = inviteTarget('https://other.example/invite/abc', here);
		expect('error' in t && t.error).toContain('другой сервер');
	});
	it('refuses plain text', () => {
		expect(inviteTarget('привет', here)).toEqual({ error: 'Это не ссылка-приглашение Wynd' });
	});
});

// Ссылка подключения устройства (план 72): «/?email=почта» того же сервера.
describe('parseWyndLink: login link', () => {
	const here = 'https://wynd.example';
	it('opens the login screen with the email from the link', () => {
		expect(parseWyndLink(`${here}/?email=anya%40example.com`, here)).toBe(
			'/?email=anya%40example.com'
		);
	});
	it('keeps other query parameters', () => {
		expect(parseWyndLink(`${here}/?email=a@b.c&x=1`, here)).toBe('/?email=a@b.c&x=1');
	});
	it('ignores the root without email', () => {
		expect(parseWyndLink(`${here}/`, here)).toBeNull();
	});
	it('refuses a login link to another server', () => {
		expect(parseWyndLink('https://other.example/?email=a@b.c', here)).toBeNull();
	});
});

// Ссылка подключения из QR, вставленная в поле обёртки (план 72).
describe('loginLinkTarget', () => {
	it('gives origin and email from a login link', () => {
		expect(loginLinkTarget('https://home.example.org/?email=anya%40example.com')).toEqual({
			origin: 'https://home.example.org',
			email: 'anya@example.com'
		});
	});
	it('accepts a foreign server — the wrapper switches to it', () => {
		expect(loginLinkTarget('https://other.example.org:8443/?email=a%40b.c')?.origin).toBe(
			'https://other.example.org:8443'
		);
	});
	it('ignores plain addresses and unrelated links', () => {
		expect(loginLinkTarget('home.example.org')).toBeNull();
		expect(loginLinkTarget('https://home.example.org/')).toBeNull();
		expect(loginLinkTarget('https://home.example.org/invite/tok?email=a@b.c')).toBeNull();
	});
});

// Ссылка-приглашение на любой сервер, вставленная в поле обёртки Настольного.
describe('inviteLinkTarget', () => {
	it('gives origin and path for an invite of any server', () => {
		expect(inviteLinkTarget('https://home.example.org/invite/abc123')).toEqual({
			origin: 'https://home.example.org',
			path: '/invite/abc123'
		});
	});
	it('accepts a server invite (join)', () => {
		expect(inviteLinkTarget('https://home.example.org/join/xyz')).toEqual({
			origin: 'https://home.example.org',
			path: '/join/xyz'
		});
	});
	it('keeps query parameters', () => {
		expect(inviteLinkTarget('https://home.example.org/invite/abc?members=1')).toEqual({
			origin: 'https://home.example.org',
			path: '/invite/abc?members=1'
		});
	});
	it('tolerates a trailing slash', () => {
		expect(inviteLinkTarget('https://home.example.org/invite/abc/')).toEqual({
			origin: 'https://home.example.org',
			path: '/invite/abc'
		});
	});
	it('accepts a foreign server — the wrapper switches to it', () => {
		expect(inviteLinkTarget('https://other.example.org:8443/invite/tok')?.origin).toBe(
			'https://other.example.org:8443'
		);
	});
	it('ignores plain addresses, roots and unrelated paths', () => {
		expect(inviteLinkTarget('home.example.org')).toBeNull();
		expect(inviteLinkTarget('https://home.example.org/')).toBeNull();
		expect(inviteLinkTarget('https://home.example.org/?email=a@b.c')).toBeNull();
		expect(inviteLinkTarget('https://home.example.org/invite/')).toBeNull();
	});
});
