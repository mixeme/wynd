import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import adapter from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { withPwa } from '@vite-pwa/sveltekit';
import { defineConfig } from 'vitest/config';

const root = path.resolve(fileURLToPath(import.meta.url), '..');
const version = readFileSync(path.join(root, '..', 'VERSION'), 'utf8').trim();
// Ревизия index.html в прекэше service worker'а. Workbox перекачивает запись
// только при смене ревизии, а index.html ссылается на хешированные чанки
// своей сборки. Ревизия = VERSION оставляла у установленного PWA старую
// оболочку после обновления из исходников без смены версии: её чанков уже
// нет ни в новом прекэше, ни на сервере, и клиент не загружался (план 42, SW-1).
const shellRevision = `${version}+${Date.now()}`;
const isTest = process.env.VITEST === 'true';

export default defineConfig({
	plugins: [
		withPwa(
			{
				preprocess: vitePreprocess(),
				adapter: adapter({
					pages: 'dist',
					assets: 'dist',
					fallback: 'index.html',
					precompress: false,
					strict: false
				})
			},
			{
				// Регистрация от корня, не от текущей страницы: SvelteKit с относительными
				// путями давал ./sw.js, и первый заход по /admin/… или /join/… просил
				// /admin/sw.js — 404, PWA не ставился.
				base: '/',
				scope: '/',
				strategies: 'buildSW',
				// Не autoUpdate: тот перезагружал страницу, как только новая версия
				// приходила на запуске, и веб-приложение Firefox на Android от такой
				// перезагрузки закрывало окно — «мигнуло и закрылось». Новая версия
				// ждёт и встаёт при следующем запуске (appUpdate.svelte.ts).
				registerType: 'prompt',
				manifest: {
					name: 'Wynd',
					short_name: 'Wynd',
					// Без theme_color (план 46, C23): установленное приложение Firefox на
					// Android красит им строку состояния и за тёмной темой не идёт; без
					// него оставляет системные цвета (проверено на телефоне, 0.28.2).
					// undefined, а не пропуск: иначе плагин подставит свой цвет по умолчанию.
					theme_color: undefined,
					background_color: '#F4F0E9',
					display: 'standalone',
					start_url: '/',
					lang: 'ru',
					icons: [
						// Обычные иконки — со скруглёнными углами: Firefox на Android и
						// установка на рабочий стол показывают их как есть, без маски.
						{ src: '/icon-192-rounded.png', sizes: '192x192', type: 'image/png' },
						{ src: '/icon-512-rounded.png', sizes: '512x512', type: 'image/png' },
						// Maskable остаётся во всё поле: маску задаёт площадка, прозрачные
						// углы она показала бы чёрным или белым.
						{
							src: '/icon-512.png',
							sizes: '512x512',
							type: 'image/png',
							purpose: 'maskable'
						}
					]
				},
				buildSW: {
					swSrc: 'src/service-worker.ts',
					// The plugin's default patterns leave out woff2, so offline would
					// drop back to system fonts.
					globStrict: false,
					globPatterns: ['client/**/*.{js,css,ico,png,svg,webp,webmanifest,woff2}']
				},
				kit: {
					adapterFallback: 'index.html',
					spa: {
						fallbackRevision: async () => shellRevision
					}
				}
			}
		)
	],
	define: {
		__WYND_VERSION__: JSON.stringify(version)
	},
	resolve: {
		conditions: isTest ? ['browser'] : undefined,
		// Kit 3 убрал встроенные $lib; alias остаётся в Vite, а пути для
		// типов — в tsconfig (config.alias у Kit устарел и даёт предупреждение).
		alias: {
			$lib: fileURLToPath(new URL('./src/lib', import.meta.url)),
			$ui: fileURLToPath(new URL('./src/lib/components', import.meta.url))
		}
	},
	server: {
		host: '127.0.0.1',
		watch: {
			// Avoid reload loops when production build writes web/dist (or stale web/build).
			ignored: ['**/dist/**', '**/build/**']
		},
		proxy: {
			'/api': {
				target: 'http://127.0.0.1:7676',
				changeOrigin: true
			}
		}
	},
	test: {
		include: ['src/**/*.{test,spec}.{js,ts}'],
		environment: 'jsdom',
		setupFiles: ['src/test/setup.ts']
	}
});
