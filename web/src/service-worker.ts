/* Wynd: service worker PWA (стратегия buildSW, бывший injectManifest).
 *
 * Раньше это собирал generateSW, а показ push-уведомлений подключался
 * через workbox.importScripts. В новом workbox такого параметра нет, поэтому
 * precache и переходы SPA задаются здесь, а push — обычным импортом.
 *
 * Без workbox: приложение — статика, нужен только precache оболочки и
 * офлайн-переходы. Новая версия не активируется сама (skipWaiting зовёт
 * virtual:pwa-register по кнопке): иначе Firefox на Android закрывал окно
 * при обновлении — решение appUpdate.svelte.ts.
 */

import './lib/pwa/push';
import { fetchClean, precache } from './lib/pwa/precache';

declare const __WYND_VERSION__: string;

type Extendable = Event & { waitUntil(promise: Promise<unknown>): void };

type ClientLike = { postMessage(message: unknown): void };

type SWSelf = {
	location: { origin: string };
	addEventListener(type: string, listener: (event: Event) => void): void;
	clients?: {
		matchAll(options: { type: string; includeUncontrolled: boolean }): Promise<ClientLike[]>;
	};
	skipWaiting(): Promise<void>;
};

const sw = self as unknown as SWSelf;

// v4: в v3 оболочка могла лечь ответом с пометкой redirected — сервер до
// 0.64.1 отвечал на прямой запрос к /index.html редиректом «Location: ./»
// (C201). При активации v4 кэш v3 стирается, оболочка качается начисто.
const CACHE = 'wynd-precache-v4';
// Именно `self.__WB_MANIFEST`: по этой строке workbox подставляет список
// файлов на сборке; через псевдоним он её не находит.
const manifest = (
	self as unknown as {
		__WB_MANIFEST: Array<{ url: string; revision: string | null }>;
	}
).__WB_MANIFEST;

/**
 * Ход установки видно открытым страницам: сам он не контролирует их,
 * поэтому просим и неконтролируемые (`includeUncontrolled`). Без сообщений
 * страница могла показать только «загружаем новую версию…» — сколько идёт
 * загрузка, не знал никто.
 */
function announceProgress(done: number, total: number): void {
	void sw.clients
		?.matchAll({ type: 'window', includeUncontrolled: true })
		.then((clients) => {
			for (const client of clients) {
				client.postMessage({ type: 'wynd:sw-progress', done, total });
			}
		})
		.catch(() => {});
}

sw.addEventListener('install', (event) => {
	(event as Extendable).waitUntil(
		(async () => {
			const cache = await caches.open(CACHE);
			// Файлы кладутся по одному: ход установки видно, а сбой называет
			// файл. Отказ по-прежнему не даёт установке пройти.
			await precache(cache, manifest, announceProgress);
		})()
	);
});

sw.addEventListener('message', (event) => {
	// «Перейти на новую версию» в «Настройках»: workbox-window шлёт
	// SKIP_WAITING ожидающему воркеру. generateSW знал его сам, свой воркер —
	// нет: без этого ожидающий воркер не вставал, перезагрузка отдавала
	// старую оболочку, и обновление выглядело сломанным (C176).
	const message = event as Event & {
		data?: { type?: string };
		ports?: Array<{ postMessage(message: unknown): void }>;
	};
	const data = message.data;
	if (data?.type === 'SKIP_WAITING') {
		void sw.skipWaiting();
		return;
	}
	// Странице нужно отличить настоящую новую версию от застрявшего дубля
	// уже запущенной сборки (C206, Vivaldi): она спрашивает версию по
	// MessageChannel. Старые сборки молчат — страница решает по прекэшу.
	if (data?.type === 'wynd:sw-version') {
		message.ports?.[0]?.postMessage({ type: 'wynd:sw-version', version: __WYND_VERSION__ });
	}
});

sw.addEventListener('activate', (event) => {
	(event as Extendable).waitUntil(
		(async () => {
			for (const key of await caches.keys()) {
				if (
					key !== CACHE &&
					(key.startsWith('wynd-precache') || key.startsWith('workbox-precache'))
				) {
					await caches.delete(key);
				}
			}
		})()
	);
});

/**
 * Оболочка в кэше начисто: перекачиваем /index.html и кладём поверх
 * отравленной записи (C201). Без сети запись остаётся до следующего
 * захода — навигации и так идут мимо кэша, пока она с пометкой redirected.
 */
async function refreshShell(): Promise<void> {
	try {
		const response = await fetchClean('/index.html');
		if (!response.ok) return;
		const cache = await caches.open(CACHE);
		await cache.put('/index.html', response);
	} catch {
		// Сервер не ответил: поправится при следующем заходе.
	}
}

sw.addEventListener('fetch', (event) => {
	const fetchEvent = event as Extendable & {
		request: Request;
		respondWith(r: Promise<Response>): void;
	};
	const request = fetchEvent.request;
	if (request.method !== 'GET') return;
	const url = new URL(request.url);
	if (url.origin !== sw.location.origin) return;
	// API, поток /sync и медиа — сетью, как и раньше; офлайн их не подменяем.
	if (
		url.pathname.startsWith('/api/') ||
		url.pathname === '/sync' ||
		url.pathname.startsWith('/sync/')
	) {
		return;
	}
	if (request.mode === 'navigate') {
		fetchEvent.respondWith(
			(async () => {
				const cached = await caches.match('/index.html');
				// Redirect-ответ оболочки навигации отдавать нельзя (C201): Safari
				// и Chromium показывают страницу ошибки, приложение больше не
				// открывается вовсе. Запись перекачиваем в фоне, навигация идёт
				// за оболочкой в сеть — «/» сервер отдаёт без редиректа, как и
				// любой маршрут клиента (SPA-фолбэк).
				if (cached?.redirected) fetchEvent.waitUntil?.(refreshShell());
				else if (cached) return cached;
				return await fetch('/');
			})()
		);
		return;
	}
	fetchEvent.respondWith((async () => (await caches.match(request)) || fetch(request))());
});
