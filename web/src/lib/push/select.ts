import type { AndroidPushServers, AndroidPushStatus } from '$lib/android/push';

/**
 * Адрес сервера уведомлений, который нужно активировать при включении.
 *
 * Первое включение с Wynd Push: у доставщика ещё нет активного сервера, и
 * тему UnifiedPush создать нельзя. Тогда активируется адрес из `push_server`
 * текущего сервера — через подтверждение в самом доставщике (ACTIVATE_SERVER).
 *
 * Чужой доставщик (например, ntfy) не трогаем: его тема живёт на его сервере,
 * а адрес Wynd Push к нему не относится.
 */
export function pushServerToActivate(server: string, state: AndroidPushServers | null): string {
	if (!server) return '';
	if (!state?.installed || state.selected !== true) return '';
	if (state.active) return '';
	return server;
}

/**
 * Настройка уведомлений неполная: выбран Wynd Push, но сервер уведомлений не
 * назначен. Сохранённая подписка в предпочтениях Wynd может остаться с прошлого
 * запуска (например, после переустановки доставщика), но без активного сервера
 * доставщик ничего не отправит — переключатель не имеет права быть включённым
 * (слово владельца 03.12: «Уведомления включены, но не настроены»).
 *
 * Чужого доставщика не трогаем: у него своя тема и свой сервер, и отсутствие
 * активного адреса Wynd Push к его доставке не относится.
 */
export function isPushServerUnset(state: AndroidPushServers | null): boolean {
	return state?.installed === true && state.selected === true && !state.active;
}

/** State of the notification switch and its existing missing-server explanation. */
export function pushRegistrationState(
	status: AndroidPushStatus,
	state: AndroidPushServers | null,
	hasRegistration: boolean
) {
	const unset = isPushServerUnset(state);
	const requested = status.enabled && status.allowed;
	return {
		enabled: requested && hasRegistration && !unset,
		missing: requested && !hasRegistration && !unset,
		unsetNotice: unset
	};
}
