import { describe, expect, it } from 'vitest';
import { syncFailureHint } from './feedback';

describe('syncFailureHint', () => {
	it('возвращает пустую строку без сбоев', () => {
		expect(syncFailureHint([], false, 'Wynd Push')).toBe('');
	});
	it('сообщает о сервере, если ничего не настроено', () => {
		expect(syncFailureHint([{ kind: 'server', host: 'a.example' }], false, 'Wynd Push')).toContain(
			'сервер a.example не ответил'
		);
	});
	it('сообщает о доставщике, если он не создал подписку', () => {
		expect(syncFailureHint([{ kind: 'bridge', host: 'a.example' }], false, 'Wynd Push')).toContain(
			'Wynd Push не смог создать подписку'
		);
	});
	it('при частичном сбое просит повторить', () => {
		expect(syncFailureHint([{ kind: 'server', host: 'a.example' }], true, 'Wynd Push')).toContain(
			'выключите и включите переключатель ещё раз'
		);
	});
});
