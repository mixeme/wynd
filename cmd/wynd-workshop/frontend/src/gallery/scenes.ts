// Сцены стенда: каждая — ответы подставного Go и путь до экрана щелчками.
// Имя сцены — кадр макета docs/visual/workshop.html, где он есть.
import type { PushAction, PushState } from '../api';
import {
	type Fake,
	movePlan,
	never,
	page,
	plan,
	progress,
	report,
	service,
	steps,
	toPult
} from './fake';

export type Act =
	| { click: string; nth?: number }
	| { fill: string; value: string }
	| { tab: 'archives' }
 | { destination: string };

export interface Scene {
	name: string;
	fake?: Fake;
	acts?: Act[];
}

const key: Act = { click: 'Подключиться' };
const go: Act[] = [key];
const domain: Act[] = [{click:'Установить Wynd'}, { fill: 'family.example.ru', value: 'family.example.ru' }, { click: 'Проверить' }];

const legacyPlan = {
	...plan,
	version: '0.77.3',
	install: ['Wynd 0.77.3 и Caddy — контейнерами'],
	change: [
		'Сделаем резервную копию исходных данных Wynd',
		'Обновим данные по очереди: Wynd 0.53.4 → 0.53.8 → 0.77.3'
	],
	keep: ['Записи, фотографии и учётные записи Wynd', 'SSH и пользователи сервера'],
	duration: 'зависит от размера данных'
};

const blocks = {
	...report,
	report: {
		...report.report,
		findings: [
			{ id: 'os', level: 'ok' as const, text: 'Debian 13' },
			{
				id: 'ports',
				level: 'block' as const,
				text: 'Порты 80 и 443 заняты',
				advice: 'Их держит программа, которую мы не знаем. Освободите порты и проверьте снова.',
				copy: 'ss -ltnp | grep -E ":80 |:443 "',
				after: 'Команда покажет, какая программа держит порты.'
			}
		],
		raw: '## os\nDebian 13\n## ports\nLISTEN 0 511 0.0.0.0:80'
	}
};

const wyndHere = {
	...report,
	report: { ...report.report, findings: [...(report.report.findings ?? []), { id: 'wynd', level: 'ok' as const, text: 'Wynd уже стоит', plan: 'оставим как есть' }] }
};

const pult = page();
function pushPult(): Fake {
	let push: PushState | undefined = {
		domain: 'push.family.example.ru',
		cache: '12h',
		version: '2.0.0',
		running: true,
		healthy: true
	};
	const current = () => ({ ...pult, push });
	return {
		...toPult(pult),
		ServerPage: current,
		PushControl: (action: PushAction, cache: string) => {
			if (action === 'remove') push = undefined;
			else if (push && action === 'cache') push = { ...push, cache };
			else if (push) push = { ...push, running: action !== 'stop', healthy: action !== 'stop' };
			return { ok: true, log: [], page: current() };
		}
	};
}
// Wynd за чужим Apache, файл сайта ставили не мы (кадры 5е, 5е2).
const foreignApache = {
	...report,
	report: {
		...report.report,
		proxy: 'apache',
		foreign_site: ['/etc/apache2/sites-enabled/wynd.conf'],
		findings: [{ id: 'wynd', level: 'ok' as const, text: 'Wynd' }]
	}
};
const stoppedNoData = page({ running: false }, { latest: undefined });
const stopped = page({ running: false, stopped_at: '2026-10-24T09:00:00Z' }, { latest: undefined });
const interrupted = page({
	running: false,
	update: { from: '0.43.2', to: '0.43.3', ref: 'v0.43.3', stopped: true, start_after: true, started: '2026-10-24T11:05:00Z', copied: true }
});
const noRoom = page({ free_bytes: 20 * 1024 ** 2 });
// Wynd поставлен не Мастерской: служба и остановленный контейнер (кадр 7з).
const foreignService = page({ version: '0.43.2' }, {
	latest: undefined,
	foreign: { kind: 'service', name: 'wynd', data_dir: '/srv/wynd/data', url: 'https://family.example.ru', running: true, version: '0.43.2' }
});
const foreignStopped = page({ running: false, version: '0.43.2' }, {
	latest: undefined,
	foreign: { kind: 'container', name: '/home/anna/wynd', data_dir: '/home/anna/wynd/data', running: false, version: '0.43.2' }
});
const foreignFound = { ...report, report: { ...report.report, findings: [{ id: 'wyndelse', level: 'note' as const, text: 'Wynd на этом сервере поставлен не Мастерской' }] } };
const moving = page({ running: false, move: { to: '203.0.113.7', started: '2026-10-26T12:28:00Z', transferred: true } });

const doneSteps = steps(['Docker', 'done'], ['Wynd', 'done'], ['Сертификат', 'done']);

const archiveSummary = { circle_name: 'Семья', from: '2024-01-03', to: '2026-10-20', posts: 412, duplicates: 3, bytes: 1.2 * 1024 ** 3 };
const archiveFile = (name: string, ok = true) => ({
	path: `C:\\Архивы\\${name}`,
	name,
	ok,
	error: ok ? undefined : 'Это не архив Wynd',
	summary: archiveSummary
});

// C70: веб-сервер на другой машине (кадры C70.1–C70.8, приняты 29.11).
// Данные подставные — как в утверждённых кадрах: Raspberry Pi в локальной
// сети, веб-сервер на 192.168.1.10, сайт wynd.example.org.
const piProfile = {
	id: 'pi',
	name: 'Raspberry Pi',
	host: '192.168.1.20',
	user: 'root',
	use_keys: true,
	remember: false,
	auto_connect: false
};
const piReport = {
	ok: true,
	report: {
		findings: [{ id: 'os', level: 'ok' as const, text: 'Debian 13' }],
		addresses: ['192.168.1.20'],
		raw: '## os\nDebian GNU/Linux 13 (trixie)'
	}
};
// Строки плана режима C70 — как в настоящем Go (internal/workshop/external.go).
const c70PlanResult = {
	...plan,
	domain: 'wynd.example.org',
	install: [
		'Wynd и каталог данных /opt/wynd на 192.168.1.20.',
		'К Wynd из локальной сети сможет обращаться только ваш веб-сервер (192.168.1.10).',
		'Готовую настройку для вашего веб-сервера дадим после установки — применить её нужно будет самостоятельно.'
	],
	change: undefined,
	keep: undefined,
	duration: 'около минуты'
};
const c70Fakes = (over: Fake = {}) => ({
	Profiles: () => [piProfile],
	Inspect: () => piReport,
	MakeExternalPlan: () => c70PlanResult,
	...over
});
const c70Go = [...go, ...domain];
const c70Mode = [...c70Go, { click: 'Дальше — план' }];
const c70Address = [...c70Mode, { click: 'Выбрать этот способ', nth: 1 }];
const c70Form = [
	...c70Address,
	{ fill: 'family.example.ru', value: 'wynd.example.org' },
	{ fill: '192.168.1.10', value: '192.168.1.10' }
];
const c70Plan = [...c70Form, { click: 'Проверить и показать план' }];
const c70Route = [...c70Plan, { click: 'Установить Wynd' }];

export const SCENES: Scene[] = [
	{name:'0-empty',fake:{Profiles:()=>[]}},
 {name:'1-add',fake:{Profiles:()=>[]},acts:[{click:'Добавить сервер'}]},
 { name: '1-connect' },
	{ name: '1-connect-key', acts: [key] },
	{ name: '1-connect-wait', fake: { Connect: never }, acts: go },
	{
		name: '1-connect-fail',
		fake: { Connect: () => ({ status: 'error', host: 'x', message: 'Сервер назвал не тот отпечаток', fingerprint: 'SHA256:abc', advice: 'Не подключайтесь, пока не узнаете у хостинга, что случилось.' }) },
		acts: [{ click: 'Подключиться' }]
	},
	{ name: '1a-fingerprint', fake: { Connect: () => ({ status: 'unknown_host', host: 'x', fingerprint: 'SHA256:Qm1x0tFv8kQb2z3N7cWm0r5vP9yLwH4dJ6sE1aK2gU' }) }, acts: [{ click: 'Подключиться' }] },
	{ name: '2-inspect-wait', fake: { Inspect: never }, acts: go },
	{ name: '2-inspect-failed', fake: { Inspect: () => ({ ok: false, message: 'Осмотр не прошёл', advice: 'Связь оборвалась.', report: { findings: null, addresses: null, raw: '' } }) }, acts: go },
	{ name: '2-inspect', acts: go },
	{
		// Свежий сервер: Wynd ещё не стоит — здесь видно «Каталог на сервере»
		// (план «другой каталог установки Docker»).
		name: '2-inspect-new',
		fake: {
			Connect: () => ({ status: 'connected', host: '45.144.64.241' }),
			Inspect: () => ({ ...report, report: { ...report.report, findings: report.report.findings } }),
			ServerPage: () => page({ installed: false, version: '', domain: '', running: false, container: false, free_bytes: 18 * 1024 ** 3 })
		},
		acts: [...go, ...domain]
	},
	{ name: '2-inspect-domain-ok', acts: [...go, ...domain] },
	{
		name: '2-inspect-domain-bad',
		fake: { CheckDomain: (d: string) => ({ domain: d, level: 'block', text: `${d} пока никуда не указывает`, advice: 'У регистратора домена добавьте запись типа A.' }) },
		acts: [...go, ...domain]
	},
	{ name: '2a-blocks', fake: { Inspect: () => blocks }, acts: go },
	{ name: '2e-raw', fake: { Inspect: () => blocks }, acts: [...go, { click: 'подробнее, что проверили' }] },
	{ name: '2b-remove', fake: { Inspect: () => wyndHere, ServerPage: () => page({ container: false }) }, acts: [...go, { click: 'Убрать Wynd с сервера' }] },
	{ name: '3-plan', acts: [...go, ...domain, { click: 'Дальше — план' }, { click: 'Выбрать этот способ' }] },
	{ name: '3-legacy-chain', fake: { MakePlan: () => legacyPlan }, acts: [...go, ...domain, { click: 'Дальше — план' }, { click: 'Выбрать этот способ' }] },
	{
		name: '4-legacy-progress',
		fake: { MakePlan: () => legacyPlan, StartInstall: () => progress(steps(['Резервная копия исходных данных', 'done'], ['Обновление данных — Wynd 0.53.4', 'done'], ['Обновление данных — Wynd 0.53.8', 'running'], ['Запуск Wynd 0.77.3', 'pending'], ['Проверка сайта', 'pending'])) },
		acts: [...go, ...domain, { click: 'Дальше — план' }, { click: 'Выбрать этот способ' }, { click: 'Установить' }]
	},
	{
		name: '4a-legacy-failure',
		fake: { MakePlan: () => legacyPlan, StartInstall: () => progress(steps(['Резервная копия исходных данных', 'done'], ['Обновление данных — Wynd 0.53.4', 'done'], ['Обновление данных — Wynd 0.53.8', 'failed']), { running: false, failure: { step: 'legacy-0538', message: 'Не удалось обновить данные до Wynd 0.53.8', advice: 'Резервная копия исходных данных сохранена. При откате установки Мастерская вернёт из неё исходные данные.' } }) },
		acts: [...go, ...domain, { click: 'Дальше — план' }, { click: 'Выбрать этот способ' }, { click: 'Установить' }]
	},
	{ name: '3-plan-blocked', fake: { MakePlan: () => ({ ...plan, ok: false, message: 'Эту версию ещё нельзя поставить', advice: 'Подождите выпуска.' }) }, acts: [...go, ...domain, { click: 'Дальше — план' }, { click: 'Выбрать этот способ' }] },
	{ name: '4-install', acts: [...go, ...domain, { click: 'Дальше — план' }, { click: 'Выбрать этот способ' }, { click: 'Установить' }] },
	{
		name: '4a-install-failed',
		fake: { StartInstall: () => progress(steps(['Docker', 'done'], ['Wynd', 'failed']), { running: false, failure: { step: 's1', message: 'Wynd не скачался', advice: 'Хранилище образов не ответило.' } }) },
		acts: [...go, ...domain, { click: 'Дальше — план' }, { click: 'Выбрать этот способ' }, { click: 'Установить' }]
	},
	{
		name: '4a-install-rollback',
		fake: { Rollback: () => ({ ok: false, message: 'Откат не прошёл', advice: 'Docker не ответил', log: [{ command: 'docker compose down', output: 'Cannot connect to the Docker daemon' }] }), StartInstall: () => progress(steps(['Docker', 'done'], ['Wynd', 'failed']), { running: false, failure: { step: 's1', message: 'Wynd не скачался', advice: 'Хранилище образов не ответило.' } }) },
		acts: [...go, ...domain, { click: 'Дальше — план' }, { click: 'Выбрать этот способ' }, { click: 'Установить' }, { click: 'Откатить установку' }, { click: 'Удалить данные Wynd — записи, фотографии, учётные записи — и сертификат сайта' }, { click: 'Да, откатить' }, { click: 'подробности' }]
	},
	{ name: '5-done-link', fake: { StartInstall: () => progress(doneSteps, { running: false, done: true, link: 'https://family.example.ru/setup#k3J9xQ' }) }, acts: [...go, ...domain, { click: 'Дальше — план' }, { click: 'Выбрать этот способ' }, { click: 'Установить' }] },
	{ name: '5-done-nolink', fake: { StartInstall: () => progress(doneSteps, { running: false, done: true, site: 'https://family.example.ru' }) }, acts: [...go, ...domain, { click: 'Дальше — план' }, { click: 'Выбрать этот способ' }, { click: 'Установить' }] },
	{ name: '7a-server', fake: toPult(pult), acts: go },
	{ name: '7a-push', fake: pushPult(), acts: go },
	{ name: '7a2-server-stopped', fake: toPult(stopped), acts: go },
	{ name: '7a-ask-stop', fake: toPult(pult), acts: [...go, { click: 'Остановить' }] },
	{ name: '7e-interrupted', fake: toPult(interrupted), acts: go },
	{ name: '7a-service-error', fake: { ...toPult(pult), Service: () => service(pult, false) }, acts: [...go, { click: 'Перезапустить' }, { click: 'подробности' }] },
	{ name: '7a-remove', fake: { ...toPult(pult), Inspect: () => ({ ...report, report: { ...report.report, proxy: 'nginx', findings: [{ id: 'wynd', level: 'ok', text: 'Wynd' }] } }) }, acts: [...go, { click: 'Убрать Wynd с сервера' }] },
	// Certbot Stale (22.11): продление сломалось — наш сертификат остался, а сайт
	// из веб-сервера убран удалением с сохранением данных. Пульт: совет с
	// командой сразу под статусом сервера.
	{
		name: '7a-certstale',
		fake: {
			...toPult(stoppedNoData),
			DeleteStaleCert: () => ({ ok: true, log: null }),
			Inspect: () => ({
				...report,
				report: {
					...report.report,
					proxy: 'nginx',
					findings: [
						{
							id: 'certstale',
							level: 'note',
							text: 'Сертификат wynd3.mixfed.ru не продлевается',
							plan: 'истечёт 26.01.2027',
							advice: 'Поставьте Wynd заново — данные остались на месте, сайт и продление вернутся.',
							domain: 'wynd3.mixfed.ru'
						},
						{ id: 'wynd', level: 'note', text: 'Wynd на этом сервере не запущен, его данные на месте', plan: 'поставим снова с ними' }
					]
				}
			})
		},
		acts: go
	},
	// Предупреждение в окне удаления при сохранении данных за nginx (вариант «Б»).
	{
		name: '7a-remove-stale-warn',
		fake: {
			Inspect: () => ({
				...report,
				report: {
					...report.report,
					proxy: 'nginx',
					certs: { 'family.example.ru': 1799584000 },
					findings: [{ id: 'wynd', level: 'note', text: 'Wynd на этом сервере уже стоит', plan: 'проверим и доделаем, чего не хватает' }]
				}
			})
		},
		acts: [...go, { click: 'Убрать Wynd с сервера' }]
	},
	{
		name: '5e-remove-foreign-site',
		fake: { ...toPult(pult), Inspect: () => foreignApache },
		acts: [...go, { click: 'Убрать Wynd с сервера' }]
	},
	{
		name: '5e2-removed-foreign-site',
		fake: { ...toPult(pult), Inspect: () => foreignApache, Rollback: () => ({ ok: true, log: null, report: { ...foreignApache.report, findings: report.report.findings } }) },
		acts: [...go, { click: 'Убрать Wynd с сервера' }, { click: 'Да, убрать' }]
	},
	// A25 (кадры 10г–10е): полоса обновления поверх интерфейса вместо
	// отдельного экрана и тихой строки.
	{ name: '7a-selfbar', fake: { ...toPult(pult), CheckSelfUpdate: () => ({ available: true, version: '0.2.0', notes: ['Обновляется сама'], attestation: 'https://github.com/' }) }, acts: go },
	{ name: '7a-selfbar-hidden', fake: { ...toPult(pult), CheckSelfUpdate: () => ({ available: true, version: '0.2.0', notes: ['Обновляется сама'] }) }, acts: [...go, { click: 'Позже' }] },
	{ name: '10b-self', fake: { CheckSelfUpdate: () => ({ available: true, version: '0.2.0', attestation: 'https://github.com/' }), ApplySelfUpdate: never }, acts: [{ click: 'Обновить и перезапустить' }] },
	{ name: '10c-self-bad', fake: { CheckSelfUpdate: () => ({ available: true, version: '0.2.0' }), ApplySelfUpdate: () => 'signature' }, acts: [{ click: 'Обновить и перезапустить' }] },
	// 10ж (общая полоса UpdateBar): ход скачивания внутри полосы, высота прежняя.
	{ name: '10zh-self-progress', fake: { ...toPult(pult), CheckSelfUpdate: () => ({ available: true, version: '0.2.0', attestation: 'https://github.com/' }), SelfUpdateProgress: () => ({ done: 8200000, total: 17952256 }), ApplySelfUpdate: never }, acts: [...go, { click: 'Обновить и перезапустить' }] },
	// 10и (план 78): «Проверить сборку» после «Что нового» в полосе обновления.
	{ name: '10i-self-attest', fake: { ...toPult(pult), CheckSelfUpdate: () => ({ available: true, version: '0.2.0', notes: ['Обновляется сама'], attestation: 'https://github.com/' }) }, acts: go },
	{ name: '7z-foreign-service', fake: { ...toPult(foreignService), Inspect: () => foreignFound }, acts: go },
	{ name: '7z-foreign-stopped', fake: { ...toPult(foreignStopped), Inspect: () => foreignFound }, acts: go },
	{
		name: '7z-foreign-mplan',
		fake: { ...toPult(foreignService), Inspect: () => foreignFound, MovePlan: () => ({ ...movePlan, data_only: true, foreign: true }) },
		acts: [...go, { click: 'Перенести' }, {destination:'new'}, { click: 'Подключиться и проверить' }]
	},
	{
		name: '7z-foreign-mdone',
		fake: { ...toPult(foreignService), Inspect: () => foreignFound, MovePlan: () => ({ ...movePlan, data_only: true, foreign: true }), StartMove: () => progress(steps(['Готово', 'done']), { running: false, done: true }) },
		acts: [...go, { click: 'Перенести' }, {destination:'new'}, { click: 'Подключиться и проверить' }, { click: 'Переехать' }]
	},
	{ name: '7b-uplan', fake: toPult(pult), acts: [...go, { click: 'Обновить' }] },
	{ name: '7b-uplan-stopped', fake: toPult(page({ running: false, stopped_at: '2026-10-24T09:00:00Z' })), acts: [...go, { click: 'Обновить' }] },
	{ name: '7b-uplan-build', fake: toPult(pult), acts: [...go, { click: 'Обновить' }, { click: 'Собрать самому' }] },
	{ name: '7b4-uplan-built-on-server', fake: toPult(page({ image: 'wynd:0.43.2' }, { built: true })), acts: [...go, { click: 'Обновить' }] },
	{ name: '7b2-noroom', fake: toPult(noRoom), acts: [...go, { click: 'Обновить' }] },
	{ name: '7c-update', fake: { ...toPult(pult), StartUpdate: () => progress(steps(['Скачаем', 'done'], ['Копия', 'running', '12 МБ'], ['Запуск', 'pending'])) }, acts: [...go, { click: 'Обновить' }, { click: 'Обновить' }] },
	{
		name: '7d-update-failed',
		fake: { ...toPult(pult), StartUpdate: () => progress(steps(['Запуск', 'failed']), { running: false, failure: { step: 'start', message: 'Новая версия не запустилась', advice: 'Wynd вышел с ошибкой.' } }) },
		acts: [...go, { click: 'Обновить' }, { click: 'Обновить' }, { click: 'подробности' }]
	},
	{
		// C71: журнал больше 256 КБ — в окне хвост, начало догружается с сервера.
		name: '7d2-log-truncated',
		fake: {
			...toPult(pult),
			StartUpdate: () =>
				progress(steps(['Запуск', 'failed']), {
					running: false,
					failure: {
						step: 'image',
						message: 'Сборка Wynd завершилась с кодом 1',
						advice: 'Нажмите «Повторить» — сборка начнётся заново. Что делала сборка, видно в «Полный вывод сборки».'
					},
					log: [
						{
							command: 'bash -c (… docker build --progress=plain -f deploy/docker/Dockerfile .)',
							output:
								'… (начало вывода не сохранено; показаны последние 256 КБ)\n$ docker build --progress=plain -f deploy/docker/Dockerfile .\n' +
								Array.from({ length: 12 }, (_, i) => `#${14 + i} [web 4/5] RUN npm ci --omit=dev`).join('\n') +
								'\n#26 exporting to image\n#26 exporting layers 12.4s done'
						}
					]
				})
		},
		acts: [...go, { click: 'Обновить' }, { click: 'Обновить' }, { click: 'Полный вывод сборки' }]
	},
	{ name: '7g-udone', fake: { ...toPult(pult), StartUpdate: () => progress(doneSteps, { running: false, done: true }) }, acts: [...go, { click: 'Обновить' }, { click: 'Обновить' }] },
	{ name: '7g-udone-custom-root', fake: { ...toPult(page({ root: '/opt/recheck 2512' })), StartUpdate: () => progress(doneSteps, { running: false, done: true }) }, acts: [...go, { click: 'Обновить' }, { click: 'Обновить' }] },
	{ name: '8a-bplan', fake: toPult(pult), acts: [...go, { click: 'Сделать' }] },
	{
		name: '8a2-bplan-encrypt',
		fake: { ...toPult(pult), PlanBackup: () => ({ ok: true, total: 2.4 * 1024 ** 3, fetch: 300 * 1024 ** 2, prev: '2026-10-20T10:00:00Z' }) },
		acts: [...go, { click: 'Сделать' }, { click: 'Зашифровать паролем' }]
	},
	{ name: '8a-bplan-bad', fake: { ...toPult(pult), PlanBackup: () => ({ ok: false, message: 'В эту папку нельзя писать', total: 0, fetch: 0 }) }, acts: [...go, { click: 'Сделать' }] },
	{ name: '8b-backup', fake: toPult(pult), acts: [...go, { click: 'Сделать' }, { click: 'Сделать бэкап' }] },
	{
		name: '8g-backup-failed',
		fake: { ...toPult(pult), PlanBackup: () => ({ ok: true, total: 1, fetch: 1, prev: '2026-10-20T10:00:00Z' }), StartBackup: () => progress(steps(['Скачиваем', 'failed']), { running: false, failure: { step: 'fetch', message: 'Связь с сервером прервалась', advice: 'Скачано 300 из 2400 МБ.' } }) },
		acts: [...go, { click: 'Сделать' }, { click: 'Сделать бэкап' }]
	},
	{ name: '8v-bdone', fake: { ...toPult(pult), StartBackup: () => progress(doneSteps, { running: false, done: true }) }, acts: [...go, { click: 'Сделать' }, { click: 'Сделать бэкап' }] },
	{ name: '9a-mconnect', fake: toPult(pult), acts: [...go, { click: 'Перенести' }] },
	{ name: '9a-mconnect-fail', fake: { ...toPult(pult), MoveConnect: () => ({ status: 'error', host: 'x', message: 'Не подключились', advice: 'Проверьте адрес.' }) }, acts: [...go, { click: 'Перенести' }, {destination:'new'}, { click: 'Подключиться и проверить' }] },
	{ name: '9a-mfinger', fake: { ...toPult(pult), MoveConnect: () => ({ status: 'unknown_host', host: 'x', fingerprint: 'SHA256:Zx9' }) }, acts: [...go, { click: 'Перенести' }, {destination:'new'}, { click: 'Подключиться и проверить' }] },
	{ name: '9b-mplan-wait', fake: { ...toPult(pult), MovePlan: never }, acts: [...go, { click: 'Перенести' }, {destination:'new'}, { click: 'Подключиться и проверить' }] },
	{ name: '9b-mplan-blocked', fake: { ...toPult(pult), MovePlan: () => ({ ...movePlan, ok: false, message: 'На новом сервере уже есть веб-сервер', advice: 'Уберите nginx.' }) }, acts: [...go, { click: 'Перенести' }, {destination:'new'}, { click: 'Подключиться и проверить' }] },
	{ name: '9b-mplan', fake: toPult(pult), acts: [...go, { click: 'Перенести' }, {destination:'new'}, { click: 'Подключиться и проверить' }] },
	{ name: '9b2-mplan-data', fake: { ...toPult(pult), MovePlan: () => ({ ...movePlan, data_only: true, old_proxy: 'nginx' }) }, acts: [...go, { click: 'Перенести' }, {destination:'new'}, { click: 'Подключиться и проверить' }] },
	{ name: '9v-move', fake: { ...toPult(pult), StartMove: () => progress(steps(['Wynd на новом', 'done'], ['Данные скопированы заранее', 'done'], ['Сайт на старом остановлен', 'done'], ['Папка Wynd перенесена', 'running'], ['Ждём новый адрес', 'pending'])) }, acts: [...go, { click: 'Перенести' }, {destination:'new'}, { click: 'Подключиться и проверить' }, { click: 'Переехать' }] },
	{
		name: '9v-move-dns',
		fake: { ...toPult(pult), StartMove: () => ({ ...progress(steps(['Перенос', 'done'])), steps: [{ id: 'dns', title: 'Ждём новый адрес', status: 'running', note: 'family.example.ru пока указывает на 45.144.64.241' }] }) },
		acts: [...go, { click: 'Перенести' }, {destination:'new'}, { click: 'Подключиться и проверить' }, { click: 'Переехать' }]
	},
	{
		name: '9v3-move-dns-unknown',
		fake: { ...toPult(pult), StartMove: () => ({ ...progress(steps(['Перенос', 'done'])), steps: [{ id: 'dns', title: 'Ждём новый адрес', status: 'running', note: 'пока не удалось узнать, куда указывает family.example.ru' }] }) },
		acts: [...go, { click: 'Перенести' }, {destination:'new'}, { click: 'Подключиться и проверить' }, { click: 'Переехать' }]
	},
	{ name: '9v-move-failed', fake: { ...toPult(pult), StartMove: () => progress(steps(['Перенос', 'failed']), { running: false, failure: { step: 'transfer', message: 'Перенос прервался', advice: 'Связь между серверами оборвалась.' } }) }, acts: [...go, { click: 'Перенести' }, {destination:'new'}, { click: 'Подключиться и проверить' }, { click: 'Переехать' }, { click: 'подробности' }] },
	{ name: '9v2-unfinished', fake: toPult(moving), acts: go },
	{ name: '9v2-continue-connect', fake: toPult(moving), acts: [...go, { click: 'Продолжить переезд' }] },
	{
		name: '9v2-continue',
		fake: {
			...toPult(moving),
			MovePlan: () => ({ ...movePlan, resume: true }),
			StartMove: () => progress(steps(['Wynd на новом', 'done'], ['Данные скопированы заранее', 'done'], ['Сайт на старом остановлен', 'done'], ['Папка Wynd перенесена', 'done', 'перенесено раньше'], ['Ждём новый адрес', 'running']))
		},
		acts: [...go, { click: 'Продолжить переезд' }, {destination:'new'}, { click: 'Подключиться и проверить' }]
	},
	{
		name: '9v2-cancel-refused',
		fake: { ...toPult(moving), CancelMove: () => ({ ...service(moving, false), message: 'Отменить переезд уже нельзя', advice: 'Wynd на новом сервере запущен, там могли писать. Продолжите переезд.' }) },
		acts: [...go, { click: 'Отменить переезд' }, {destination:'new'}, { click: 'Подключиться и проверить' }]
	},
	{ name: '9v2-cancelled', fake: { ...toPult(moving), CancelMove: () => service(pult) }, acts: [...go, { click: 'Отменить переезд' }, {destination:'new'}, { click: 'Подключиться и проверить' }] },
	{ name: '9g-mdone', fake: { ...toPult(pult), StartMove: () => progress(doneSteps, { running: false, done: true }) }, acts: [...go, { click: 'Перенести' }, {destination:'new'}, { click: 'Подключиться и проверить' }, { click: 'Переехать' }] },
	{ name: '11a-archives', acts: [{ tab: 'archives' }] },
	{ name: '11b-merge-empty', acts: [{ tab: 'archives' }, { click: 'выбрать', nth: 0 }] },
	{ name: '11v-split-empty', acts: [{ tab: 'archives' }, { click: 'выбрать', nth: 1 }] },
	{ name: '11g-full-empty', acts: [{ tab: 'archives' }, { click: 'выбрать', nth: 2 }] },
	{
		name: '11b-merge',
		fake: { PickArchives: () => ['C:\\Архивы\\a.zip', 'C:\\Архивы\\b.zip'], MergeInfo: () => ({ files: [archiveFile('Семья 2024.zip'), archiveFile('фото.zip', false)], ok: true, summary: archiveSummary, suggest: 'Семья 2024–2026.zip' }) },
		acts: [{ tab: 'archives' }, { click: 'выбрать', nth: 0 }, { click: '+ добавить архив' }]
	},
	{
		name: '11v-split',
		fake: { PickArchive: () => 'C:\\Архивы\\Семья.zip', SplitInfo: () => ({ file: archiveFile('Семья.zip'), years: [{ year: 2025, summary: archiveSummary }, { year: 2026, summary: archiveSummary }] }) },
		acts: [{ tab: 'archives' }, { click: 'выбрать', nth: 1 }, { click: 'выбрать архив' }]
	},
	{
		name: '11v-split-range',
		fake: { PickArchive: () => 'C:\\Архивы\\Семья.zip', SplitInfo: () => ({ file: archiveFile('Семья.zip'), years: [] }) },
		acts: [{ tab: 'archives' }, { click: 'выбрать', nth: 1 }, { click: 'выбрать архив' }, { click: 'За срок' }]
	},
	{
		name: '11g-full',
		fake: { PickArchive: () => 'C:\\Архивы\\Семья.wynd', FullInfo: () => ({ ok: true, name: 'Семья.wynd', bytes: 3 * 1024 ** 3, encrypted: true }) },
		acts: [{ tab: 'archives' }, { click: 'выбрать', nth: 2 }, { click: 'выбрать файл .wynd' }]
	},
	{
		name: '11-done',
		fake: { PickArchive: () => 'C:\\Архивы\\Семья.wynd', FullInfo: () => ({ ok: true, name: 'Семья.wynd', bytes: 1, encrypted: false }), Readable: () => ({ ok: true, files: ['C:\\Архивы\\Семья — весь круг.zip'] }) },
		acts: [{ tab: 'archives' }, { click: 'выбрать', nth: 2 }, { click: 'выбрать файл .wynd' }, { click: 'Сделать ленту' }]
	},
	{ name: '11-error', fake: { PickArchive: () => 'C:\\a.wynd', FullInfo: () => ({ ok: true, name: 'a.wynd', bytes: 1 }), Readable: () => ({ ok: false, message: 'Файл повреждён' }) }, acts: [{ tab: 'archives' }, { click: 'выбрать', nth: 2 }, { click: 'выбрать файл .wynd' }, { click: 'Сделать ленту' }] },
	// C70 (кадры C70.1–C70.8): веб-сервер на другой машине.
	{ name: 'c70-mode', fake: c70Fakes(), acts: c70Mode },
	{ name: 'c70-address', fake: c70Fakes(), acts: c70Address },
	{ name: 'c70-plan', fake: c70Fakes(), acts: c70Plan },
	{
		name: 'c70-route',
		fake: c70Fakes({ StartInstall: () => progress(doneSteps, { running: false, done: true }) }),
		acts: c70Route
	},
	{
		name: 'c70-check',
		fake: c70Fakes({
			StartInstall: () => progress(doneSteps, { running: false, done: true }),
			CheckExternalSite: never
		}),
		acts: [...c70Route, { click: 'Проверить сайт' }]
	},
	{
		name: 'c70-error',
		fake: c70Fakes({
			StartInstall: () => progress(doneSteps, { running: false, done: true }),
			CheckExternalSite: () => ({
				ok: false,
				message: 'Сайт пока не отвечает',
				advice: 'Проверьте, что на веб-сервере действуют предложенные Мастерской настройки сайта.',
				title: 'Проблема в веб-сервере перед Wynd'
			})
		}),
		acts: [...c70Route, { click: 'Проверить сайт' }]
	},
	{
		name: 'c70-ready',
		fake: c70Fakes({
			StartInstall: () => progress(doneSteps, { running: false, done: true }),
			CheckExternalSite: () => ({ ok: true, message: 'Соединение защищено. Ответил установленный Wynd.' })
		}),
		acts: [...c70Route, { click: 'Проверить сайт' }]
	},
	{
		// C70.8: удаление при внешнем прокси — профиль помнит режим и адрес
		// машины с веб-сервером.
		name: 'c70-remove',
		fake: {
			...c70Fakes(),
			Profiles: () => [
				{
					...piProfile,
					mode: 'external-proxy',
					bind: '192.168.1.20',
					proxy_addr: '192.168.1.10',
					site_url: 'https://wynd.example.org',
					site_kind: 'Apache',
					site_checked: false
				}
			],
			Inspect: () => ({
				...piReport,
				report: { ...piReport.report, findings: [{ id: 'wynd', level: 'ok' as const, text: 'Wynd 0.62.0' }] }
			}),
			ServerPage: () => page({ domain: 'wynd.example.org' })
		},
		acts: [...go, { click: 'Позже' }, { click: 'Убрать Wynd с сервера' }]
	}
];

