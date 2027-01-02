// То, что отдаёт Go (internal/workshop). Wails v3 зовёт сервис main.App по
// имени (те же имена, что в сгенерированных биндингах); адаптер-посредник не
// перечисляет методы вручную. Стенд галереи и тест по-прежнему подменяют мост
// через window.go.
import { Call } from '@wailsio/runtime';

export type Level = 'ok' | 'note' | 'block';

export interface ConnectInput {
	host: string;
	user: string;
	password: string;
	use_keys: boolean;
	remember: boolean;
	/** «Дальше входить по ключу» (кадр 1). */
	make_key: boolean;
}

export interface ConnectResult {
	status: 'connected' | 'unknown_host' | 'changed_host' | 'password_required' | 'error';
	host: string;
	fingerprint?: string;
	previous_fingerprint?: string;
	message?: string;
	advice?: string;
	key_note?: string;
}

export interface Finding {
	id: string;
	level: Level;
	text: string;
	plan?: string;
	advice?: string;
	/** Строка, которую человек вставит на сервере; after — текст под ней. */
	copy?: string;
	after?: string;
	/** Повторная проверка ничего не изменит: главная кнопка — «Другой сервер». */
	final?: boolean;
	/** Сертификат какого домена касается находка (certstale): для кнопки «Убрать сертификат». */
	domain?: string;
}

export interface Report {
	findings: Finding[] | null;
	addresses: string[] | null;
	proxy?: string;
	/** Файлы сайта у чужого веб-сервера, ведущие на Wynd, без нашей первой строки (кадры 5е, 5е2). */
	foreign_site?: string[] | null;
	/** Каталог установки, если Wynd на сервере уже стоит (свой или с оставленными данными). */
	root?: string;
	/** Срок сертификатов Let's Encrypt: домен → конец (unix-секунды). */
	certs?: Record<string, number> | null;
	raw: string;
}

export interface InspectResult {
	ok: boolean;
	message?: string;
	advice?: string;
	report: Report;
}

export interface DomainCheck {
	domain: string;
	level: Level;
	text: string;
	advice?: string;
}

export interface Plan {
	ok: boolean;
	message?: string;
	advice?: string;
	/** Короткая строка под заголовком плана: что уже проверено (режим C70). */
	note?: string;
	domain: string;
	version: string;
	push_domain?: string;
	install: string[] | null;
	change: string[] | null;
	keep: string[] | null;
	duration: string;
	build: boolean;
	canBuild: boolean;
	unpublished: boolean;
}

export interface StepState {
	id: string;
	title: string;
	status: 'pending' | 'running' | 'done' | 'failed';
	note?: string;
}

export interface LogEntry {
	command: string;
	output: string;
}

export interface Failure {
	step: string;
	message: string;
	advice: string;
	unpublished?: boolean;
}

export interface Progress {
	steps: StepState[] | null;
	log: LogEntry[] | null;
	running: boolean;
	done: boolean;
	failure?: Failure;
	site?: string;
	link?: string;
}

export interface RollbackResult {
	ok: boolean;
	message?: string;
	advice?: string;
	log: LogEntry[] | null;
	cert?: 'revoked' | 'failed';
	/** Чужой веб-сервер настройку не перечитал: ошибка была до удаления, появилась после него или не вышло перечитать. */
	stale?: 'before' | 'after' | 'reload';
	report?: Report;
	plan?: Plan;
	/** Снятый режим C70: где остались настройка сайта и сертификат. */
	external?: { bind: string; proxy_addr: string };
}

export interface UpdateMark {
	from: string;
	to: string;
	ref: string;
	stopped: boolean;
	start_after: boolean;
	started: string;
	copied?: boolean;
}

export interface ServerState {
	installed: boolean;
	root?: string;
	version?: string;
	image?: string;
	domain?: string;
	running: boolean;
	container: boolean;
	stopped_at?: string;
	free_bytes: number;
	update?: UpdateMark;
	/** Переезд с этого сервера начат и не закончен (кадр 9в2). */
	move?: MoveMark;
	/** Адрес сервера уведомлений из push.yaml — даже если push поставлен вне Мастерской. */
	push_server?: string;
}

export interface MoveMark {
	to: string;
	started: string;
	remove_old?: boolean;
	transferred?: boolean;
	launched?: boolean;
}

/** Страница сервера, где Wynd уже стоит (пульт, кадры 7а–7е). */
export interface ServerPage {
	ok: boolean;
	message?: string;
	advice?: string;
	state: ServerState;
	/** Адрес сервера: при переезде домен у старого и нового один (кадр 9в2). */
	host: string;
	latest?: string;
	copy_bytes: number;
	live_copy: boolean;
	can_build: boolean;
	/** Стоящий Wynd собран на сервере — план обновления сразу со сборкой (7б4). */
	built: boolean;
	/** Wynd поставлен не Мастерской и не так, как ставит она — только переезд (7з). */
	foreign?: ForeignWynd;
	push?: PushState;
	push_error?: string;
}

export interface PushState {
	domain: string;
	cache: string;
	version?: string;
	running: boolean;
	healthy: boolean;
	pending_cache?: string;
	removing?: boolean;
	adding?: boolean;
}

export interface PushAddPlan {
	ok: boolean;
	domain?: string;
	message?: string;
	advice?: string;
}

export type ServiceAction = 'start' | 'stop' | 'restart';
export type PushAction = ServiceAction | 'cache' | 'remove';

export interface ForeignWynd {
	kind: 'service' | 'container' | 'process';
	name: string;
	data_dir: string;
	url?: string;
	running: boolean;
	version?: string;
}

export interface ServiceResult {
	ok: boolean;
	message?: string;
	advice?: string;
	log: LogEntry[] | null;
	page: ServerPage;
}

export interface UpdateOptions {
	stop_for_copy: boolean;
	start_after: boolean;
	build: boolean;
}

/** Архивы на этом компьютере (кадры 11а–11г). */
export interface ArchiveSummary {
	circle_name: string;
	from?: string;
	to?: string;
	posts: number;
	duplicates: number;
	bytes: number;
}

export interface ArchiveFile {
	path: string;
	name: string;
	ok: boolean;
	error?: string;
	summary: ArchiveSummary;
}

export interface MergeInfo {
	files: ArchiveFile[] | null;
	ok: boolean;
	summary: ArchiveSummary;
	suggest?: string;
}

export interface SplitInfo {
	file: ArchiveFile;
	years: { year: number; summary: ArchiveSummary }[] | null;
}

export interface ArchiveResult {
	ok: boolean;
	message?: string;
	files?: string[] | null;
}

export interface FullInfo {
	ok: boolean;
	name?: string;
	bytes?: number;
	encrypted?: boolean;
}

export interface LocalBackupPlan {
	ok: boolean;
	message?: string;
	total: number;
	fetch: number;
	prev?: string;
	encrypted?: boolean;
}

export interface BackupOptions {
	folder: string;
	site: 'keep' | 'pause' | 'stop';
	password: string;
}

export interface MovePlan {
	ok: boolean;
	message?: string;
	advice?: string;
	domain: string;
	version: string;
	new_ip: string;
	old_ip: string;
	size: number;
	/** На старом Wynd не со своим Caddy: переезжают только данные (кадр 9б2). */
	data_only: boolean;
	old_proxy?: string;
	/** Переезд на этот сервер уже начат (9в2): продолжаем с того шага, где остановился. */
	resume?: boolean;
	remove_old?: boolean;
	/** Старый Wynd поставлен не Мастерской (7з): убрать его нельзя, выбора на 9б нет. */
	foreign?: boolean;
}

/** Новая Мастерская (кадры 10а–10в). */
export interface SelfUpdate {
	available: boolean;
	version?: string;
	notes?: string[] | null;
	attestation?: string;
}

/** Ход скачивания обновления: байты и известный размер (0 — неизвестен). */
export interface UpdateProgress {
	done: number;
	total: number;
}

export interface ServerProfile {
	id: string;
	name: string;
	host: string;
	user: string;
	use_keys: boolean;
	remember: boolean;
	auto_connect: boolean;
	/** Каталог установки на сервере; пусто — /opt/wynd. */
	root?: string;
	/** Режим C70: external-proxy — веб-сервер на другой машине. */
	mode?: string;
	bind?: string;
	proxy_addr?: string;
	site_url?: string;
	site_kind?: string;
	site_checked?: boolean;
	last_check?: {
		at: string;
		domain?: string;
		version?: string;
		installed: boolean;
		running: boolean;
		free_bytes: number;
		root?: string;
	};
	busy?: boolean;
	reserved_by?: string;
}

export interface ProfileRequest {
	id: number;
	password: string;
	auto: boolean;
	makeKey?: boolean;
}
export interface ProfileViewState {
	status: string;
	busy: boolean;
	connected: boolean;
}

export interface RemoteDirectoryFolder {
	name: string;
	has_folders: boolean;
	can_select: boolean;
}

export type RemoteDirectoryList =
	| { ok: true; path: string; parent?: string; folders: RemoteDirectoryFolder[]; can_select: boolean; truncated?: boolean }
	| { ok: false; message: string; disconnected?: boolean };

export type RemoteDirectoryCreation =
	| { ok: true; path: string }
	| { ok: false; message: string; disconnected?: boolean };

export interface ExternalSiteCheck {
	ok: boolean;
	message: string;
	advice?: string;
	/** Заголовок плашки с причиной (кадр C70.6). */
	title?: string;
}

export interface ExternalState {
	bind?: string;
	proxy_addr?: string;
	site_kind?: string;
	site_url?: string;
	site_check?: ExternalSiteCheck;
}

export interface ExternalSiteFile {
	name?: string;
	content?: string;
	message?: string;
}

export interface Backend {
	Profiles(): Promise<ServerProfile[]>;
	SaveProfile(profile: ServerProfile): Promise<ServerProfile>;
	SetAutoConnect(id: string, on: boolean): Promise<void>;
	SetInstallRoot(id: string, root: string): Promise<void>;
	RemoveProfile(id: string): Promise<void>;
	HasSavedPassword(host: string, user: string): Promise<boolean>;
	Connect(password: string, makeKey: boolean): Promise<ConnectResult>;
	ConfirmHost(): Promise<ConnectResult>;
	ConfirmChangedHost(): Promise<ConnectResult>;
	Inspect(): Promise<InspectResult>;
	CheckDomain(domain: string): Promise<DomainCheck>;
	MakePlan(domain: string): Promise<Plan>;
	MakePlanWithPush(domain: string, pushDomain: string): Promise<Plan>;
	MakeExternalPlan(bind: string, proxyAddr: string, siteKind: string, domain: string): Promise<Plan>;
	ExternalState(): Promise<ExternalState>;
	ClearExternal(): Promise<ExternalState>;
	ExternalSiteConfig(kind: string): Promise<ExternalSiteFile>;
	CheckExternalSite(): Promise<ExternalSiteCheck>;
	SetExternalProxy(
		id: string,
		bind: string,
		proxyAddr: string,
		siteKind: string,
		domain: string
	): Promise<void>;
	SetSiteChecked(id: string, ok: boolean): Promise<void>;
	SaveTextFile(name: string, content: string): Promise<string>;
	ChooseBuild(on: boolean): Promise<Plan>;
	StartInstall(): Promise<Progress>;
	InstallProgress(): Promise<Progress>;
	Rollback(keepData: boolean): Promise<RollbackResult>;
	OpenLink(url: string): Promise<void>;
	CopyText(text: string): Promise<boolean>;
	Disconnect(): Promise<void>;
	Version(): Promise<string>;
	ServerPage(): Promise<ServerPage>;
	Service(action: ServiceAction): Promise<ServiceResult>;
	PushControl(action: PushAction, cache: string): Promise<ServiceResult>;
	PlanPushAdd(domain: string): Promise<PushAddPlan>;
	ApplyPushAdd(domain: string): Promise<ServiceResult>;
	BrowseInstallDirectories(path: string): Promise<RemoteDirectoryList>;
	CreateInstallDirectory(parent: string, name: string): Promise<RemoteDirectoryCreation>;
	DeleteStaleCert(domain: string): Promise<ServiceResult>;
	StartUpdate(opt: UpdateOptions): Promise<Progress>;
	BuildLogChunk(offset: number, limit: number): Promise<BuildLogChunk>;
	ReturnPrevious(): Promise<ServiceResult>;
	PickArchives(): Promise<string[] | null>;
	PickArchive(full: boolean): Promise<string>;
	PickSave(name: string): Promise<string>;
	PickFolder(): Promise<string>;
	MergeInfo(paths: string[]): Promise<MergeInfo>;
	Merge(paths: string[], out: string): Promise<ArchiveResult>;
	SplitInfo(path: string): Promise<SplitInfo>;
	Split(
		path: string,
		years: number[],
		from: string,
		to: string,
		dir: string
	): Promise<ArchiveResult>;
	FullInfo(path: string): Promise<FullInfo>;
	Readable(path: string, password: string, out: string): Promise<ArchiveResult>;
	ShowInFolder(path: string): Promise<void>;
	PlanBackup(folder: string): Promise<LocalBackupPlan>;
	StartBackup(opt: BackupOptions): Promise<Progress>;
	DefaultBackupFolder(domain: string): Promise<string>;
	MoveSelect(targetID: string, password: string): Promise<ConnectResult>;
	MoveConfirmHost(): Promise<ConnectResult>;
	MoveConfirmChangedHost(): Promise<ConnectResult>;
	MovePlan(): Promise<MovePlan>;
	StartMove(removeOld: boolean): Promise<Progress>;
	MoveCheckNow(): Promise<void>;
	CancelMove(): Promise<ServiceResult>;
	FinishMove(): Promise<string>;
	CheckSelfUpdate(): Promise<SelfUpdate>;
	SelfUpdateProgress(): Promise<UpdateProgress>;
	ApplySelfUpdate(): Promise<string>;
	ReleasesPage(): Promise<void>;
	AttestationsPage(): Promise<void>;
}

export interface BuildLogChunk {
	text: string;
	offset: number;
	total: number;
	error?: string;
}

const PROFILE_METHODS = new Set([
	'Connect',
	'ConfirmHost',
	'ConfirmChangedHost',
	'MoveConfirmChangedHost',
	'Inspect',
	'CheckDomain',
	'MakePlan',
	'MakePlanWithPush',
	'MakeExternalPlan',
	'ExternalState',
	'ClearExternal',
	'ExternalSiteConfig',
	'CheckExternalSite',
	'ChooseBuild',
	'StartInstall',
	'InstallProgress',
	'Rollback',
	'Disconnect',
	'ServerPage',
	'Service',
	'PushControl',
	'PlanPushAdd',
	'ApplyPushAdd',
	'BrowseInstallDirectories',
	'CreateInstallDirectory',
	'DeleteStaleCert',
	'StartUpdate',
	'BuildLogChunk',
	'ReturnPrevious',
	'PlanBackup',
	'StartBackup',
	'MoveSelect',
	'MoveConfirmHost',
	'MovePlan',
	'StartMove',
	'MoveCheckNow',
	'CancelMove',
	'FinishMove'
]);

// Capture an immutable ID for every view, including deferred polling callbacks.
export function profileBackend(raw: Backend, id: string): Backend {
	return new Proxy(raw, {
		get(target, key: keyof Backend) {
			const method = target[key];
			if (PROFILE_METHODS.has(key))
				return (...args: unknown[]) => Reflect.apply(method, target, [id, ...args]);
			return method;
		}
	});
}

// Настоящее окно: каждый метод сервиса main.App зовётся по имени. Объект-
// посредник избавляет от списка из полусотни методов в адаптере.
const native = new Proxy({} as Backend, {
	get(_target, key: string | symbol) {
		if (typeof key !== 'string') return undefined;
		return (...args: unknown[]) => Call.ByName(`main.App.${key}`, ...args);
	}
});

export function backend(profileID?: string): Backend {
	const raw =
		(window as unknown as { go?: { main?: { App?: Backend } } }).go?.main?.App ?? native;
	return profileID ? profileBackend(raw, profileID) : raw;
}
