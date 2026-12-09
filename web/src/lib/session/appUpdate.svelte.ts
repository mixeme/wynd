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
 *
 * Ожидающий воркер не всегда активируется после перехода (C206: Vivaldi-PWA
 * и вкладка Firefox держат `waiting` навсегда) — тогда строка предлагала
 * обновиться на уже запущенную версию. Поэтому переход запоминает целевую
 * версию, и если после перезагрузки запущенная оболочка ей равна, строка
 * не предлагается, а проверка говорит «это последняя версия».
 */

import { appVersion } from '$lib/appinfo';

type UpdateFn = (reload?: boolean) => Promise<void>;

/** Ключ localStorage: версия, с которой нажали «Перейти на новую версию». */
const APPLIED_VERSION = 'wynd-update-applied';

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

/**
 * Запущенная оболочка — та, с которой нажали «Перейти». Ожидающий воркер мог
 * не активироваться (C206), но версия уже стоит: предложение обновиться — обман.
 * Заодно убирает запись, когда переход удался (версия сменилась).
 */
function appliedVersionStands(): boolean {
	try {
		const applied = localStorage.getItem(APPLIED_VERSION);
		if (applied === null) return false;
		if (applied !== appVersion) {
			// Оболочка сменилась — переход удался, пометка больше не нужна.
			localStorage.removeItem(APPLIED_VERSION);
			return false;
		}
		return true;
	} catch {
		return false; // Хранилище недоступно — считаем, что переход не завершён.
	}
}

function useRegistration(reg: ServiceWorkerRegistration | undefined): void {
	if (!reg) return;
	registration = reg;
	appUpdate.supported = true;
	if (reg.waiting && !appliedVersionStands()) appUpdate.pending = true;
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
				// Ожидающий воркер той же версии, что уже стоит (C206), строку не поднимает.
				if (!appliedVersionStands()) appUpdate.pending = true;
				// Оболочка скачана целиком: ход установки больше не нужен.
				appUpdate.done = 0;
				appUpdate.total = 0;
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
	if (appUpdate.pending) return 'available';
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
	// Ожидающий воркер той же версии, что уже стоит (C206), строку не поднимает:
	// обновляться не на что, даже если браузер его не активировал.
	if (registration.waiting && !appliedVersionStands()) appUpdate.pending = true;
	return appUpdate.pending ? 'available' : 'latest';
}

/** Перезагрузиться на новой версии. */
export async function applyAppUpdate(): Promise<void> {
	// До самой перезагрузки строка остаётся «Перейти на новую версию» и
	// говорит «перезагружаемся…»: иначе на миг показывалась проверка версии.
	if (appUpdate.applying) return;
	appUpdate.applying = true;
	// Запоминаем запущенную версию: если после перезагрузки она не сменится
	// (воркер не активировался — C206), строка не будет предлагать обновиться
	// на ту же самую версию.
	try {
		localStorage.setItem(APPLIED_VERSION, appVersion);
	} catch {
		/* Хранилище недоступно — строка живёт по воркеру, как раньше. */
	}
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
