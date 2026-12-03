/**
 * Новая версия приложения (план 46, C19).
 *
 * Сама она встаёт при следующем запуске: скачанный воркер ждёт, пока
 * приложение закроют, и браузер включает его без перезагрузки страницы.
 * Сами страницу не перезагружаем ни на запуске, ни в фоне: веб-приложение
 * Firefox на Android от перезагрузки теряет окно, и следующее нажатие на
 * значок только мигало экраном. В «Настройках» версию можно поставить
 * сразу — проверить сервер и перезагрузиться на новой версии.
 * Неотправленное лежит в очереди IndexedDB и переживает перезагрузку;
 * идущая загрузка продолжится с того же места (сессии загрузки).
 */

import { appVersion } from '$lib/appinfo';

type UpdateFn = (reload?: boolean) => Promise<void>;

export const appUpdate = $state({
	/** Новая версия скачана и ждёт. */
	pending: false,
	/** Переходим на неё: страница перезагружается. */
	applying: false,
	/** Сервис-воркер есть: проверять можно. */
	supported: false,
	/** Ход установки нового воркера: файлов уже в кэше и всего. */
	done: 0,
	total: 0
});

let update: UpdateFn | null = null;
let registration: ServiceWorkerRegistration | undefined;
/** Сообщения воркера слушаем один раз, сколько бы раз ни звали init. */
let listening = false;

/** Сколько ждать ответ ожидающего воркера о своей версии. */
const WORKER_REPLY_MS = 1500;

/**
 * Спросить у ожидающего воркера версию его сборки (C206). В Vivaldi бывает
 * `waiting`, который на деле — та же сборка, что уже запущена: активация не
 * прошла, а строка «Перейти на новую версию» висит вечно. Версию сообщает
 * наш воркер по `wynd:sw-version`; старые сборки не отвечают — тогда решает
 * сверка оболочки в прекэше.
 */
function askWorkerVersion(worker: ServiceWorker): Promise<string | null> {
	return new Promise((resolve) => {
		if (typeof MessageChannel === 'undefined' || typeof worker.postMessage !== 'function') {
			resolve(null);
			return;
		}
		const channel = new MessageChannel();
		const timer = setTimeout(() => resolve(null), WORKER_REPLY_MS);
		channel.port1.onmessage = (event: MessageEvent) => {
			clearTimeout(timer);
			const data = event.data as { type?: string; version?: string } | undefined;
			resolve(
				data?.type === 'wynd:sw-version' && typeof data.version === 'string' ? data.version : null
			);
		};
		try {
			worker.postMessage({ type: 'wynd:sw-version' }, [channel.port2]);
		} catch {
			clearTimeout(timer);
			resolve(null);
		}
	});
}

/** Сравнение версий вида X.Y.Z: отрицательное — a старее b. */
function compareVersions(a: string, b: string): number {
	const pa = a.split('.').map((part) => Number.parseInt(part, 10) || 0);
	const pb = b.split('.').map((part) => Number.parseInt(part, 10) || 0);
	for (let i = 0; i < 3; i += 1) {
		const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
		if (diff !== 0) return diff < 0 ? -1 : 1;
	}
	return 0;
}

/**
 * Оболочка в самом новом кэше прекэша — та же сборка, что запущена?
 * Запасной признак для воркеров до рукопожатия: в C206 кэш `wynd-precache-v4`
 * уже содержал ровно ту сборку, которую показывала страница. Имя кэша с
 * версией сортируем численно; сверяем хеш `entry/start.*.js`.
 */
async function newestCacheMatchesPage(): Promise<boolean> {
	try {
		if (typeof caches === 'undefined' || typeof document === 'undefined') return false;
		const src = document.querySelector<HTMLScriptElement>('script[src*="entry/start."]')?.src;
		const match = src?.match(/entry\/start\.([^/"']+)\.js/);
		if (!match) return false;
		const names = (await caches.keys()).filter((name) => name.startsWith('wynd-precache'));
		if (names.length === 0) return false;
		names.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
		const cache = await caches.open(names[names.length - 1]);
		const shell = await cache.match('/index.html');
		if (!shell) return false;
		return (await shell.text()).includes(`entry/start.${match[1]}.js`);
	} catch {
		return false;
	}
}

/**
 * Ожидающий воркер — это уже запущенная (или более старая) сборка?
 * Тогда предлагать переход нечего: версия не новая, а браузер не смог
 * активировать дубль. Настоящая новая версия отвечает версией больше
 * `appVersion` — её строка и показывает.
 */
async function waitingIsRunningBuild(worker: ServiceWorker): Promise<boolean> {
	const version = await askWorkerVersion(worker);
	if (version) return compareVersions(version, appVersion) <= 0;
	return newestCacheMatchesPage();
}

/** Пересчитать строку обновления по текущему ожидающему воркеру. */
async function refreshWaiting(): Promise<void> {
	if (appUpdate.applying) return;
	const waiting = registration?.waiting;
	if (!waiting) return;
	appUpdate.pending = !(await waitingIsRunningBuild(waiting));
}

function useRegistration(reg: ServiceWorkerRegistration | undefined): void {
	if (!reg) return;
	registration = reg;
	appUpdate.supported = true;
	void refreshWaiting();
}

/** Воркер сообщает, сколько файлов оболочки уже в кэше. */
function onWorkerMessage(event: MessageEvent): void {
	const data = event.data as { type?: string; done?: number; total?: number } | undefined;
	if (data?.type !== 'wynd:sw-progress') return;
	if (typeof data.done !== 'number' || typeof data.total !== 'number' || data.total <= 0) return;
	appUpdate.done = Math.min(data.done, data.total);
	appUpdate.total = data.total;
}

/** Уже установленный воркер: строка в «Настройках» не ждёт регистрации. */
function useExistingRegistration(): void {
	void navigator.serviceWorker
		?.getRegistration()
		.then(useRegistration)
		.catch(() => {});
}

/** Корневой макет: регистрация сервис-воркера (не на 127.0.0.1). */
export function initAppUpdate(): void {
	useExistingRegistration();
	if (!listening && typeof navigator !== 'undefined' && navigator.serviceWorker) {
		navigator.serviceWorker.addEventListener?.('message', onWorkerMessage);
		listening = true;
	}
	void import('virtual:pwa-register').then(({ registerSW }) => {
		update = registerSW({
			immediate: true,
			onNeedRefresh() {
				appUpdate.pending = true;
				// Оболочка скачана целиком: ход установки больше не нужен.
				appUpdate.done = 0;
				appUpdate.total = 0;
				// Дубль уже запущенной сборки строку не поднимает (C206).
				void refreshWaiting();
			},
			onRegisteredSW(_url, reg) {
				useRegistration(reg);
			},
			// Сервер не ответил на запуске (нет сети, медленная связь):
			// регистрация падает, но установленный воркер на месте — без
			// этого строка обновления пропадала до следующего запуска.
			onRegisterError() {
				useExistingRegistration();
			}
		});
	});
}

/** Сколько ждать скачивания новой версии, прежде чем отпустить строку. */
const DOWNLOAD_WAIT_MS = 120_000;

/**
 * Спросить сервер: новая версия готова, это последняя или спросить не вышло.
 * Пока новая версия скачивается — onDownloading (строка пишет об этом);
 * не скачалась за DOWNLOAD_WAIT_MS — 'downloading': встанет сама, строку
 * переключит onNeedRefresh.
 */
export async function checkAppUpdate(
	onDownloading?: () => void
): Promise<'available' | 'latest' | 'failed' | 'downloading'> {
	if (!registration) return 'failed';
	if (appUpdate.pending) {
		// Даже «ожидающая» строка может оказаться дублем запущенной сборки (C206):
		// перед ответом пересчитываем её по воркеру.
		if (registration.waiting) await refreshWaiting();
		if (appUpdate.pending) return 'available';
	}
	// Новая проверка — новый счёт файлов: прежний ход к этой установке не относится.
	appUpdate.done = 0;
	appUpdate.total = 0;
	if (!registration.installing) {
		try {
			await registration.update();
		} catch {
			// Нет сети или сервер не отдал воркер — «последняя версия» была бы неправдой.
			return 'failed';
		}
	}
	const installing = registration.installing;
	if (installing) {
		onDownloading?.();
		const settled = await new Promise<boolean>((resolve) => {
			const done = () => {
				if (installing.state === 'installed' || installing.state === 'redundant') resolve(true);
			};
			installing.addEventListener('statechange', done);
			setTimeout(() => resolve(false), DOWNLOAD_WAIT_MS);
			done();
		});
		if (!settled && !registration.waiting) return 'downloading';
	}
	if (registration.waiting) await refreshWaiting();
	return appUpdate.pending ? 'available' : 'latest';
}

/** Перезагрузиться на новой версии. */
export async function applyAppUpdate(): Promise<void> {
	// До самой перезагрузки строка остаётся «Перейти на новую версию» и
	// говорит «перезагружаемся…»: иначе на миг показывалась проверка версии.
	if (appUpdate.applying) return;
	appUpdate.applying = true;
	try {
		if (update) {
			await update(true);
			// Воркер мог встать без перезагрузки страницы — доводим переход сами.
			if (typeof location !== 'undefined') location.reload();
		} else if (typeof location !== 'undefined') {
			location.reload();
		}
	} catch {
		// Не вышло переключиться: скачанная версия не потеряна, строка снова работает.
		appUpdate.applying = false;
		appUpdate.pending = true;
	}
}
