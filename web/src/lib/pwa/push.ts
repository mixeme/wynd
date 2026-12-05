/* Wynd: показ push-уведомлений. Подключается из service worker
 * (src/service-worker.ts) как обычный модуль — вместо прежнего
 * workbox.importScripts, которого в новом workbox нет.
 *
 * Сервер шлёт сигнал без текста журнала: тип, круг и счётчик. Текст записи
 * через push-сервисы Google, Mozilla и Apple не ходит — уведомление говорит
 * только, что случилось, а прочитать можно в приложении. Свой текст несут лишь
 * служебные сигналы (подписка, проверка из панели).
 */

type PushEventLike = Event & {
	data?: { json(): Record<string, unknown> };
	waitUntil(promise: Promise<unknown>): void;
};

type NotificationEventLike = Event & {
	notification: { close(): void; data?: { url?: string } };
	waitUntil(promise: Promise<unknown>): void;
};

const WYND_SIGNAL_TEXT: Record<string, string> = {
	post: 'Новая запись в круге',
	comment: 'Новый комментарий',
	reaction: 'Новая реакция',
	mention: 'Вас упомянули',
	invite: 'Вас позвали в круг',
	event: 'В круге изменения'
};

type SWWindow = {
	url: string;
	focus(): Promise<void>;
	navigate?(url: string): Promise<unknown>;
};

type SWSelf = {
	location: { origin: string };
	registration: {
		showNotification(title: string, options: Record<string, unknown>): Promise<void>;
	};
	clients: {
		matchAll(options: { type: 'window'; includeUncontrolled: boolean }): Promise<SWWindow[]>;
		openWindow(url: string): Promise<unknown>;
	};
	addEventListener(type: string, listener: (event: Event) => void): void;
};

const sw = self as unknown as SWSelf;

sw.addEventListener('push', (event) => {
	const push = event as PushEventLike;
	let signal: Record<string, unknown> = {};
	try {
		signal = push.data ? push.data.json() : {};
	} catch {
		signal = {};
	}
	const circleId = typeof signal.circle_id === 'string' ? signal.circle_id : '';
	const postId = typeof signal.post_id === 'string' ? signal.post_id : '';
	const type = typeof signal.type === 'string' ? signal.type : '';
	const title = typeof signal.title === 'string' ? signal.title : 'Wynd';
	const body =
		typeof signal.body === 'string' ? signal.body : WYND_SIGNAL_TEXT[type] || 'Новое в Wynd';
	// Уведомление ведёт в ленту круга и подсвечивает запись (?post=); обсуждение
	// открывается тапом по карточке. Без postId — просто лента круга: пустой
	// параметр не должен попадать в адрес.
	const circleUrl = circleId ? `/circles/${encodeURIComponent(circleId)}` : '/';
	const url = circleId && postId ? `${circleUrl}?post=${encodeURIComponent(postId)}` : circleUrl;
	// Один тег на круг и тип: пять записей подряд — одно уведомление, не пять.
	const tag = circleId ? `${circleId}:${type}` : `wynd:${type || 'signal'}`;
	push.waitUntil(
		sw.registration.showNotification(title, {
			body,
			tag,
			renotify: true,
			icon: '/icon-192.png',
			badge: '/icon-192.png',
			data: { url }
		})
	);
});

sw.addEventListener('notificationclick', (event) => {
	const click = event as NotificationEventLike;
	click.notification.close();
	const url = click.notification.data?.url || '/';
	click.waitUntil(
		(async () => {
			const windows = await sw.clients.matchAll({ type: 'window', includeUncontrolled: true });
			for (const client of windows) {
				if (new URL(client.url).origin !== sw.location.origin) continue;
				await client.focus();
				if (client.navigate) await client.navigate(url);
				return;
			}
			await sw.clients.openWindow(url);
		})()
	);
});
