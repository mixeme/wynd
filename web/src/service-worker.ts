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

type Extendable = Event & { waitUntil(promise: Promise<unknown>): void };

type SWSelf = {
	location: { origin: string };
	addEventListener(type: string, listener: (event: Event) => void): void;
};

const sw = self as unknown as SWSelf;

const CACHE = 'wynd-precache-v3';
// Именно `self.__WB_MANIFEST`: по этой строке workbox подставляет список
// файлов на сборке; через псевдоним он её не находит.
const manifest = (
	self as unknown as {
		__WB_MANIFEST: Array<{ url: string; revision: string | null }>;
	}
).__WB_MANIFEST;
const PRECACHE = manifest.map((entry) => entry.url);

sw.addEventListener('install', (event) => {
	(event as Extendable).waitUntil(
		(async () => {
			const cache = await caches.open(CACHE);
			await cache.addAll(PRECACHE);
		})()
	);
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
		fetchEvent.respondWith((async () => (await caches.match('/index.html')) || fetch(request))());
		return;
	}
	fetchEvent.respondWith((async () => (await caches.match(request)) || fetch(request))());
});
