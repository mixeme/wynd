import { expect, it } from 'vitest';
import { isPushServerUnset, pushRegistrationState, pushServerToActivate } from './select';
import type { AndroidPushServers } from '$lib/android/push';

const server = 'https://push.wynd.example';

function state(over: Partial<AndroidPushServers> = {}): AndroidPushServers {
	return { installed: true, servers: [], selected: true, ...over };
}

it('активирует адрес сервера, если Wynd Push выбран и активного сервера нет', () => {
	expect(pushServerToActivate(server, state())).toBe(server);
});

it('не трогает доставщика, если Wynd Push не выбран (например, ntfy)', () => {
	expect(pushServerToActivate(server, state({ selected: false }))).toBe('');
});

it('не активирует адрес, если Wynd Push не установлен', () => {
	expect(pushServerToActivate(server, state({ installed: false }))).toBe('');
	expect(pushServerToActivate(server, null)).toBe('');
});

it('не переключает уже активный сервер доставщика', () => {
	expect(pushServerToActivate(server, state({ active: 'https://push.other.example' }))).toBe('');
});

it('без адреса сервера (нет push_server) ничего не делает', () => {
	expect(pushServerToActivate('', state())).toBe('');
});

// Владелец 03.12: «Уведомления включены, но не настроены» — подписка в
// предпочтениях есть, а сервер у выбранного Wynd Push не назначен.
it('подписка без сервера у выбранного Wynd Push — настройка неполная', () => {
	expect(isPushServerUnset(state())).toBe(true);
});

it('назначенный сервер — настройка полная', () => {
	expect(isPushServerUnset(state({ active: 'https://push.wynd.example' }))).toBe(false);
});

it('чужой доставщик — не наша забота, даже без адреса', () => {
	expect(isPushServerUnset(state({ selected: false }))).toBe(false);
});

it('Wynd Push не установлен — это не «сервер не выбран»', () => {
	expect(isPushServerUnset(state({ installed: false }))).toBe(false);
	expect(isPushServerUnset(null)).toBe(false);
});

it('C228: активная или старая подписка без сервера выключает тумблер и показывает пояснение', () => {
	const enabled = { enabled: true, allowed: true, reason: '' } as const;
	expect(pushRegistrationState(enabled, state(), true)).toEqual({
		enabled: false,
		missing: false,
		unsetNotice: true
	});
	expect(pushRegistrationState({ ...enabled, enabled: false }, state(), false).unsetNotice).toBe(
		true
	);
	expect(pushRegistrationState(enabled, state({ active: server }), true)).toEqual({
		enabled: true,
		missing: false,
		unsetNotice: false
	});
	expect(pushRegistrationState(enabled, state({ selected: false }), true).enabled).toBe(true);
});
