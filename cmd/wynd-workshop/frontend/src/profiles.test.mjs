import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

const require = createRequire(new URL('../../../../web/package.json', import.meta.url));
const { JSDOM } = require('jsdom');
// esbuild — своя зависимость Мастерской: раньше он приходил из дерева web,
// пока там был Vite 6; после перехода web на Vite 8 его там нет.
const { build, transform } = createRequire(new URL('../package.json', import.meta.url))('esbuild');
const { compile, compileModule } = createRequire(new URL('../package.json', import.meta.url))(
	'svelte/compiler'
);
const root = fileURLToPath(new URL('../../../../', import.meta.url));
const frontend = path.join(root, 'cmd/wynd-workshop/frontend');
const applicationCSS = await readFile(path.join(frontend, 'src/app.css'), 'utf8');
const result = await build({
	stdin: {
		contents:
			"import {mount} from 'svelte';import Window from './src/Window.svelte';import {SCENES} from './src/gallery/scenes';import {makeBackend} from './src/gallery/fake';window.workshopScenes=SCENES;window.makeWorkshopBackend=makeBackend;window.mountWorkshop=()=>mount(Window,{target:document.getElementById('app')});",
		resolveDir: frontend
	},
	bundle: true,
	format: 'iife',
	write: false,
	conditions: ['browser'],
	alias: {
		$ui: path.join(root, 'web/src/lib/components'),
		$lib: path.join(root, 'web/src/lib')
	},
	plugins: [
		{
			name: 'svelte-dom',
			setup(b) {
				b.onResolve({ filter: /\.svg\?raw$/ }, (args) => ({
					path: path.resolve(args.resolveDir, args.path.slice(0, -4)),
					namespace: 'raw-svg'
				}));
				b.onLoad({ filter: /\.svg$/, namespace: 'raw-svg' }, async ({ path: filename }) => ({
					contents: await readFile(filename, 'utf8'),
					loader: 'text'
				}));
				b.onResolve({ filter: /^svelte(?:\/|$)/ }, (args) =>
					args.pluginData?.dedup
						? undefined
						: b.resolve(args.path, {
								resolveDir: frontend,
								kind: args.kind,
								pluginData: { dedup: true }
							})
				);
				b.onLoad({ filter: /\.svelte$/ }, async ({ path: filename }) => ({
					contents: compile(await readFile(filename, 'utf8'), {
						filename,
						generate: 'client',
						css: 'injected'
					}).js.code,
					resolveDir: path.dirname(filename)
				}));
				b.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path: filename }) => {
					// Сначала снимаем TS-типы (compileModule их не парсит),
					// затем компилируем руны ($state/$derived/$effect).
					const js = await transform(await readFile(filename, 'utf8'), {
						loader: 'ts',
						format: 'esm'
					});
					return {
						contents: compileModule(js.code, { filename, generate: 'client' }).js.code,
						resolveDir: path.dirname(filename)
					};
				});
			}
		}
	]
});
const code = result.outputFiles[0].text;
const profile = (id, extra = {}) => ({
	id,
	name: `Сервер ${id}`,
	host: `${id}.example.org`,
	user: 'root',
	use_keys: true,
	remember: false,
	auto_connect: false,
	...extra
});
const report = {
	ok: true,
	report: {
		findings: [{ id: 'wynd', level: 'ok', text: 'Wynd' }],
		addresses: [],
		raw: ''
	}
};
const page = {
	ok: true,
	state: {
		installed: true,
		container: true,
		running: true,
		domain: 'site.example.org',
		version: '1.0.0',
		free_bytes: 1024 ** 3
	},
	host: 'a.example.org',
	copy_bytes: 1024,
	latest: '1.0.1',
	live_copy: true,
	can_build: true,
	built: false
};

async function open(t, rows, overrides = {}) {
	const calls = [];
	let stored = structuredClone(rows);
	const base = {
		Profiles: () => structuredClone(stored),
		Version: () => '0.3.1',
		CheckSelfUpdate: () => ({ available: false }),
		HasSavedPassword: () => false,
		SetAutoConnect: (id, on) => {
			stored.find((p) => p.id === id).auto_connect = on;
		},
		SaveProfile: (p) => {
			const saved = { ...p, id: p.id || 'added' };
			stored = stored.filter((p) => p.id !== saved.id).concat(saved);
			return saved;
		},
		RemoveProfile: (id) => {
			stored = stored.filter((p) => p.id !== id);
		},
		Connect: (id) => ({ status: 'connected', host: `${id}.example.org` }),
		Inspect: () => report,
		ServerPage: () => page,
		CopyText: () => true,
		Disconnect: () => {},
		FinishMove: () => 'b',
		MoveSelect: () => ({ status: 'connected' }),
		MovePlan: () => ({
			ok: true,
			domain: 'site.example.org',
			version: '1.0.0',
			old_ip: '192.0.2.1',
			new_ip: '192.0.2.2',
			size: 1024,
			data_only: false
		})
	};
	const raw = new Proxy(
		{ ...base, ...overrides },
		{
			get(target, key) {
				if (!(key in target)) return async () => undefined;
				return async (...args) => {
					calls.push([key, ...args]);
					return target[key](...args);
				};
			}
		}
	);
	const dom = new JSDOM('<div id="app"></div>', {
		url: 'https://workshop.test',
		runScripts: 'dangerously',
		pretendToBeVisual: true
	});
	const stylesheet = dom.window.document.createElement('style');
	stylesheet.textContent = applicationCSS;
	dom.window.document.head.appendChild(stylesheet);
	dom.window.go = { main: { App: raw } };
	dom.window.structuredClone = structuredClone;
	// Runtime v3 при загрузке проверяет необязательный /wails/custom.js через
	// fetch; в JSDOM его нет — отвечаем «файла нет», как в обычном браузере.
	dom.window.fetch = async () => ({ ok: false, headers: new Map() });
	dom.window.eval(code);
	dom.window.mountWorkshop();
	t.after(() => dom.window.close());
	const settle = async () => {
		for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
	};
	const visible = (e) => !e.closest('.ins-hidden,[hidden],[inert]');
	const elements = (sel) => [...dom.window.document.querySelectorAll(sel)].filter(visible);
	const click = async (text, nth = 0) => {
		const button = elements('button,label').filter(
			(e) => e.textContent.replace(/\s+/g, ' ').trim() === text
		)[nth];
		assert.ok(button, `no visible «${text}»: ${elements('h2').map((e) => e.textContent)}`);
		button.click();
		await settle();
	};
	const set = async (el, value) => {
		el.value = value;
		el.dispatchEvent(
			new dom.window.Event(el.tagName === 'SELECT' ? 'change' : 'input', {
				bubbles: true
			})
		);
		await settle();
	};
	const select = async (id) => {
		dom.window.document.querySelector(`.ins-server-entry[data-profile="${id}"]`).click();
		await settle();
	};
	const choose = async (label) => {
		const trigger = elements('.ins-select > button')[0];
		assert.ok(trigger, 'no visible Workshop select');
		assert.equal(trigger.getAttribute('aria-haspopup'), 'listbox');
		assert.equal(trigger.getAttribute('aria-expanded'), 'false');
		trigger.click();
		await settle();
		assert.equal(trigger.getAttribute('aria-expanded'), 'true');
		const option = elements('.ins-select-menu [role="option"]').find(
			(e) => e.textContent.trim() === label
		);
		assert.ok(option, `no option «${label}»`);
		option.click();
		await settle();
		assert.equal(trigger.getAttribute('aria-expanded'), 'false');
	};
	await settle();
	return {
		dom,
		calls,
		click,
		set,
		select,
		choose,
		elements,
		settle,
		stored: () => stored
	};
}

test('first launch and form preserve the password area while excluding it from focus', async (t) => {
	const ui = await open(t, []);
	assert.equal(ui.elements('h2')[0].textContent, 'Ваши серверы');
	await ui.click('Добавить сервер');
	const form = ui.dom.window.document.querySelector('.ins-profile-form');
	assert.ok(form, 'add form is missing');
	assert.ok(form.querySelector('.ins-form-fields'), 'form fields must scroll separately');
	assert.equal(form.querySelector('.ins-form-fields .ins-foot'), null);
	assert.ok(form.querySelector(':scope > .ins-foot'), 'actions must stay outside the scrolling fields');
	assert.equal(ui.elements('select').length, 0, 'native select must not be used in the Workshop form');
	const fields = ui.dom.window.document.querySelector('.ins-password-fields');
	assert.equal(fields.inert, true);
	assert.equal(fields.getAttribute('aria-hidden'), 'true');
	await ui.choose('Пароль');
	assert.equal(fields.getAttribute('aria-hidden'), 'false');
	const auto = ui
		.elements('label')
		.find((e) => e.textContent.includes('Подключаться при запуске'))
		.querySelector('input');
	assert.equal(auto.disabled, true);
	await ui.click('Запомнить пароль на этом компьютере');
	assert.equal(auto.disabled, false);
});

test('unknown fingerprint of one auto-connection does not block another or disabling its flag', async (t) => {
	const ui = await open(
		t,
		[profile('a', { auto_connect: true }), profile('b', { auto_connect: true })],
		{
			Connect: (id) =>
				id === 'a'
					? {
							status: 'unknown_host',
							fingerprint: 'SHA256:untrusted',
							host: 'a.example.org'
						}
					: { status: 'connected', host: 'b.example.org' }
		}
	);
	assert.equal(ui.calls.filter((c) => c[0] === 'Connect').length, 2);
	assert.equal(
		ui.calls.some((c) => c[0] === 'ConfirmHost'),
		false
	);
	await ui.click('Подключаться при запуске');
	assert.deepEqual(
		ui.calls.find((c) => c[0] === 'SetAutoConnect'),
		['SetAutoConnect', 'a', false]
	);
	assert.equal(ui.stored()[1].auto_connect, true);
	assert.ok(ui.elements('h2').some((e) => e.textContent.includes('Это ваш сервер')));
	await ui.select('b');
	assert.equal(ui.elements('h2')[0].textContent, 'Wynd работает');
});

test('update completion displays the actual backup directory', async (t) => {
	const ui = await open(t, [profile('a', { auto_connect: true })], {
		ServerPage: () => ({ ...page, state: { ...page.state, root: '/opt/recheck 2512' } }),
		StartUpdate: () => ({ running: false, done: true, steps: [], log: [] })
	});
	await ui.click('Обновить');
	await ui.click('Обновить');
	assert.equal(ui.elements('h2')[0].textContent, 'Wynd обновлён');
	assert.match(ui.dom.window.document.body.textContent, /\/opt\/recheck 2512\/backups\/1\.0\.0/);
});

test('background update remains attached to its profile across server and archive navigation', async (t) => {
	const progress = {
		running: true,
		done: false,
		steps: [
			{
				id: 'image',
				title: 'Получаем образ',
				status: 'running',
				latest: '#8 [build 3/5] RUN go build ./cmd/wynd',
				latest_note: 'Последнее сообщение — сейчас'
			}
		],
		log: []
	};
	const ui = await open(
		t,
		[profile('a', { auto_connect: true }), profile('b', { auto_connect: true })],
		{ StartUpdate: () => progress, InstallProgress: () => progress }
	);
	await ui.click('Обновить');
	await ui.click('Обновить');
	assert.equal(ui.calls.find((c) => c[0] === 'StartUpdate')[1], 'a');
	await ui.select('b');
	assert.equal(ui.elements('h2')[0].textContent, 'Wynd работает');
	await ui.click('Архивы');
	await ui.click('Серверы');
	await ui.select('a');
	assert.equal(ui.elements('h2')[0].textContent, 'Обновляем');
	assert.equal(ui.calls.filter((c) => c[0] === 'StartUpdate').length, 1);
	const forget = ui.elements('button').find((e) => e.textContent.trim() === 'Убрать из списка');
	assert.equal(forget, undefined, 'busy operation keeps only the approved operation footer');
	assert.equal(ui.elements('.ins-connection-badge')[0].textContent, 'Подключён');
	assert.ok(ui.elements('.ins-server-entry')[0].textContent.includes('Обновление'));
	// C71: полосы с выдуманным процентом нет — только этапы и последняя строка.
	assert.equal(ui.elements('.meter').length, 0);
	// Последний шаг не рисует вторую черту над полосой действий (7б, 7г).
	const steps = ui.dom.window.document.querySelector('.ins-stage-steps');
	const stepRows = [...steps.children].filter((e) => e.classList.contains('ins-row'));
	const lastRow = stepRows[stepRows.length - 1];
	const style = (e) => ui.dom.window.getComputedStyle(e);
	assert.equal(style(lastRow).borderBottomWidth, '0px');
	// Строка сборки и её давность — тот же кегль и интерлиньяж, без лишнего
	// отступа: зазор между строками шага одинаковый.
	const latest = steps.querySelector('.ins-step-latest');
	const note = steps.querySelector('.ins-step-note');
	assert.equal(style(latest).fontSize, style(stepRows[0]).fontSize);
	assert.equal(style(latest).lineHeight, style(stepRows[0]).lineHeight);
	assert.equal(style(note).lineHeight, style(stepRows[0]).lineHeight);
	assert.equal(style(note).marginTop, '0px');
	await ui.click('Подключаться при запуске');
	assert.equal(ui.stored()[0].auto_connect, false);
});

test('new profile connects using its own stable ID and ephemeral password', async (t) => {
	const ui = await open(t, [], {
		Connect: () => ({
			status: 'password_required',
			message: 'Для входа нужен пароль'
		})
	});
	await ui.click('Добавить сервер');
	await ui.set(ui.elements('input')[0], 'Семейный');
	await ui.set(ui.elements('input')[1], 'new.example.org');
	await ui.choose('Пароль');
	await ui.set(ui.elements('input[type=password]')[0], 'ephemeral-secret');
	await ui.click('Подключиться');
	const save = ui.calls.find((c) => c[0] === 'SaveProfile');
	assert.equal(JSON.stringify(save).includes('ephemeral-secret'), false);
	assert.deepEqual(
		ui.calls.find((c) => c[0] === 'Connect'),
		['Connect', 'added', 'ephemeral-secret', false]
	);
	assert.equal(ui.elements('h2')[0].textContent, 'Для входа нужен пароль');
	assert.equal(
		ui.calls.some((c) => c[0] === 'StartInstall'),
		false
	);
});

test('saved move destinations identify both SSH roles and adding returns to the source', async (t) => {
	const ui = await open(t, [profile('a', { auto_connect: true }), profile('b')]);
	await ui.click('Перенести');
	assert.equal(ui.elements('h2')[0].textContent, 'На какой сервер переезжаем');
	assert.equal(ui.elements('label').filter((e) => e.textContent.includes('Сервер a')).length, 0);
	await ui.click('Добавить сервер');
	await ui.set(ui.elements('input')[0], 'Третий сервер');
	await ui.set(ui.elements('input')[1], 'third.example.org');
	await ui.click('Подключиться');
	assert.equal(ui.elements('h2')[0].textContent, 'На какой сервер переезжаем');
	const dest = ui.elements('label').find((e) => e.textContent.includes('Сервер b'));
	dest.click();
	await ui.settle();
	assert.ok(ui.elements('.ins-move-pair')[0].textContent.includes('a.example.org'));
	assert.ok(ui.elements('.ins-move-pair')[0].textContent.includes('b.example.org'));
	await ui.click('Подключиться и проверить');
	assert.deepEqual(
		ui.calls.find((c) => c[0] === 'MoveSelect'),
		['MoveSelect', 'a', 'b', '']
	);
	assert.ok(ui.elements('h2')[0].textContent.includes('Что сделаем'));
});

test('removing a local profile calls no remote removal command', async (t) => {
	const ui = await open(t, [profile('a'), profile('b')]);
	await ui.click('Убрать из списка');
	await ui.click('Убрать из списка');
	assert.deepEqual(
		ui.calls.find((c) => c[0] === 'RemoveProfile'),
		['RemoveProfile', 'a']
	);
	assert.equal(ui.stored().length, 1);
	assert.equal(
		ui.calls.some((c) => ['Connect', 'Rollback', 'Service'].includes(c[0])),
		false
	);
});

test('optional Push installation passes its checked choice to the selected profile', async (t) => {
	const draft = { ok: true, install: [], change: [], keep: [] };
	const ui = await open(t, [profile('a')], {
		Inspect: () => ({ ...report, report: { ...report.report, findings: [] } }),
		CheckDomain: (_id, domain) => ({ domain, level: 'ok', text: 'верный адрес' }),
		MakePlan: () => draft,
		MakePlanWithPush: () => draft
	});
	await ui.click('Подключиться');
	await ui.click('Установить Wynd');
	await ui.set(ui.elements('input[placeholder="family.example.ru"]')[0], 'wynd.example.org');
	await ui.click('Проверить');
	const pushInput = () => ui.elements('input[aria-label="Домен сервера уведомлений"]')[0];
	assert.equal(pushInput(), undefined);
	await ui.click('Сервер уведомлений Wynd Push');
	await ui.click('Дальше — план');
	// Выбор режима (C70.1) открывается всегда, но без адреса сервера
	// уведомлений план не составляется: «на этой машине» возвращает на осмотр.
	await ui.click('Выбрать этот способ');
	assert.ok(!ui.calls.some(([name]) => name.startsWith('MakePlan')));
	await ui.set(pushInput(), 'example.net');
	await ui.click('Сервер уведомлений Wynd Push');
	await ui.click('Дальше — план');
	// C70.1: сначала выбор, где будет веб-сервер; «на этой машине» — прежний путь.
	await ui.click('Выбрать этот способ');
	assert.deepEqual(ui.calls.find(([name]) => name === 'MakePlan'), ['MakePlan', 'a', 'wynd.example.org']);
	await ui.click('Назад');
	await ui.click('Сервер уведомлений Wynd Push');
	await ui.click('Дальше — план');
	await ui.click('Выбрать этот способ');
	assert.deepEqual(ui.calls.find(([name]) => name === 'MakePlanWithPush'),
		['MakePlanWithPush', 'a', 'wynd.example.org', 'example.net']);
});

test('the installation picker loads branches on demand and creates a folder on the selected server', async (t) => {
	const entry = (name, can_select = true, has_folders = false) => ({ name, can_select, has_folders });
	const lists = {
		'/': { path: '/', can_select: false, folders: [entry('opt', false, true), entry('srv', false, true)] },
		'/opt': { path: '/opt', parent: '/', can_select: false, folders: [entry('apps')] },
		'/srv': { path: '/srv', parent: '/', can_select: false, folders: [entry('existing')] }
	};
	const ui = await open(t, [profile('a'), profile('b')], {
		Inspect: () => ({ ...report, report: { ...report.report, findings: [] } }),
		BrowseInstallDirectories: (_id, path) => ({ ok: true, ...lists[path === '/opt/wynd' ? '/opt' : path] }),
		CreateInstallDirectory: (_id, parent, name) => name === 'existing'
			? { ok: false, message: 'Папка или файл с таким именем уже есть' }
			: { ok: true, path: parent + '/' + name }
	});
	await ui.select('b');
	await ui.click('Подключиться');
	await ui.click('Установить Wynd');
	const install = () => ui.elements('input[aria-label="Каталог на сервере"]')[0];
	const selected = () => ui.elements('input[aria-label="Выбранный каталог"]')[0];
	const folderName = () => ui.elements('input[aria-label="Имя новой папки"]')[0];
	const browseCalls = () => ui.calls.filter(([name]) => name === 'BrowseInstallDirectories');
	await ui.set(install(), '/opt/wynd');
	await ui.click('Выбрать…');
	assert.equal(selected().value, '/opt');
	assert.deepEqual(browseCalls(), [['BrowseInstallDirectories', 'b', '/opt/wynd'], ['BrowseInstallDirectories', 'b', '/']]);
	await ui.click('apps');
	assert.equal(selected().value, '/opt/apps');
	assert.equal(browseCalls().length, 2);
	assert.equal(ui.elements('button[aria-label="Раскрыть /opt/apps"]').length, 0);
	ui.elements('button[aria-label="Раскрыть /srv"]')[0].click();
	await ui.settle();
	assert.equal(selected().value, '/opt/apps');
	assert.deepEqual(browseCalls().at(-1), ['BrowseInstallDirectories', 'b', '/srv']);
	await ui.click('srv');
	await ui.click('Новая папка');
	assert.equal(ui.dom.window.document.activeElement, folderName());
	await ui.set(folderName(), 'existing');
	await ui.click('Создать');
	assert.ok(ui.elements('[role="alert"]').some(el => el.textContent.includes('с таким именем уже есть')));
	await ui.set(folderName(), 'новая');
	await ui.click('Создать');
	assert.equal(selected().value, '/srv/новая');
	await ui.click('Выбрать папку');
	assert.equal(install().value, '/srv/новая');
	assert.deepEqual(ui.calls.filter(([name]) => name === 'CreateInstallDirectory'), [
		['CreateInstallDirectory', 'b', '/srv', 'existing'], ['CreateInstallDirectory', 'b', '/srv', 'новая']
	]);
	assert.ok(!ui.calls.some(([name]) => name === 'SetInstallRoot'));
});

test('adding Push checks the domain and retries the confirmed plan on the same server', async (t) => {
	let attempts = 0;
	const ui = await open(t, [profile('a'), profile('b')], {
		PlanPushAdd: (_id, domain) => domain === 'elsewhere.net'
			? { ok: false, message: 'Домен указывает на другой сервер' }
			: { ok: true, domain: domain.toLowerCase() },
		ApplyPushAdd: (_id, domain) => {
			const adding = ++attempts === 1;
			return {
				ok: !adding, message: adding ? 'Связь прервалась' : '', log: [],
				page: { ...page, push: { domain, cache: '12h', healthy: !adding, running: !adding, adding } }
			};
		}
	});
	await ui.select('b');
	await ui.click('Подключиться');
	await ui.click('Добавить');
	const field = () => ui.elements('input[aria-label="Домен сервера уведомлений"]')[0];
	assert.match(ui.elements('.hint').map(el => el.textContent).join(' '), /«Сервер b»/);
	await ui.set(field(), 'elsewhere.net');
	await ui.click('Дальше — план');
	assert.ok(ui.elements('[role="alert"]').some(el => el.textContent.includes('Домен указывает на другой сервер')));
	await ui.set(field(), 'EXAMPLE.NET');
	await ui.click('Дальше — план');
	assert.equal(ui.elements('h2')[0].textContent, 'Что сделаем');
	assert.ok(!ui.calls.some(([name]) => name === 'ApplyPushAdd'));
	await ui.click('Назад');
	assert.equal(field().value, 'EXAMPLE.NET');
	await ui.click('Дальше — план');
	await ui.click('Добавить сервер уведомлений');
	assert.ok(ui.elements('[role="alert"]').some(el => el.textContent.includes('Связь прервалась')));
	await ui.click('Добавить сервер уведомлений');
	assert.ok(ui.elements('.ins-pult-actions').some(el => el.textContent.includes('Сервер уведомлений работает')));
	assert.deepEqual(ui.calls.filter(([name]) => name === 'ApplyPushAdd'), [
		['ApplyPushAdd', 'b', 'example.net'], ['ApplyPushAdd', 'b', 'example.net']
	]);
});

test('Push controls are scoped to the profile and retry changes after a partial failure', async (t) => {
	let push = { domain: 'push.example.org', cache: '12h', version: '2.38.3', running: true, healthy: true };
	const current = () => ({ ...page, push });
	let saveFailed = false;
	let removeFailed = false;
	const ui = await open(t, [profile('a'), profile('b')], {
		ServerPage: (id) => id === 'b' ? current() : page,
		PushControl: (_id, action, cache) => {
			if (action === 'stop') push = { ...push, running: false, healthy: false };
			if (action === 'start') push = { ...push, running: true, healthy: true };
			if (action === 'cache') {
				if (!saveFailed) {
					saveFailed = true;
					push = { ...push, pending_cache: cache };
					return { ok: false, message: 'Сбой сохранения', page: current() };
				}
				push = { ...push, cache, pending_cache: undefined };
			}
			if (action === 'remove') {
				if (!removeFailed) {
					removeFailed = true;
					push = { ...push, removing: true };
					return { ok: false, message: 'Сбой удаления', page: current() };
				}
				push = undefined;
			}
			return { ok: true, page: current() };
		}
	});
	await ui.select('b');
	await ui.click('Подключиться');
	assert.match(ui.elements('.ins-pult-actions')[0].textContent, /Сервер уведомлений работает.*ntfy 2.38.3/s);
	await ui.click('Настроить');
	await ui.click('Перезапустить');
	await ui.click('Остановить');
	assert.match(ui.elements('.ins-sub').at(-1).textContent, /остановлен/);
	await ui.click('Запустить');
	await ui.choose('6 ч');
	await ui.click('Сохранить');
	assert.ok(ui.elements('[role="alert"]').some((e) => e.textContent.includes('Сбой сохранения')));
	assert.ok(ui.elements('.ins-select > button')[0].disabled);
	await ui.click('Сохранить');
	await ui.click('Настроить');
	assert.equal(ui.elements('.ins-select-label')[0].textContent.trim(), '6 ч');
	await ui.click('Удалить сервер уведомлений');
	await ui.click('Отмена');
	assert.ok(!ui.calls.some(([name, , action]) => name === 'PushControl' && action === 'remove'));
	await ui.click('Удалить сервер уведомлений');
	await ui.click('Удалить');
	await ui.click('Отмена');
	await ui.click('Настроить');
	await ui.click('Удалить');
	assert.match(ui.elements('.ins-pult-actions')[0].textContent, /Сервер уведомлений не подключён/);
	assert.equal(ui.elements('.ins-pult-actions button').some(el => el.textContent.trim() === 'Настроить'), false);
	assert.deepEqual(ui.calls.filter(([name]) => name === 'PushControl'), [
		['PushControl', 'b', 'restart', ''],
		['PushControl', 'b', 'stop', ''],
		['PushControl', 'b', 'start', ''],
		['PushControl', 'b', 'cache', '6h'],
		['PushControl', 'b', 'cache', '6h'],
		['PushControl', 'b', 'remove', ''],
		['PushControl', 'b', 'remove', '']
	]);
});

test('C70: the external-proxy plan takes the Wynd machine address from the connection', async (t) => {
	const app = await open(
		t,
		[profile('pi', { name: 'Raspberry Pi', host: '192.168.1.20' })],
		{
			Inspect: () => ({
				ok: true,
				report: {
					findings: [{ id: 'os', level: 'ok', text: 'Debian 13' }],
					addresses: ['192.168.1.20'],
					raw: ''
				}
			}),
			CheckDomain: (d) => ({ domain: d, level: 'ok', text: 'указывает на этот сервер' }),
			MakeExternalPlan: (bind, proxy, kind, domain) => ({
				ok: true,
				domain,
				version: '0.62.0',
				install: [
					`Wynd и каталог данных /opt/wynd на ${bind}.`,
					`К Wynd из локальной сети сможет обращаться только ваш веб-сервер (${proxy}).`,
					'Готовую настройку для вашего веб-сервера дадим после установки — применить её нужно будет самостоятельно.'
				],
				change: [],
				keep: [],
				duration: 'около минуты',
				build: false,
				canBuild: false,
				unpublished: false,
				note: 'Проверка пройдена: порт свободен.'
			})
		}
	);
	const doc = app.dom.window.document;
	await app.click('Подключиться');
	await app.click('Установить Wynd');
	await app.set(doc.querySelector('input[placeholder="family.example.ru"]'), 'wynd.example.org');
	await app.click('Проверить');
	await app.click('Дальше — план');
	// Вторая карточка — «На другой машине» (режим C70).
	await app.click('Выбрать этот способ', 1);
	await app.set(doc.querySelector('input[placeholder="family.example.ru"]'), 'wynd.example.org');
	await app.set(doc.querySelector('input[placeholder="192.168.1.10"]'), '192.168.1.10');
	await app.click('Проверить и показать план');
	const call = app.calls.find(([k]) => k === 'MakeExternalPlan');
	assert.ok(call, 'план режима не составлялся');
	assert.deepEqual(
		call.slice(2),
		['192.168.1.20', '192.168.1.10', 'Apache', 'wynd.example.org'],
		'адрес машины с Wynd должен прийти из подключения'
	);
	assert.equal(app.elements('h2')[0].textContent.trim(), 'Установим только Wynd');
	const plan = app.elements('.ins-sec, strong').map((e) => e.textContent.trim());
	assert.ok(plan.includes('Откроем Wynd только для вашего веб-сервера'), plan.join(' / '));
	assert.ok(plan.includes('Веб-сервер сайта — на другой машине'), plan.join(' / '));
});

test('C70: the mode choice opens without a site domain — in this mode the domain points to the web-server machine', async (t) => {
	const app = await open(t, [profile('pi', { name: 'Raspberry Pi', host: '192.168.1.20' })], {
		Inspect: () => ({
			ok: true,
			report: { findings: [{ id: 'os', level: 'ok', text: 'Debian 13' }], addresses: ['192.168.1.20'], raw: '' }
		})
	});
	await app.click('Подключиться');
	await app.click('Установить Wynd');
	// Домен сайта не введён: проверка адреса его бы отклонила, а в режиме
	// C70 домен указывает на машину с веб-сервером.
	await app.click('Дальше — план');
	assert.equal(app.elements('h2')[0].textContent.trim(), 'Как сайт будет открываться');
});

test('all gallery scenarios use the current compiled window without remote servers', async (t) => {
	const source = await open(t, []);
	const scenes = source.dom.window.workshopScenes;
	const fake = source.dom.window.makeWorkshopBackend;
	const errors = [];
	for (const scene of scenes) {
		const ui = await open(t, [], fake(scene.fake ?? {}));
		try {
			for (const act of scene.acts ?? []) {
				if ('destination' in act) {
					const input = ui.elements('input[type=radio]').find((e) => e.value === act.destination);
					assert.ok(input, 'missing destination');
					input.click();
					await ui.settle();
				} else if ('tab' in act) await ui.click('Архивы');
				else if ('click' in act) {
					if (act.nth) {
						const matches = ui
							.elements('button,label')
							.filter((e) => e.textContent.replace(/\s+/g, ' ').trim() === act.click);
						assert.ok(matches[act.nth], `missing ${act.click} #${act.nth}`);
						matches[act.nth].click();
						await ui.settle();
					} else await ui.click(act.click);
				} else {
					const input = ui.elements('input').find((e) => e.placeholder === act.fill);
					assert.ok(input, `missing ${act.fill}`);
					await ui.set(input, act.value);
				}
			}
			if (scene.name === '7a-server' || scene.name === '7a-push') {
				const rows = [
					...ui.dom.window.document.querySelectorAll('.ins-pult-actions .ins-row')
				];
				assert.ok(rows.length >= 2, 'pult actions are missing');
				const last = rows.at(-1);
				const adding = scene.name === '7a-server';
				if (adding) assert.match(last.textContent, /Сервер уведомлений не подключён/);
				assert.equal(
					ui.dom.window.getComputedStyle(last).borderBottomWidth,
					adding ? '1px' : '0px',
					'only the approved Push add row has a trailing separator'
				);
			}
			// Один разделитель на экран: последняя строка любого списка шагов не
			// рисует свою черту — её рисует только .ins-foot::before. Проверяем все
			// сцены галереи, а не только обновление.
			for (const list of ui.dom.window.document.querySelectorAll('.ins-stage-steps')) {
				const rows = [...list.children].filter((e) => e.classList.contains('ins-row'));
				if (!rows.length) continue;
				assert.equal(
					ui.dom.window.getComputedStyle(rows[rows.length - 1]).borderBottomWidth,
					'0px',
					`${scene.name}: last step must not draw a second rule under the footer`
				);
			}
		} catch (e) {
			errors.push(`${scene.name}: ${e.message}`);
		} finally {
			ui.dom.window.close();
		}
	}
	assert.deepEqual(errors, []);
});

test('changed fingerprints stay local until explicit confirmation', async (t) => {
	const ui = await open(
		t,
		[profile('a', { auto_connect: true }), profile('b', { auto_connect: true })],
		{
			Connect: (id) =>
				id === 'a'
					? {
							status: 'changed_host',
							fingerprint: 'SHA256:new',
							previous_fingerprint: 'SHA256:old'
						}
					: { status: 'connected' },
			ConfirmChangedHost: () => ({ status: 'connected' })
		}
	);
	assert.equal(ui.elements('h2')[0].textContent, 'У сервера другой отпечаток');
	assert.ok(ui.elements('.ins-mono').some((e) => e.textContent.includes('SHA256:old')));
	assert.equal(
		ui.calls.some((c) => c[0] === 'ConfirmChangedHost'),
		false
	);
	await ui.click('Подключаться при запуске');
	assert.equal(ui.stored()[0].auto_connect, false);
	await ui.click('Проверил, доверять новому');
	assert.deepEqual(
		ui.calls.find((c) => c[0] === 'ConfirmChangedHost'),
		['ConfirmChangedHost', 'a']
	);
});

test('new key profile with auto-connect starts exactly one connection', async (t) => {
	const ui = await open(t, []);
	await ui.click('Добавить сервер');
	await ui.set(ui.elements('input')[0], 'Новый');
	await ui.set(ui.elements('input')[1], 'new.example.org');
	await ui.click('Подключаться при запуске');
	await ui.click('Подключиться');
	assert.equal(ui.calls.filter((c) => c[0] === 'Connect').length, 1);
	assert.equal(ui.calls.find((c) => c[0] === 'Connect')[1], 'added');
});

test('editing access uses the new values and never reconnects a different profile', async (t) => {
	const ui = await open(t, [profile('a', { use_keys: false, remember: false }), profile('b')], {
		HasSavedPassword: () => true
	});
	await ui.click('Изменить доступ');
	await ui.set(ui.elements('input')[1], 'changed.example.org');
	await ui.click('Запомнить пароль на этом компьютере');
	await ui.click('Сохранить и подключиться');
	const updated = ui.stored().find((p) => p.id === 'a');
	assert.equal(updated.host, 'changed.example.org');
	assert.equal(updated.remember, true);
	assert.equal(ui.calls.filter((c) => c[0] === 'SaveProfile').length, 1);
	assert.deepEqual(
		ui.calls.find((c) => c[0] === 'Connect'),
		['Connect', 'a', '', false]
	);
});

test('actual application CSS hides inactive sections and preserves the desktop frame', async (t) => {
	const ui = await open(t, [profile('a'), profile('b')]);
	const doc = ui.dom.window.document;
	const style = (element) => ui.dom.window.getComputedStyle(element);
	assert.equal(
		style(doc.querySelector('.ins-content')).display,
		'flex',
		'desktop content must be a flex column'
	);
	assert.equal(
		style(doc.querySelector('.ins-workspace')).display,
		'flex',
		'workspace must participate in the frame'
	);
	assert.equal(
		style(doc.querySelector('.ins-archive-view')).display,
		'none',
		'archives must really be hidden while Servers is selected'
	);
	assert.equal(
		style(doc.querySelectorAll('.ins-profile-view')[1]).display,
		'none',
		'unselected server must really be hidden'
	);
	await ui.click('Архивы');
	assert.equal(
		style(doc.querySelector('.ins-content > .ins')).display,
		'none',
		'server section must really be hidden while Archives is selected'
	);
	assert.equal(style(doc.querySelector('.ins-archive-view')).display, 'flex');
	await ui.click('Серверы');
	assert.equal(style(doc.querySelector('.ins-archive-view')).display, 'none');
});

test('approved first launch keeps its primary action in the bottom panel', async (t) => {
	const ui = await open(t, []);
	assert.ok(
		ui.elements('.ins-server-rail')[0].textContent.includes('Сохранённых серверов пока нет.')
	);
	const footer = ui.elements('.ins-pane > .ins-foot')[0];
	assert.ok(footer, 'first launch must have its approved bottom action panel');
	assert.ok(footer.textContent.includes('Добавить сервер'));
	assert.equal(ui.elements('.ins-welcome button').length, 0);
	assert.equal(ui.dom.window.getComputedStyle(footer).marginTop, 'auto');
});

test('C268: SSH transport drop switches only that profile to disconnected and reconnects cleanly', async (t) => {
	const cleanReport = { ok: true, report: { ...report.report, findings: [] } };
	let dropB = false;
	const ui = await open(t, [profile('a'), profile('b')], {
		Inspect: () => cleanReport,
		BrowseInstallDirectories: (id, path) => {
			if (id === 'b' && dropB) {
				return { ok: false, message: 'Не удалось получить список папок на сервере', disconnected: true };
			}
			return { ok: true, path: '/opt', parent: '/', folders: [], can_select: true };
		}
	});
	const railStatus = (id) => {
		const entry = ui.dom.window.document.querySelector(`.ins-server-entry[data-profile="${id}"]`);
		return entry.querySelectorAll('small').item(1).textContent;
	};
	const callsOf = (name) => ui.calls.filter(([n]) => n === name);

	for (const id of ['a', 'b']) {
		await ui.select(id);
		await ui.click('Подключиться');
	}
	assert.equal(railStatus('a'), 'Подключён');
	assert.equal(railStatus('b'), 'Подключён');

	await ui.click('Установить Wynd');
	assert.ok(ui.elements('input[aria-label="Каталог на сервере"]').length === 1);
	dropB = true;
	await ui.click('Выбрать…');

	// Второй профиль честно показывает отключение и кнопку подключения, первый жив.
	assert.equal(railStatus('b'), 'Нет подключения');
	assert.equal(railStatus('a'), 'Подключён');
	assert.ok(ui.elements('h2').some((e) => e.textContent === 'Подключитесь, чтобы проверить сервер'));
	assert.equal(ui.elements('button').filter((b) => b.textContent.trim() === 'Отключиться' && !b.closest('.ins-hidden')).length, 0);
	assert.ok(ui.elements('[role="alert"]').some((e) => e.textContent.includes('Не удалось получить список папок на сервере')));
	// Мёртвую сессию повторно не дёргали RPC Disconnect — закрыла её Go-сторона.
	assert.equal(callsOf('Disconnect').length, 0);

	// Повторное подключение идёт заново именно для b и снова даёт «Подключён».
	dropB = false;
	await ui.click('Подключиться');
	assert.deepEqual(callsOf('Connect').map((c) => c[1]), ['a', 'b', 'b']);
	assert.equal(railStatus('b'), 'Подключён');
	assert.equal(railStatus('a'), 'Подключён');
});
