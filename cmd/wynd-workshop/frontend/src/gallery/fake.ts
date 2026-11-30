// Подставной Go для стенда (gallery.html): каждая сцена задаёт ответы сама,
// остальное — безобидные значения по умолчанию.
import type {
	ConnectResult,
	InspectResult,
	MovePlan,
	Plan,
	Progress,
	RemoteDirectoryCreation,
	RemoteDirectoryList,
	ServerPage,
	ServiceResult,
	StepState
} from '../api';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Fake = Record<string, (...args: any[]) => unknown>;

/** Ответ, который не приходит никогда: экран «ждём». */
export const never = () => new Promise(() => {});

export const connected: ConnectResult = {
	status: 'connected',
	host: '45.144.64.241'
};

export const steps = (...s: [string, StepState['status'], string?][]): StepState[] =>
	s.map(([title, status, note], i) => ({ id: `s${i}`, title, status, note }));

export const report: InspectResult = {
	ok: true,
	report: {
		findings: [
			{ id: 'os', level: 'ok', text: 'Debian 13', plan: 'подходит' },
			{ id: 'docker', level: 'note', text: 'Docker нет', plan: 'поставим' },
			{ id: 'disk', level: 'ok', text: 'Свободно 18 ГБ' }
		],
		addresses: ['45.144.64.241'],
		raw: '## os\nDebian GNU/Linux 13 (trixie)\n## docker\nnot found\n## disk\n/dev/vda1 20G 2G 18G'
	}
};

export const plan: Plan = {
	ok: true,
	domain: 'family.example.ru',
	version: '0.43.3',
	install: ['Docker из хранилища Debian', 'Wynd 0.43.3 и Caddy — контейнерами'],
	change: ['Часовой пояс — Europe/Moscow'],
	keep: ['SSH и пользователи сервера'],
	duration: 'обычно 2–3 минуты',
	build: false,
	canBuild: true,
	unpublished: false
};

export const page = (
	over: Partial<ServerPage['state']> = {},
	top: Partial<ServerPage> = {}
): ServerPage => ({
	ok: true,
	state: {
		installed: true,
		version: '0.43.2',
		domain: 'family.example.ru',
		running: true,
		container: true,
		free_bytes: 4.3 * 1024 ** 3,
		...over
	},
	host: '198.51.100.4',
	latest: '0.43.3',
	copy_bytes: 12 * 1024 ** 2,
	live_copy: true,
	can_build: true,
	built: false,
	...top
});

export const service = (p: ServerPage, ok = true): ServiceResult => ({
	ok,
	message: ok ? undefined : 'Wynd не запустился',
	advice: ok ? undefined : 'Контейнер вышел с ошибкой — подробности ниже',
	log: [
		{
			command: 'docker compose up -d',
			output: 'Error: port is already allocated'
		}
	],
	page: p
});

export const progress = (s: StepState[], over: Partial<Progress> = {}): Progress => ({
	steps: s,
	log: [
		{
			command: 'apt-get install -y docker.io',
			output: 'Reading package lists... Done'
		}
	],
	running: true,
	done: false,
	...over
});

export const movePlan: MovePlan = {
	ok: true,
	domain: 'family.example.ru',
	version: '0.43.2',
	new_ip: '203.0.113.7',
	old_ip: '45.144.64.241',
	size: 1024 ** 3 * 2.4,
	data_only: false
};

/** Пульт: подключение по ключу сразу ведёт на страницу сервера. */
export const toPult = (p: ServerPage): Fake => ({
	Connect: () => connected,
	Inspect: () => ({
		...report,
		report: {
			...report.report,
			findings: [{ id: 'wynd', level: 'ok', text: 'Wynd 0.43.2' }]
		}
	}),
	ServerPage: () => p
});

export function makeBackend(over: Fake): Fake {
	type FakeProfile = {
		id: string;
		name: string;
		host: string;
		user: string;
		use_keys: boolean;
		remember: boolean;
		auto_connect: boolean;
		mode?: string;
		bind?: string;
		proxy_addr?: string;
		site_url?: string;
		site_kind?: string;
		site_checked?: boolean;
		root?: string;
	};
	let profiles: FakeProfile[] = [
		{
			id: 'family',
			name: 'Семейный сервер',
			host: '198.51.100.4',
			user: 'root',
			use_keys: true,
			remember: false,
			auto_connect: false
		},
		{
			id: 'new',
			name: 'Новый сервер',
			host: '203.0.113.7',
			user: 'root',
			use_keys: true,
			remember: false,
			auto_connect: false
		}
	];
	// Режим C70 помнит адреса в профиле — как в настоящем Go: окно после
	// перезапуска и смены профиля должно помнить режим и адреса.
	const externalState = () => {
		const p = profiles[0];
		return {
			bind: p?.bind ?? '',
			proxy_addr: p?.proxy_addr ?? '',
			site_kind: p?.site_kind ?? '',
			site_url: p?.site_url ?? ''
		};
	};
	const setExternal = (id: string, bind: string, proxy: string, kind: string, domain: string) => {
		const p = profiles.find((x) => x.id === id) ?? profiles[0];
		if (!p) return;
		p.mode = 'external-proxy';
		p.bind = bind;
		p.proxy_addr = proxy;
		p.site_kind = kind;
		p.site_url = domain ? `https://${domain}` : '';
		p.site_checked = false;
	};
	const clearExternal = () => {
		const p = profiles[0];
		if (p) {
			delete p.mode;
			delete p.bind;
			delete p.proxy_addr;
			delete p.site_kind;
			delete p.site_url;
			p.site_checked = false;
		}
		return {};
	};
	const setSiteChecked = (id: string, ok: boolean) => {
		const p = profiles.find((x) => x.id === id) ?? profiles[0];
		if (p) p.site_checked = ok;
	};
	// Готовый файл настройки для выбранного веб-сервера (кадр C70.4): имя
	// зависит от вида сервера, содержимое — короткая заготовка.
	const externalFile = () => {
		const p = profiles[0];
		const domain = (p?.site_url ?? '').replace(/^https:\/\//, '') || 'wynd.example.org';
		const kind = p?.site_kind ?? 'Caddy';
		const upstream = `http://${p?.bind ?? '192.168.1.20'}:7676`;
		if (kind === 'Apache') {
			return {
				name: `${domain}.apache.conf`,
				content: `# Wynd за Apache. Положите файл в sites-available и включите сайт.\nProxyPreserveHost On\nProxyPass / ${upstream}/ timeout=300\nProxyPassReverse / ${upstream}/\n`
			};
		}
		if (kind === 'nginx') {
			return {
				name: `${domain}.nginx.conf`,
				content: `# Wynd за nginx. Положите файл в sites-available и включите сайт.\nlocation / {\n\tproxy_pass ${upstream};\n\tproxy_read_timeout 300s;\n}\n`
			};
		}
		return {
			name: `Caddyfile.${domain}`,
			content: `# Wynd за Caddy. Допишите в Caddyfile на машине с веб-сервером.\n${domain} {\n\treverse_proxy ${upstream}\n}\n`
		};
	};
	const destinations = new Map<string, string>();
	const directories = new Map<string, Set<string>>();
	const canSelectDirectory = (path: string) => !['/', '/opt', '/srv', '/var'].includes(path);
	function foldersFor(id: string) {
		let paths = directories.get(id);
		if (!paths) {
			paths = new Set(['/', '/opt', '/opt/apps', '/opt/workshop', '/srv', '/srv/archives', '/srv/wynd', '/var']);
			directories.set(id, paths);
		}
		return paths;
	}
	const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';
	const base: Fake = {
		Profiles: () => structuredClone(profiles),
		SaveProfile: (p) => {
			const saved = { ...p, id: p.id || `profile-${profiles.length}` };
			profiles = profiles.filter((x) => x.id !== saved.id).concat(saved);
			return saved;
		},
		SetAutoConnect: (id, on) => {
			const p = profiles.find((p) => p.id === id);
			if (p) p.auto_connect = on;
		},
		RemoveProfile: (id) => {
			profiles = profiles.filter((p) => p.id !== id);
		},
		HasSavedPassword: () => false,
		Connect: () => connected,
		ConfirmHost: () => connected,
		Inspect: () => report,
		CheckDomain: (d: string) => ({
			domain: d,
			level: 'ok',
			text: 'указывает на этот сервер'
		}),
		MakePlan: () => plan,
		MakeExternalPlan: () => plan,
		ExternalState: () => externalState(),
		ClearExternal: () => clearExternal(),
		ExternalSiteConfig: () => externalFile(),
		CheckExternalSite: () => ({ ok: true, message: 'Соединение защищено. Ответил установленный Wynd.' }),
		SetExternalProxy: (id: string, bind: string, proxy: string, kind: string, domain: string) =>
			setExternal(id, bind, proxy, kind, domain),
		SetSiteChecked: (id: string, ok: boolean) => setSiteChecked(id, ok),
		SetInstallRoot: (id: string, root: string) => {
			const p = profiles.find((x) => x.id === id);
			if (p) p.root = root;
		},
		SaveTextFile: () => '',
		MakePlanWithPush: (domain: string, pushDomain: string) => ({
			...plan,
			domain,
			push_domain: pushDomain,
			install: [...(plan.install ?? []), `Сервер уведомлений ${pushDomain} — контейнером`]
		}),
		PlanPushAdd: (domain: string) => ({ ok: true, domain: domain.trim().toLowerCase() }),
		ApplyPushAdd: (domain: string) => service({
			...page(), push: { domain, cache: '12h', running: true, healthy: true }
		}),
		BrowseInstallDirectories: (id: string, requested: string): RemoteDirectoryList => {
			const paths = foldersFor(id);
			let path = (requested || '/opt/wynd').replace(/\/+$/, '') || '/';
			if (!path.startsWith('/')) return { ok: false, message: 'Путь должен начинаться с «/»' };
			while (!paths.has(path)) path = parentOf(path);
			const folders = [...paths].filter(child => child !== '/' && parentOf(child) === path).sort();
			return {
				ok: true, path, parent: path === '/' ? undefined : parentOf(path), can_select: canSelectDirectory(path),
				folders: folders.map(child => ({
					name: child.slice(child.lastIndexOf('/') + 1),
					can_select: canSelectDirectory(child),
					has_folders: [...paths].some(next => next !== '/' && parentOf(next) === child)
				}))
			};
		},
		CreateInstallDirectory: (id: string, parent: string, name: string): RemoteDirectoryCreation => {
			if (!name || name === '.' || name.trim() !== name || name.includes('/') || name.includes('..')) {
				return { ok: false, message: 'Укажите имя новой папки без пути' };
			}
			const paths = foldersFor(id);
			const path = `${parent === '/' ? '' : parent}/${name}`;
			if (paths.has(path)) return { ok: false, message: 'Папка или файл с таким именем уже есть' };
			paths.add(path);
			return { ok: true, path };
		},
		ChooseBuild: (on: boolean) => ({ ...plan, build: on }),
		StartInstall: () => progress(steps(['Docker', 'running'], ['Wynd', 'pending'])),
		InstallProgress: () => progress(steps(['Docker', 'running'], ['Wynd', 'pending'])),
		Rollback: () => ({ ok: true, log: null }),
		OpenLink: () => undefined,
		CopyText: () => true,
		Disconnect: () => undefined,
		Version: () => '0.4.1',
		ServerPage: () => page(),
		Service: () => service(page()),
		StartUpdate: () => progress(steps(['Скачаем', 'running'])),
		ReturnPrevious: () => service(page()),
		PickArchives: () => [],
		PickArchive: () => '',
		PickSave: () => '',
		PickFolder: () => '',
		MergeInfo: () => ({
			files: [],
			ok: false,
			summary: { circle_name: '', posts: 0, duplicates: 0, bytes: 0 }
		}),
		Merge: () => ({ ok: true, files: [] }),
		SplitInfo: () => undefined,
		Split: () => ({ ok: true, files: [] }),
		FullInfo: () => ({ ok: false }),
		Readable: () => ({ ok: true, files: [] }),
		ShowInFolder: () => undefined,
		PlanBackup: () => ({
			ok: true,
			total: 2.4 * 1024 ** 3,
			fetch: 2.4 * 1024 ** 3
		}),
		StartBackup: () => progress(steps(['Скачиваем', 'running'])),
		DefaultBackupFolder: () => 'C:\\Users\\Мария\\Documents\\Wynd\\family.example.ru',
		MoveSelect: () => connected,
		MoveConfirmHost: () => connected,
		MovePlan: () => movePlan,
		StartMove: () => progress(steps(['Wynd на новом сервере', 'running'])),
		MoveCheckNow: () => undefined,
		CancelMove: () => service(page()),
		FinishMove: () => 'new',
		CheckSelfUpdate: () => ({ available: false }),
		SelfUpdateProgress: () => ({ done: 0, total: 0 }),
		ApplySelfUpdate: () => '',
		ReleasesPage: () => undefined,
		AttestationsPage: () => undefined
	};

	const all = { ...base, ...over };
	if (over.MoveConnect) all.MoveSelect = over.MoveConnect;
	const scoped = new Set([
		'Connect',
		'ConfirmHost',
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
		'StartUpdate',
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
	const starts = new Set(['StartInstall', 'StartUpdate', 'StartBackup', 'StartMove']);
	const last = new Map<string, unknown>();
	return Object.fromEntries(
		Object.entries(all).map(([k, f]) => [
			k,
			async (...args: unknown[]) => {
				const id = String(args[0]);
				if (k === 'InstallProgress' && !over.InstallProgress && last.has(id)) return last.get(id);
				if (k === 'MoveSelect') destinations.set(id, String(args[1]));
				if (k === 'FinishMove') return destinations.get(id) ?? 'new';
				const res = await f(...(scoped.has(k) ? args.slice(1) : args));
				if (starts.has(k)) last.set(id, res);
				return res;
			}
		])
	);
}
