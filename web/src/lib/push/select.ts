import type { AndroidPushServers } from '$lib/android/push';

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
