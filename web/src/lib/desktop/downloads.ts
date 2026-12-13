// Скачивание в окне Настольного (план 84): клиент живёт в iframe оболочки и
// зовёт её Wails-методы через window.parent. Оболочка качает файл через
// выбранный сервер и кладёт в свою папку загрузок — без диалога «куда
// сохранить», если человек не включил «Спрашивать».
//
// Wails v3.1.0 не перехватывает скачивания WebView2, поэтому браузерный путь
// окна для этих ссылок не используется. В браузере, PWA и Android моста нет —
// там скачивание прежнее.
import { desktopBridge, desktopApiBase } from './bridge';

export interface DownloadConfig {
	/** Куда сохранять; пусто — системная папка загрузок. */
	folder: string;
	/** Каждый раз спрашивать, куда сохранить. */
	ask: boolean;
}

interface DesktopDownloadsApp {
	SaveDownload(target: string, suggested: string): Promise<string>;
	DownloadConfig(): Promise<DownloadConfig>;
	SaveDownloadConfig(cfg: DownloadConfig): Promise<DownloadConfig>;
	ChooseDownloadFolder(): Promise<string>;
	OpenDownloadFolder(): Promise<void>;
}

function desktopApp(): DesktopDownloadsApp | undefined {
	if (typeof window === 'undefined' || !desktopBridge()) return undefined;
	// Оболочка выставляет window.parent.go.main.App (api.ts), в том числе
	// методы папки загрузок: Wails v3 сам window.go не создаёт.
	const top = window.parent as unknown as { go?: { main?: { App?: DesktopDownloadsApp } } };
	const app = top.go?.main?.App;
	return app && typeof app.SaveDownload === 'function' ? app : undefined;
}

/**
 * В окне запросы идут через локальный порт оболочки (apiBase), а SaveDownload
 * проверяет адрес против выбранного сервера. Возвращаем относительный путь
 * (или адрес выбранного сервера), чтобы оболочка приняла ссылку.
 */
export function resolveDownloadTarget(target: string): string {
	const apiBase = desktopApiBase();
	if (apiBase && target.startsWith(apiBase)) {
		const relative = target.slice(apiBase.length);
		return relative || target;
	}
	return target;
}

/** Окно Настольного с методом скачивания: ссылки идут через оболочку. */
export function desktopDownloadsAvailable(): boolean {
	return desktopApp() !== undefined;
}

/**
 * Просит оболочку скачать файл. `suggested` — имя по умолчанию, если сервер
 * не прислал своё. Возвращает путь сохранённого файла; пусто — человек
 * отменил диалог.
 */
export async function saveDesktopDownload(target: string, suggested = ''): Promise<string> {
	const app = desktopApp();
	if (!app) throw new Error('desktop downloads unavailable');
	return app.SaveDownload(resolveDownloadTarget(target), suggested);
}

/** Настройки папки загрузок; в браузере — умолчание. */
export async function downloadConfig(): Promise<DownloadConfig> {
	const app = desktopApp();
	if (!app) return { folder: '', ask: false };
	return app.DownloadConfig();
}

/** Сохраняет настройки папки загрузок. */
export async function saveDownloadConfig(cfg: DownloadConfig): Promise<DownloadConfig> {
	const app = desktopApp();
	if (!app) return cfg;
	return app.SaveDownloadConfig(cfg);
}

/** Родной диалог выбора папки; пусто — отмена. */
export async function chooseDownloadFolder(): Promise<string> {
	const app = desktopApp();
	if (!app) return '';
	return app.ChooseDownloadFolder();
}

/** Показывает папку загрузок в Проводнике. */
export async function openDownloadFolder(): Promise<void> {
	const app = desktopApp();
	if (!app) return;
	await app.OpenDownloadFolder();
}
