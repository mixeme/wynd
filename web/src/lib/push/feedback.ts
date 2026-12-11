/**
 * Текст подсказки при неудачной настройке уведомлений. Один источник для
 * экрана «Уведомления» и баннера улицы: баннер не должен молча повторять
 * «Включить», когда включение прошло, а подписка не создалась.
 */
export function syncFailureHint(
	failures: { kind: 'server' | 'bridge'; host: string }[],
	anyRegistered: boolean,
	deliverer: string
): string {
	if (!failures.length) return '';
	const server = failures.filter((failure) => failure.kind === 'server');
	const bridge = failures.filter((failure) => failure.kind === 'bridge');
	const serverHosts = server.map((failure) => failure.host).join(', ');
	const bridgeHosts = bridge.map((failure) => failure.host).join(', ');
	if (!anyRegistered) {
		if (server.length && !bridge.length) {
			const reason =
				server.length === 1
					? `сервер ${serverHosts} не ответил`
					: `не ответили серверы ${serverHosts}`;
			return `Не удалось настроить уведомления: ${reason}. Проверьте связь и включите переключатель ещё раз.`;
		}
		if (bridge.length && !server.length) {
			return `Не удалось настроить уведомления: ${deliverer} не смог создать подписку. Проверьте приложение и включите переключатель ещё раз.`;
		}
		return `Не удалось настроить уведомления. Проверьте связь и приложение ${deliverer}, затем включите переключатель ещё раз.`;
	}
	const retry =
		'Остальные серверы настроены; чтобы повторить, выключите и включите переключатель ещё раз.';
	if (server.length && !bridge.length) {
		const reason =
			server.length === 1
				? `сервер ${serverHosts} не ответил`
				: `не ответили серверы ${serverHosts}`;
		return `Не удалось настроить уведомления: ${reason}. ${retry}`;
	}
	if (bridge.length && !server.length) {
		const reason =
			bridge.length === 1
				? `${deliverer} не смог создать подписку для сервера ${bridgeHosts}`
				: `${deliverer} не смог создать подписки для серверов ${bridgeHosts}`;
		return `Не удалось настроить уведомления: ${reason}. ${retry}`;
	}
	return `Не удалось настроить уведомления: не ответили серверы ${serverHosts}; ${deliverer} не смог создать подписку для сервера ${bridgeHosts}. ${retry}`;
}
