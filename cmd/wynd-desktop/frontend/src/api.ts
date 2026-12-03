// Мост к Go: Wails v3 зовёт сервис main.App по имени (те же имена, что в
// сгенерированных биндингах); адаптер написан руками, чтобы проверки фронтенда
// не требовали CLI wails3. mock-стенд по-прежнему подменяет мост через window.go.
// Оболочка проверяет адреса, хранит независимые источники интерфейса и
// переключает текущий сервер.
import { Application, Call, Events, Window as ThisWindow } from '@wailsio/runtime';

export interface CheckResult {
	origin: string;
	name: string;
	version: string;
	registration_mode: 'open' | 'invite' | 'closed' | string;
}

/** Копии по расписанию (план 66, функция 7). */
export interface BackupConfig {
	enabled: boolean;
	folder: string;
	schedule: 'daily' | 'weekly' | 'monthly' | 'custom';
	custom_days?: number;
	keep_mode: 'count' | 'days';
	keep: number;
	last_at?: string;
	last_circles?: number;
}

export interface Update {
	available: boolean;
	version?: string;
	notes?: string[];
	attestation?: string;
}

/** Ход скачивания обновления: байты и известный размер (0 — неизвестен). */
export interface UpdateProgress {
	done: number;
	total: number;
}

interface GoApp {
	Version(): Promise<string>;
	CheckSelfUpdate(): Promise<Update>;
	SelfUpdateProgress(): Promise<UpdateProgress>;
	ApplySelfUpdate(): Promise<string>;
	ReleasesPage(): Promise<void>;
	CheckServer(address: string): Promise<CheckResult>;
	CheckCurrent(): Promise<CheckResult>;
	CurrentServer(): Promise<CheckResult | null>;
	ForgetSelected(): Promise<void>;
	PreviewServer(address: string): Promise<CheckResult>;
	AllowServer(address: string): Promise<string>;
	AddServer(origin: string, name: string, version: string, mode: string): Promise<void>;
	AddInterface(address: string): Promise<CheckResult>;
	RemoveInterface(origin: string): Promise<void>;
	ListServers(): Promise<CheckResult[]>;
	SelectServer(origin: string): Promise<CheckResult>;
	InterfaceSource(): Promise<string>;
	SelectEmbedded(): Promise<void>;
	RequestClose(): Promise<void>;
	Notify(title: string, body: string): Promise<void>;
	TakePendingInvite(): Promise<string>;
	Autostart(): Promise<AutostartStatus>;
	SetAutostart(enabled: boolean): Promise<AutostartStatus>;
	GetBackupConfig(): Promise<BackupConfig>;
	SaveBackupConfig(cfg: BackupConfig): Promise<BackupConfig>;
	ChooseBackupFolder(): Promise<string>;
	OpenBackupFolder(): Promise<void>;
}

/** Автозапуск (план 66): та же запись, что читает веб-клиент в настройках. */
export interface AutostartStatus {
	enabled: boolean;
	stale: boolean;
	command: string;
}

interface Runtime {
	WindowMinimise(): void;
	WindowToggleMaximise(): void;
	WindowIsMaximised(): Promise<boolean>;
	Quit(): void;
}

const native: GoApp = {
	Version: () => Call.ByName('main.App.Version'),
	CheckSelfUpdate: () => Call.ByName('main.App.CheckSelfUpdate'),
	SelfUpdateProgress: () => Call.ByName('main.App.SelfUpdateProgress'),
	ApplySelfUpdate: () => Call.ByName('main.App.ApplySelfUpdate'),
	ReleasesPage: () => Call.ByName('main.App.ReleasesPage'),
	CheckServer: (address) => Call.ByName('main.App.CheckServer', address),
	CheckCurrent: () => Call.ByName('main.App.CheckCurrent'),
	CurrentServer: () => Call.ByName('main.App.CurrentServer'),
	ForgetSelected: () => Call.ByName('main.App.ForgetSelected'),
	PreviewServer: (address) => Call.ByName('main.App.PreviewServer', address),
	AllowServer: (address) => Call.ByName('main.App.AllowServer', address),
	AddServer: (origin, name, version, mode) =>
		Call.ByName('main.App.AddServer', origin, name, version, mode),
	AddInterface: (address) => Call.ByName('main.App.AddInterface', address),
	RemoveInterface: (origin) => Call.ByName('main.App.RemoveInterface', origin),
	ListServers: () => Call.ByName('main.App.ListServers'),
	SelectServer: (origin) => Call.ByName('main.App.SelectServer', origin),
	InterfaceSource: () => Call.ByName('main.App.InterfaceSource'),
	SelectEmbedded: () => Call.ByName('main.App.SelectEmbedded'),
	RequestClose: () => Call.ByName('main.App.RequestClose'),
	Notify: (title, body) => Call.ByName('main.App.Notify', title, body),
	TakePendingInvite: () => Call.ByName('main.App.TakePendingInvite'),
	Autostart: () => Call.ByName('main.App.Autostart'),
	SetAutostart: (enabled) => Call.ByName('main.App.SetAutostart', enabled),
	GetBackupConfig: () => Call.ByName('main.App.GetBackupConfig'),
	SaveBackupConfig: (cfg) => Call.ByName('main.App.SaveBackupConfig', cfg),
	ChooseBackupFolder: () => Call.ByName('main.App.ChooseBackupFolder'),
	OpenBackupFolder: () => Call.ByName('main.App.OpenBackupFolder'),
};

// Wails v3 не выставляет window.go, а веб-клиент сервера (и более старые
// сборки) зовёт методы оболочки через window.parent.go, как в v2: автозапуск,
// разрешение и запись сервера. Без этой точки они молча не работают.
const windowWithGo = window as unknown as { go?: { main?: { App?: GoApp } } };
if (!windowWithGo.go) windowWithGo.go = { main: { App: native } };

function bridge(): GoApp | undefined {
	return (window as unknown as { go?: { main?: { App?: GoApp } } }).go?.main?.App ?? native;
}

export function runtime(): Runtime {
	// mock-стенд задаёт window.runtime в виде v2; настоящее окно берёт v3.
	const mock = (window as unknown as { runtime?: Runtime }).runtime;
	if (mock) return mock;
	return {
		WindowMinimise: () => void ThisWindow.Minimise(),
		WindowToggleMaximise: () => void ThisWindow.ToggleMaximise(),
		WindowIsMaximised: () => ThisWindow.IsMaximised(),
		Quit: () => void Application.Quit(),
	};
}

// Версия окна для заголовка: та же, что проверяет самообновление.
export async function currentVersion(): Promise<string> {
	return (await bridge()?.Version()) ?? '';
}

// Новая версия окна: спрашивается при запуске; пусто — обновления нет
// или самообновление выключено в сборке.
export async function checkSelfUpdate(): Promise<Update | null> {
	const app = bridge();
	if (!app?.CheckSelfUpdate) return null;
	return app.CheckSelfUpdate();
}

// «Обновить и перезапустить»: «signature» — подпись не сошлась, иначе текст
// отказа; пусто — новая версия запущена, это окно закрывается.
export async function applySelfUpdate(): Promise<string> {
	return (await bridge()?.ApplySelfUpdate()) ?? '';
}

// Ход скачивания обновления, пока установка идёт: 0/0 — ещё не начали или
// размер неизвестен.
export async function selfUpdateProgress(): Promise<UpdateProgress> {
	return (await bridge()?.SelfUpdateProgress()) ?? { done: 0, total: 0 };
}

// Системный toast по сигналу клиента (план 66): мост сам гасит его, когда
// интерфейс на виду. В браузере оболочки нет — молча.
export async function notifyWindow(title: string, body: string): Promise<void> {
	await bridge()?.Notify(title, body);
}

// Копии по расписанию (план 66, функция 7).
export async function getBackupConfig(): Promise<BackupConfig> {
	return (await bridge()?.GetBackupConfig()) ?? {
		enabled: false,
		folder: '',
		schedule: 'daily',
		keep_mode: 'count',
		keep: 10
	};
}

export async function saveBackupConfig(cfg: BackupConfig): Promise<BackupConfig> {
	return (await bridge()?.SaveBackupConfig(cfg)) ?? cfg;
}

export async function chooseBackupFolder(): Promise<string> {
	return (await bridge()?.ChooseBackupFolder()) ?? '';
}

export async function openBackupFolder(): Promise<void> {
	await bridge()?.OpenBackupFolder();
}

// Приглашение из схемы wynd: (план 66, функция 4). Разбор адреса здесь —
// в тестах без Wails; оболочке уходит уже https-адрес приглашения.
export interface InviteLink {
	origin: string;
	path: string;
}

export function parseInviteLink(arg: string): InviteLink | null {
	if (!/^wynd:/i.test(arg)) return null;
	let rest = arg.slice(arg.indexOf(':') + 1);
	rest = rest.replace(/^\/\//, '');
	if (!/^open\?/i.test(rest)) return null;
	let urlParam = '';
	for (const pair of rest.slice(5).split('&')) {
		const [key, value] = pair.split('=');
		if (key === 'url') {
			urlParam = decodeURIComponent(value ?? '');
			break;
		}
	}
	try {
		const target = new URL(urlParam);
		if (target.protocol !== 'https:') return null;
		// Путь приглашения — маршрут клиента. Служебные пути окна (/__srv,
		// /__server, /__shell) и метка источника открыли бы в рамке страницу
		// другого сервера или командную страницу на origin окна (аудит 29.11).
		if (target.pathname.startsWith('/__') || target.searchParams.has('wynd')) return null;
		return { origin: target.origin, path: target.pathname + target.search };
	} catch {
		return null;
	}
}

/** Живое событие схемы wynd: от Go (второй запуск); null — слушателя нет. */
export function onInviteLink(handler: (link: InviteLink) => void): () => void {
	const off = Events.On('wynd:invite', (event: { data?: unknown }) => {
		const link = typeof event?.data === 'string' ? parseInviteLink(event.data) : null;
		if (link) handler(link);
	});
	return off;
}

/** Адрес, пришедший до загрузки оболочки: событие могло её не застать. */
export async function takePendingInvite(): Promise<InviteLink | null> {
	const arg = await bridge()?.TakePendingInvite();
	return arg ? parseInviteLink(arg) : null;
}

/**
 * Новая версия, найденная фоновой проверкой Go (каждые 6 часов). Оболочка
 * получает её событием и показывает полосу обновления, не дожидаясь
 * перезапуска окна: одной проверки при загрузке страницы для этого мало.
 */
export function onUpdateAvailable(handler: (update: Update) => void): () => void {
	const off = Events.On('wynd:update', (event: { data?: unknown }) => {
		const update = event?.data as Update | null;
		if (update && typeof update === 'object' && update.available && update.version) {
			handler(update);
		}
	});
	return off;
}

export async function openingReleases(): Promise<void> {
	await bridge()?.ReleasesPage();
}

// «Крестик» окна: со значком в трее окно прячется, без значка приложение
// закрывается — решает Go (RequestClose).
export async function closeWindow(): Promise<void> {
	await bridge()?.RequestClose();
}

export async function checkServer(address: string): Promise<CheckResult> {
	const app = bridge();
	if (!app) throw new Error('no bridge');
	return app.CheckServer(address);
}

export async function currentServer(): Promise<CheckResult | null> {
	const app = bridge();
	if (!app) return null;
	return app.CurrentServer();
}

export async function checkCurrent(): Promise<CheckResult> {
	const app = bridge();
	if (!app) throw new Error('no bridge');
	return app.CheckCurrent();
}

export async function forgetSelected(): Promise<void> {
	await bridge()?.ForgetSelected();
}

export async function previewServer(address: string): Promise<CheckResult> {
	const app = bridge();
	if (!app) throw new Error('no bridge');
	return app.PreviewServer(address);
}

export async function addInterface(address: string): Promise<CheckResult> {
	const app = bridge();
	if (!app) throw new Error('no bridge');
	return app.AddInterface(address);
}

export async function removeInterface(origin: string): Promise<void> {
	const app = bridge();
	if (!app) throw new Error('no bridge');
	await app.RemoveInterface(origin);
}

export async function listServers(): Promise<CheckResult[]> {
	return (await bridge()?.ListServers()) ?? [];
}

export async function selectServer(origin: string): Promise<CheckResult> {
	const app = bridge();
	if (!app) throw new Error('no bridge');
	return app.SelectServer(origin);
}

/** Источник интерфейса: вшитый клиент из окна или страницы выбранного сервера. */
export type InterfaceSource = 'embedded' | 'server';

export async function interfaceSource(): Promise<InterfaceSource> {
	const value = await bridge()?.InterfaceSource();
	return value === 'server' ? 'server' : 'embedded';
}

export async function selectEmbedded(): Promise<void> {
	const app = bridge();
	if (!app) throw new Error('no bridge');
	await app.SelectEmbedded();
}
