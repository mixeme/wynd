import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('$app/navigation', () => ({
	goto: vi.fn(async () => {}),
	pushState: vi.fn()
}));

// Ширина окна: раскладка решает, куда ведёт «Назад» из раздела настроек.
vi.mock('$lib/session/layout.svelte', () => ({ splitLayout: vi.fn(() => false) }));

import { goto, pushState } from '$app/navigation';
import { splitLayout } from '$lib/session/layout.svelte';
import { replaceSearchUrl } from '$lib/journal/search';
import {
	androidBackClosesApp,
	armBackGuard,
	armEntryGuard,
	armStreetGuard,
	blockedHomeBack,
	closePanel,
	consumeBackMark,
	dismissOverlay,
	goUp,
	handleAndroidBack,
	handleGuardPopstate,
	interceptHistoryBack,
	navigateBack,
	previousEntry,
	recordArrival,
	recordEntry,
	resetHistoryMapForTests,
	setOverlayCloser,
	upTarget
} from './up';

// «Назад» — одно правило (C89): туда, откуда пришли; если позади записи нет
// (вход по ссылке, пуш, переход вверх с заменой) — на родителя из таблицы.
// Таблица покрыта тестом маршрутов: новый экран без правила ломает проверку,
// а не «Назад» на телефоне.

let idx = 0;
// SvelteKit 3 хранит индекс записи в `sveltekit:metadata.historyIndex`
// (до 3.0 — верхним ключом `sveltekit:history`). Тесты идут основным путём
// SvelteKit 3; совместимость со старым ключом проверяется отдельно.
const push = (path: string, record = true): void => {
	window.history.pushState({ 'sveltekit:metadata': { historyIndex: ++idx } }, '', path);
	if (record) recordEntry(new URL(path, location.origin));
};

/** Запись в старом формате SvelteKit 2: индекс верхним ключом. */
const pushLegacy = (path: string): void => {
	window.history.pushState({ 'sveltekit:history': ++idx }, '', path);
	recordEntry(new URL(path, location.origin));
};

beforeEach(() => {
	sessionStorage.clear();
	// Карта путей — состояние модуля: без сброса поиск цели «Назад» находил
	// бы записи прошлых тестов (05.12).
	resetHistoryMapForTests();
	vi.mocked(goto).mockClear();
	vi.mocked(pushState).mockClear();
	// По умолчанию телефон: тесты широкого окна включают раскладку сами.
	vi.mocked(splitLayout).mockReturnValue(false);
	idx += 20;
	// ownBack снимается настоящим popstate; history.back в тестах замокан,
	// поэтому после шага прошлого теста флаг остался бы висеть.
	interceptHistoryBack(1);
});

describe('upTarget — родитель по адресу', () => {
	it('native Back consumes only the top overlay and reports whether it handled the action', () => {
		const bottom = vi.fn(),
			top = vi.fn();
		const dropBottom = setOverlayCloser(bottom),
			dropTop = setOverlayCloser(top);
		expect(dismissOverlay()).toBe(true);
		expect(top).toHaveBeenCalledTimes(1);
		expect(bottom).not.toHaveBeenCalled();
		dropTop();
		expect(dismissOverlay()).toBe(true);
		expect(bottom).toHaveBeenCalledTimes(1);
		dropBottom();
		expect(dismissOverlay()).toBe(false);
	});
	it('альбом записи — к записи, альбом дня — к дню', () => {
		expect(upTarget(new URL('https://w/circles/c1/posts/p1/album'))).toBe('/circles/c1/posts/p1');
		expect(upTarget(new URL('https://w/circles/c1/days/2026-11-09/album'))).toBe(
			'/circles/c1/days/2026-11-09'
		);
	});

	it('вкладки круга — к ленте круга, лента — к списку кругов', () => {
		expect(upTarget(new URL('https://w/circles/c1/grid'))).toBe('/circles/c1');
		expect(upTarget(new URL('https://w/circles/c1'))).toBe('/circles');
		expect(upTarget(new URL('https://w/circles'))).toBe('/');
	});

	it('настройки и квота — к своим разделам', () => {
		expect(upTarget(new URL('https://w/circles/c1/quota/cleanup'))).toBe('/circles/c1/quota');
		expect(upTarget(new URL('https://w/circles/c1/quota'))).toBe('/circles/c1/settings');
		expect(upTarget(new URL('https://w/circles/c1/settings/notify'))).toBe('/circles/c1/settings');
		expect(upTarget(new URL('https://w/circles/c1/settings'))).toBe('/circles/c1');
	});

	// C193: вложенный экран «Серверов» без прошлой записи (прямая ссылка,
	// перезагрузка) поднимается на сам раздел, а не закрывает правую панель.
	it('вложенные экраны серверов — к «Серверам», сам раздел — к «Настройкам»', () => {
		expect(upTarget(new URL('https://w/settings/servers/email'))).toBe('/settings/servers');
		expect(upTarget(new URL('https://w/settings/servers/email/code'))).toBe(
			'/settings/servers/email'
		);
		expect(upTarget(new URL('https://w/settings/servers/leave'))).toBe('/settings/servers');
		expect(upTarget(new URL('https://w/settings/servers/connect'))).toBe('/settings/servers');
		expect(upTarget(new URL('https://w/settings/servers/sessions'))).toBe('/settings/servers');
		expect(upTarget(new URL('https://w/settings/servers/accept'))).toBe('/settings/servers');
		expect(upTarget(new URL('https://w/settings/servers/accept/move'))).toBe(
			'/settings/servers/accept'
		);
		// Сам раздел по-прежнему закрывает панель до пустого `/settings`.
		expect(upTarget(new URL('https://w/settings/servers'))).toBe('/settings');
	});

	it('вход и приглашения — на вход', () => {
		expect(upTarget(new URL('https://w/auth/code'))).toBe('/');
		expect(upTarget(new URL('https://w/join?from=servers'))).toBe('/');
		expect(upTarget(new URL('https://w/invite/scan'))).toBe('/');
	});
});

// Маршруты из файловой системы: у каждого должен быть родитель, отличный от
// самого адреса. Новый экран без строки в UP_RULES провалит этот тест.
describe('таблица родителей покрывает все маршруты', () => {
	const routes: string[] = [];
	const walk = (dir: string) => {
		for (const name of readdirSync(dir)) {
			const full = join(dir, name);
			if (statSync(full).isDirectory()) walk(full);
			else if (name === '+page.svelte') routes.push(full);
		}
	};
	walk(join(process.cwd(), 'src/routes'));

	const sample = (file: string): string => {
		const path = file
			.slice(file.indexOf('src/routes') + 'src/routes'.length)
			.replace(/\\/g, '/')
			.replace(/\/\+page\.svelte$/, '');
		// Динамические сегменты — образец значения.
		return (path || '/').replace(/\[[^\]]+\]/g, 'x');
	};

	it('маршрутов нашлось больше семидесяти', () => {
		expect(routes.length).toBeGreaterThan(70);
	});

	it('каждый маршрут ведёт на другой адрес того же приложения', () => {
		const broken: string[] = [];
		for (const file of routes) {
			const path = sample(file);
			const up = upTarget(new URL(path, 'https://w'));
			// У корня выше ничего нет — это не ошибка таблицы.
			if (path === '/') continue;
			if (!up.startsWith('/') || up === path) broken.push(`${path} → ${up}`);
		}
		expect(broken).toEqual([]);
	});

	it('в файле маршрута не осталось своих родителей и списков источников', () => {
		const leftovers: string[] = [];
		for (const file of routes) {
			const text = readFileSync(file, 'utf8');
			// Экран не должен сам знать родителя: ни списков источников, ни
			// зашитого «назад» в обработчике шапки. goUp остаётся только для
			// переходов после действия (например, «Не сейчас» на входе в круг).
			const ownParent = /goUpFromSpot/.test(text) || /onback=\{\(\)[^}]*goUp\(/.test(text);
			if (ownParent) leftovers.push(file);
		}
		expect(leftovers).toEqual([]);
	});
});

describe('navigateBack', () => {
	it('C110: внешняя страница остаётся позади после замены приглашения формой имени', async () => {
		const navigation = vi
			.spyOn(performance, 'getEntriesByType')
			.mockReturnValue([{ type: 'navigate' } as PerformanceNavigationTiming]);
		// Внешняя страница в истории действительно есть: без этого новая
		// проверка C212 справедливо сочла бы шаг назад пустым.
		const historyLength = vi.spyOn(history, 'length', 'get').mockReturnValue(2);
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		vi.mocked(pushState).mockClear();
		try {
			push('/invite/link', false);
			recordEntry(new URL(location.href), true);
			await armEntryGuard(new URL(location.href));
			history.replaceState(history.state, '', '/circles/invited/join');
			recordEntry(new URL(location.href));
			await armEntryGuard(new URL(location.href));
			await navigateBack();
			expect(pushState).not.toHaveBeenCalled();
			expect(back).toHaveBeenCalledTimes(1);
			expect(goto).not.toHaveBeenCalled();
		} finally {
			back.mockRestore();
			historyLength.mockRestore();
			navigation.mockRestore();
		}
	});

	it.each([
		{ type: 'navigate', length: 1 },
		{ type: 'back_forward', length: 2 },
		{ type: 'reload', length: 2 }
	])(
		'C110: без предыдущей записи остаётся переход к родителю ($type, $length)',
		async ({ type, length }) => {
			const navigation = vi
				.spyOn(performance, 'getEntriesByType')
				.mockReturnValue([{ type } as PerformanceNavigationTiming]);
			const historyLength = vi.spyOn(history, 'length', 'get').mockReturnValue(length);
			const back = vi.spyOn(history, 'back').mockImplementation(() => {});
			try {
				push('/invite/link', false);
				recordEntry(new URL(location.href), true);
				history.replaceState(history.state, '', '/circles/invited/join');
				recordEntry(new URL(location.href));
				await navigateBack();
				expect(back).not.toHaveBeenCalled();
				expect(goto).toHaveBeenCalledWith('/circles/invited', { replaceState: true });
			} finally {
				back.mockRestore();
				historyLength.mockRestore();
				navigation.mockRestore();
			}
		}
	);

	it('есть предыдущий экран — шаг назад по истории', () => {
		const back = vi.spyOn(window.history, 'back');
		push('/circles/c2');
		push('/circles/c2/posts/p2/album');
		void navigateBack();
		expect(back).toHaveBeenCalledTimes(1);
		expect(vi.mocked(goto)).not.toHaveBeenCalled();
		back.mockRestore();
	});

	// Открыли альбом из ленты — «Назад» возвращает в ленту, а не в список
	// кругов и не закрывает приложение.
	it('альбом из ленты возвращает в ленту', () => {
		const back = vi.spyOn(window.history, 'back');
		push('/circles/c3');
		push('/circles/c3/posts/p3/album?single=1');
		void navigateBack();
		expect(back).toHaveBeenCalledTimes(1);
		expect(vi.mocked(goto)).not.toHaveBeenCalled();
		back.mockRestore();
	});

	it('позади пусто (вход по ссылке) — к родителю с заменой записи', async () => {
		const back = vi.spyOn(window.history, 'back');
		window.history.pushState(
			{ 'sveltekit:metadata': { historyIndex: ++idx } },
			'',
			'/circles/c4/days/2026-11-09'
		);
		recordEntry(new URL('/circles/c4/days/2026-11-09', location.origin));
		await navigateBack();
		expect(back).not.toHaveBeenCalled();
		expect(vi.mocked(goto)).toHaveBeenCalledWith('/circles/c4/days', { replaceState: true });
		back.mockRestore();
	});

	// C193: после SvelteKit 3 «Назад» с формы смены почты закрывал правую
	// панель до «Выберите раздел» — старый ключ индекса истории больше не
	// пишется, и правило падало в таблицу родителей (`/settings`).
	// Прямой заход на форму (позади нет записи) обязан вести на «Серверы».
	it('C193: форма смены почты без прошлой записи — на «Серверы»', async () => {
		const back = vi.spyOn(window.history, 'back');
		push('/settings/servers/email');
		await navigateBack();
		expect(back).not.toHaveBeenCalled();
		expect(vi.mocked(goto)).toHaveBeenCalledWith('/settings/servers', { replaceState: true });
		back.mockRestore();
	});

	// Совместимость: записи, открытые до перехода на SvelteKit 3, ещё несут
	// индекс верхним ключом. Их карта истории должна читаться как раньше.
	it('старый ключ sveltekit:history ещё понимается', async () => {
		const back = vi.spyOn(window.history, 'back');
		pushLegacy('/settings/servers');
		pushLegacy('/settings/servers/email');
		expect(previousEntry()).toBe('/settings/servers');
		await navigateBack();
		expect(back).toHaveBeenCalledTimes(1);
		expect(vi.mocked(goto)).not.toHaveBeenCalled();
		back.mockRestore();
	});

	// Запись-копия у входа (armEntryGuard) даёт позади тот же адрес: шаг назад
	// с неё закрыл бы приложение, поэтому идём к родителю.
	it('позади та же запись (страж входа) — к родителю', async () => {
		const back = vi.spyOn(window.history, 'back');
		push('/circles/c5/settings');
		push('/circles/c5/settings');
		await navigateBack();
		expect(back).not.toHaveBeenCalled();
		expect(vi.mocked(goto)).toHaveBeenCalledWith('/circles/c5', { replaceState: true });
		back.mockRestore();
	});

	// Лист или просмотр фото поверх экрана: «Назад» закрывает его, а не уводит
	// с экрана (C89 — «лента → альбом → назад» не должен вести в список кругов).
	it('сверху открыт лист — закрывает его, история не двигается', () => {
		const back = vi.spyOn(window.history, 'back');
		const close = vi.fn();
		const drop = setOverlayCloser(close);
		push('/circles/c7');
		push('/circles/c7/posts/p7/album?lb=3');
		void navigateBack();
		expect(close).toHaveBeenCalledTimes(1);
		expect(back).not.toHaveBeenCalled();
		expect(vi.mocked(goto)).not.toHaveBeenCalled();
		drop();
		back.mockRestore();
	});

	it('лист закрыт — следующий «Назад» уже уходит с экрана', async () => {
		const back = vi.spyOn(window.history, 'back');
		const drop = setOverlayCloser(vi.fn());
		drop();
		push('/circles/c8');
		push('/circles/c8/settings');
		await navigateBack();
		expect(back).toHaveBeenCalledTimes(1);
		back.mockRestore();
	});

	it('карта истории помнит запрос поиска (C87)', () => {
		push('/search');
		replaceSearchUrl('/search', { q: 'dom' });
		push('/circles/c6/posts/p6');
		expect(previousEntry()).toBe('/search?q=dom');
	});
});

// Владелец 01.12: в широком окне «Назад» из раздела настроек гасил правую
// панель до «Выберите раздел». Список разделов и так стоит слева, поэтому шаг
// должен вести туда, откуда пришли в настройки. На телефоне списка на экране
// нет — там шаг к нему остаётся.
describe('широкое окно: «Назад» из раздела настроек', () => {
	beforeEach(() => vi.mocked(splitLayout).mockReturnValue(true));
	afterEach(() => vi.mocked(splitLayout).mockReturnValue(false));

	it('из раздела — на экран перед списком разделов', async () => {
		const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
		const go = vi.spyOn(window.history, 'go').mockImplementation(() => {});
		push('/circles');
		push('/settings');
		push('/settings/app');
		await navigateBack();
		// Через след — заменой записи: нативная история могла обрезать хвост (C223).
		expect(goto).toHaveBeenCalledWith('/circles', { replaceState: true });
		expect(go).not.toHaveBeenCalled();
		expect(back).not.toHaveBeenCalled();
		go.mockRestore();
		back.mockRestore();
	});

	it('смена раздела заменяет запись — прыжок тот же', async () => {
		const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
		const go = vi.spyOn(window.history, 'go').mockImplementation(() => {});
		push('/circles/c9');
		push('/settings');
		push('/settings/app');
		// Переключение раздела на широком окне заменяет запись, а не растит её.
		window.history.replaceState(
			{ 'sveltekit:metadata': { historyIndex: idx } },
			'',
			'/settings/news'
		);
		recordEntry(new URL('/settings/news', location.origin));
		await navigateBack();
		expect(goto).toHaveBeenCalledWith('/circles/c9', { replaceState: true });
		expect(go).not.toHaveBeenCalled();
		go.mockRestore();
		back.mockRestore();
	});

	it('прямой заход в раздел — выходим на улицу, а не в пустую панель', async () => {
		const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
		push('/settings/app');
		await navigateBack();
		expect(back).not.toHaveBeenCalled();
		expect(vi.mocked(goto)).toHaveBeenCalledWith('/circles', { replaceState: true });
		back.mockRestore();
	});

	it('вложенный экран «Серверов» — обычный шаг к своему разделу', async () => {
		const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
		push('/settings/servers');
		push('/settings/servers/email');
		await navigateBack();
		expect(back).toHaveBeenCalledTimes(1);
		expect(vi.mocked(goto)).not.toHaveBeenCalled();
		back.mockRestore();
	});

	it('на телефоне шаг к списку разделов прежний', async () => {
		vi.mocked(splitLayout).mockReturnValue(false);
		const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
		push('/circles');
		push('/settings');
		push('/settings/app');
		await navigateBack();
		expect(back).toHaveBeenCalledTimes(1);
		expect(vi.mocked(goto)).not.toHaveBeenCalled();
		back.mockRestore();
	});
});

// Владелец 04.12: правая кнопка «Назад» в широком окне должна закрывать
// панель, а не уходить на экран с кругами и не возвращать ранее открытый
// пункт меню. Одно правило для всех панелей с меню слева.
describe('closePanel — правая панель закрывается на уровень вверх', () => {
	beforeEach(() => vi.mocked(splitLayout).mockReturnValue(true));
	afterEach(() => vi.mocked(splitLayout).mockReturnValue(false));

	it('из раздела настроек — к списку разделов, а не на улицу', async () => {
		const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
		push('/circles');
		push('/settings');
		push('/settings/servers');
		await closePanel();
		expect(back).toHaveBeenCalledTimes(1);
		expect(vi.mocked(goto)).not.toHaveBeenCalled();
		back.mockRestore();
	});

	it('смена раздела не уводит панель к прошлому пункту — к списку', async () => {
		const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
		push('/circles');
		push('/settings');
		push('/settings/servers');
		// Переключение раздела заменяет запись: позади остался список.
		window.history.replaceState(
			{ 'sveltekit:metadata': { historyIndex: idx } },
			'',
			'/settings/app'
		);
		recordEntry(new URL('/settings/app', location.origin));
		await closePanel();
		expect(back).toHaveBeenCalledTimes(1);
		expect(vi.mocked(goto)).not.toHaveBeenCalled();
		back.mockRestore();
	});

	it('позади чужой пункт — переход к родителю с заменой, не по истории', async () => {
		const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
		push('/settings/news');
		push('/settings/app');
		await closePanel();
		expect(back).not.toHaveBeenCalled();
		expect(vi.mocked(goto)).toHaveBeenCalledWith('/settings', { replaceState: true });
		back.mockRestore();
	});

	it('корень настроек круга закрывает панель — к самому кругу', async () => {
		const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
		push('/circles/c1');
		push('/circles/c1/settings');
		await closePanel();
		expect(back).toHaveBeenCalledTimes(1);
		expect(vi.mocked(goto)).not.toHaveBeenCalled();
		back.mockRestore();
	});

	it('раздел настроек круга — к самому корню настроек', async () => {
		const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
		push('/circles/c1/settings');
		push('/circles/c1/settings/notify');
		await closePanel();
		expect(back).toHaveBeenCalledTimes(1);
		expect(vi.mocked(goto)).not.toHaveBeenCalled();
		back.mockRestore();
	});

	it('вложенный экран «Серверов» — к «Серверам», а не к «Настройкам»', async () => {
		const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
		push('/settings/servers');
		push('/settings/servers/email');
		await closePanel();
		expect(back).toHaveBeenCalledTimes(1);
		expect(vi.mocked(goto)).not.toHaveBeenCalled();
		back.mockRestore();
	});

	it('на телефоне — прежний navigateBack', async () => {
		vi.mocked(splitLayout).mockReturnValue(false);
		const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
		push('/settings');
		push('/settings/servers');
		await closePanel();
		expect(back).toHaveBeenCalledTimes(1);
		expect(vi.mocked(goto)).not.toHaveBeenCalled();
		back.mockRestore();
	});

	it('сверху лист — закрывает его, панель не двигается', async () => {
		const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
		const close = vi.fn();
		const drop = setOverlayCloser(close);
		push('/settings');
		push('/settings/servers');
		await closePanel();
		expect(close).toHaveBeenCalledTimes(1);
		expect(back).not.toHaveBeenCalled();
		expect(vi.mocked(goto)).not.toHaveBeenCalled();
		drop();
		back.mockRestore();
	});
});

// C154: на улочке «Назад» уходил на `/` — экран входа от запуска. При
// сохранённом входе `/` сразу уводит обратно на улочку: человек видел мигание
// загрузки. Выше улочки экранов нет — шаг не делаем.
describe('C154 — «Назад» с улочки', () => {
	it('за улочкой запись входа — остаёмся, история не двигается', () => {
		const back = vi.spyOn(history, 'back');
		push('/');
		push('/circles');
		void navigateBack();
		expect(back).not.toHaveBeenCalled();
		expect(goto).not.toHaveBeenCalled();
		back.mockRestore();
	});

	it('позади только запись-копия улочки — к родителю не идём', async () => {
		const back = vi.spyOn(history, 'back');
		push('/circles');
		push('/circles');
		await navigateBack();
		expect(back).not.toHaveBeenCalled();
		expect(goto).not.toHaveBeenCalled();
		back.mockRestore();
	});

	it('настоящий прошлый экран — шаг не делается: дом не листается назад', () => {
		const back = vi.spyOn(history, 'back');
		push('/settings');
		push('/circles');
		void navigateBack();
		expect(back).not.toHaveBeenCalled();
		expect(goto).not.toHaveBeenCalled();
		back.mockRestore();
	});

	it('шлюз «Доступ закрыт» (?closed=) возвращает на улицу', () => {
		const back = vi.spyOn(history, 'back');
		push('/circles');
		push('/circles?closed=x');
		void navigateBack();
		expect(back).toHaveBeenCalledTimes(1);
		back.mockRestore();
	});

	it('системная «Назад» с улочки к входу отменяется', () => {
		expect(interceptHistoryBack(-1, new URL('https://w/circles'), new URL('https://w/'))).toBe(
			true
		);
	});

	it('системная «Назад» с улочки на другой экран блокируется', () => {
		expect(
			interceptHistoryBack(-1, new URL('https://w/circles'), new URL('https://w/settings'))
		).toBe(true);
	});

	it('C263 (вариант Б): жест iOS с hasUAVisualTransition с улочки пускается к предыдущему экрану, без отмены и оверлея', async () => {
		const closer = vi.fn();
		const drop = setOverlayCloser(closer);
		try {
			// Даже с оверлеем не отменяем шаг, который система уже визуально сыграла.
			expect(
				interceptHistoryBack(-1, new URL('https://w/circles'), new URL('https://w/settings'), {
					hasUAVisualTransition: true
				})
			).toBe(false);
			expect(closer).not.toHaveBeenCalled();
			// Контроль: без системной анимации (кнопка/программный шаг) C227 работает.
			expect(
				interceptHistoryBack(-1, new URL('https://w/circles'), new URL('https://w/settings'), {
					hasUAVisualTransition: false
				})
			).toBe(true);
		} finally {
			drop();
		}
	});

	it('C263 (вариант Б): страж записи-копии не откатывает жест iOS отложенным navigateBack', async () => {
		// pushState замокан и историю не двигает — guardIndex станет равен 40.
		window.history.replaceState({ 'sveltekit:metadata': { historyIndex: 40 } }, '', '/circles');
		recordEntry(new URL('/circles', location.origin));
		expect(await armStreetGuard(new URL('https://w/circles'))).toBe(true);
		// Жест привёл на запись 39 (`guardIndex - 1` — ловушка старого стража).
		window.history.replaceState({ 'sveltekit:metadata': { historyIndex: 39 } }, '', '/settings');
		const backSpy = vi.spyOn(history, 'back');
		const goSpy = vi.spyOn(history, 'go');
		try {
			const uaEvent = new PopStateEvent('popstate', { state: history.state });
			Object.defineProperty(uaEvent, 'hasUAVisualTransition', { value: true });
			handleGuardPopstate(uaEvent);
			await new Promise((r) => setTimeout(r, 20));
			expect(backSpy).not.toHaveBeenCalled();
			expect(goSpy).not.toHaveBeenCalled();
			expect(goto).not.toHaveBeenCalled();

			// Контроль: тот же шаг без системной анимации — страж срабатывает.
			vi.mocked(goto).mockClear();
			window.history.replaceState({ 'sveltekit:metadata': { historyIndex: 40 } }, '', '/circles');
			await armStreetGuard(new URL('https://w/circles'));
			window.history.replaceState({ 'sveltekit:metadata': { historyIndex: 39 } }, '', '/settings');
			const plainEvent = new PopStateEvent('popstate', { state: history.state });
			Object.defineProperty(plainEvent, 'hasUAVisualTransition', { value: false });
			handleGuardPopstate(plainEvent);
			await new Promise((r) => setTimeout(r, 20));
			expect(goto).toHaveBeenCalled();
		} finally {
			backSpy.mockRestore();
			goSpy.mockRestore();
		}
	});

	it('внутри приложения «Назад» на вход не блокируется', () => {
		expect(
			interceptHistoryBack(-1, new URL('https://w/circles/c1/join'), new URL('https://w/'))
		).toBe(false);
	});

	it('сверху оверлей — он важнее правила улочки', () => {
		const closer = vi.fn();
		const drop = setOverlayCloser(closer);
		expect(interceptHistoryBack(-1, new URL('https://w/circles'), new URL('https://w/'))).toBe(
			true
		);
		drop();
	});
});

describe('blockedHomeBack — шаг с улочки к входу', () => {
	it('улочка → вход и улочка → своя запись-копия блокируются', () => {
		expect(blockedHomeBack(new URL('https://w/circles'), new URL('https://w/'))).toBe(true);
		expect(blockedHomeBack(new URL('https://w/circles'), '/')).toBe(true);
		expect(blockedHomeBack(new URL('https://w/circles?closed=x'), new URL('https://w/'))).toBe(
			true
		);
		expect(blockedHomeBack(new URL('https://w/circles'), '/circles')).toBe(true);
		expect(blockedHomeBack(new URL('https://w/circles?closed=x'), '/circles?closed=x')).toBe(true);
	});

	it('с чистой улочки любой шаг блокируется (дом не листается назад)', () => {
		expect(blockedHomeBack(new URL('https://w/circles'), '/settings')).toBe(true);
		expect(blockedHomeBack(new URL('https://w/circles'), '/circles/c1')).toBe(true);
		expect(blockedHomeBack(new URL('https://w/circles'), '/')).toBe(true);
		// «Доступ закрыт» — шлюз остаётся прошлым экраном: с него шаг на улицу идёт.
		expect(blockedHomeBack(new URL('https://w/circles?closed=x'), '/circles')).toBe(false);
		expect(blockedHomeBack(new URL('https://w/circles'), '/circles?closed=x')).toBe(true);
	});
});

// C157: отмена шага истории (C154) не срабатывала в оболочке Firefox на
// Android: «Назад» с улочки перезагружал страницу — белый экран. Вместо
// отмены перед записью улочки стоит копия того же адреса: шаг приходит на неё
// внутри документа, и экран не подменяется.
describe('C157 — запись-копия улочки', () => {
	it('за улочкой только вход — ставим копию', async () => {
		push('/');
		push('/circles');
		expect(await armStreetGuard(new URL(location.href))).toBe(true);
		expect(pushState).toHaveBeenCalledTimes(1);
	});

	it('позади пусто (улица — точка входа) — копия', async () => {
		window.history.pushState({ 'sveltekit:metadata': { historyIndex: ++idx } }, '', '/circles');
		recordEntry(new URL('/circles', location.origin));
		expect(await armStreetGuard(new URL(location.href))).toBe(true);
		expect(pushState).toHaveBeenCalledTimes(1);
	});

	it('позади копия улочки — ставим новую', async () => {
		push('/circles');
		push('/circles');
		expect(await armStreetGuard(new URL(location.href))).toBe(true);
		expect(pushState).toHaveBeenCalledTimes(1);
	});

	it('позади настоящий экран — копия всё равно ставится (улица не листается назад)', async () => {
		push('/settings');
		push('/circles');
		expect(await armStreetGuard(new URL(location.href))).toBe(true);
		expect(pushState).toHaveBeenCalledTimes(1);
	});

	it('шлюз «Доступ закрыт» — не улица, копии нет', async () => {
		push('/');
		window.history.pushState(
			{ 'sveltekit:metadata': { historyIndex: ++idx } },
			'',
			'/circles?closed=x'
		);
		recordEntry(new URL(location.href));
		expect(await armStreetGuard(new URL(location.href))).toBe(false);
		expect(pushState).not.toHaveBeenCalled();
	});

	it('вход и другие экраны копию улицы не получают', async () => {
		push('/');
		await armBackGuard(new URL(location.href));
		expect(pushState).not.toHaveBeenCalled();
		push('/circles/c1');
		expect(await armStreetGuard(new URL(location.href))).toBe(false);
		expect(pushState).not.toHaveBeenCalled();
	});
});

// C158: в приложении для Android системная «Назад» на улице без прошлого
// экрана закрывает приложение, как принято на платформе; шаг на настоящий
// прошлый экран остаётся обычным.
describe('C158 — «Назад» с улочки закрывает приложение Android', () => {
	it('за улочкой только вход — приложение закрывается', () => {
		push('/');
		push('/circles');
		expect(androidBackClosesApp()).toBe(true);
	});

	it('позади пусто (улица — точка входа) — приложение закрывается', () => {
		window.history.pushState({ 'sveltekit:metadata': { historyIndex: ++idx } }, '', '/circles');
		recordEntry(new URL('/circles', location.origin));
		expect(androidBackClosesApp()).toBe(true);
	});

	it('позади запись-копия улицы — приложение закрывается', async () => {
		push('/');
		push('/circles');
		expect(await armStreetGuard(new URL(location.href))).toBe(true);
		expect(androidBackClosesApp()).toBe(true);
	});

	it('позади настоящий экран — приложение закрывается (шаг не делается)', () => {
		push('/settings');
		push('/circles');
		expect(androidBackClosesApp()).toBe(true);
	});

	it('шлюз «Доступ закрыт» и другие экраны приложение не закрывают', () => {
		push('/');
		push('/circles?closed=x');
		expect(androidBackClosesApp()).toBe(false);
		push('/circles/c1');
		expect(androidBackClosesApp()).toBe(false);
		push('/');
		expect(androidBackClosesApp()).toBe(false);
	});
});

// C223 (06.12): системная «Назад» на экране, где нативная история WebView
// пуста или кончилась, закрывала приложение. Разбирает событие страница:
// шаг по правилу «источник/живой предок», приложение закрывает только улица.
describe('системная «Назад» Android на любом экране (C223)', () => {
	const androidBack = (detail: { exit?: boolean } = { exit: false }): CustomEvent =>
		new CustomEvent('wynd:android-back', { cancelable: true, detail });

	it('«Настройки» без записи позади: подъём на улицу с заменой, без закрытия', async () => {
		push('/settings');
		const event = androidBack();
		expect(handleAndroidBack(event)).toBe(true);
		expect(event.defaultPrevented).toBe(true);
		expect(event.detail.exit).toBe(false);
		await Promise.resolve();
		expect(goto).toHaveBeenCalledWith('/circles', { replaceState: true });
	});

	it('«Настройки» с улицей позади: шаг по истории, источник не теряется', async () => {
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		push('/circles');
		push('/settings');
		const event = androidBack();
		expect(handleAndroidBack(event)).toBe(true);
		expect(event.detail.exit).toBe(false);
		await Promise.resolve();
		expect(back).toHaveBeenCalledTimes(1);
		expect(goto).not.toHaveBeenCalled();
		back.mockRestore();
	});

	it('улица без прошлого экрана: закрывает приложение, шага страницы нет', async () => {
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		push('/');
		push('/circles');
		const event = androidBack();
		expect(handleAndroidBack(event)).toBe(true);
		expect(event.detail.exit).toBe(true);
		expect(event.defaultPrevented).toBe(true);
		await Promise.resolve();
		expect(back).not.toHaveBeenCalled();
		back.mockRestore();
	});

	it('оверлей закрывается первым, экран остаётся', async () => {
		push('/settings');
		const closer = vi.fn();
		const drop = setOverlayCloser(closer);
		try {
			const event = androidBack();
			expect(handleAndroidBack(event)).toBe(true);
			expect(closer).toHaveBeenCalledTimes(1);
			expect(event.defaultPrevented).toBe(true);
			expect(event.detail.exit).toBe(false);
			await Promise.resolve();
			expect(goto).not.toHaveBeenCalled();
		} finally {
			drop();
		}
	});

	it('экран входа разбирает «Назад» сам — событие не трогаем', () => {
		push('/');
		const event = androidBack();
		expect(handleAndroidBack(event)).toBe(false);
		expect(event.defaultPrevented).toBe(false);
		expect(event.detail.exit).toBe(false);
	});

	it('уже отменённое событие и старая оболочка без detail — как раньше', () => {
		push('/settings');
		const handled = androidBack();
		handled.preventDefault();
		expect(handleAndroidBack(handled)).toBe(false);

		const legacy = new Event('wynd:android-back', { cancelable: true });
		expect(handleAndroidBack(legacy)).toBe(false);
		expect(legacy.defaultPrevented).toBe(false);
	});
});

// Владелец, 05.12 — системная переделка «Назад» (C216, C217). Экран помнит,
// откуда открыт (from); «Назад» ведёт на источник или живого предка, а не на
// любую запись позади; подъём с заменой записи помечает пройденные экраны
// мёртвыми, и системная «Назад» их не переоткрывает.
describe('«Назад» с памятью источника (C216, C217)', () => {
	/** Переход вперёд, как его записывает корневой макет (recordArrival). */
	const arrive = (path: string, type: 'enter' | 'link' | 'goto' | 'popstate' = 'link'): void => {
		window.history.pushState({ 'sveltekit:metadata': { historyIndex: ++idx } }, '', path);
		recordArrival(new URL(path, location.origin), type);
	};

	it('C216: «Назад» с «Что нового» ведёт в настройки списком-источником', async () => {
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		arrive('/settings', 'enter');
		arrive('/settings/news');
		await navigateBack();
		expect(back).toHaveBeenCalledTimes(1);
		expect(vi.mocked(goto)).not.toHaveBeenCalled();
		back.mockRestore();
	});

	it('C217: после «Сохранить» «Назад» ведёт в круг, а не на пройденные формы', async () => {
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		const go = vi.spyOn(history, 'go').mockImplementation(() => {});
		arrive('/circles/c1', 'enter');
		arrive('/circles/c1/settings');
		arrive('/circles/c1/settings/members');
		arrive('/circles/c1/settings/photo');
		// Сохранение поднимает на настройки круга с заменой записи: источник
		// сбрасывается, формы позади — потомки текущего пути.
		window.history.replaceState(
			{ 'sveltekit:metadata': { historyIndex: idx } },
			'',
			'/circles/c1/settings'
		);
		recordArrival(new URL('/circles/c1/settings', location.origin), 'goto', {
			previousPath: '/circles/c1/settings/photo'
		});
		await navigateBack();
		// Цель — сам круг (три записи позади): переход с заменой, а не go(-3):
		// нативная история могла обрезать хвост (C223).
		expect(goto).toHaveBeenCalledWith('/circles/c1', { replaceState: true });
		expect(go).not.toHaveBeenCalled();
		expect(back).not.toHaveBeenCalled();
		go.mockRestore();
		back.mockRestore();
	});

	it('поиск → запись → «Назад» в тот же поиск с запросом (C160, через источник)', async () => {
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		const go = vi.spyOn(history, 'go').mockImplementation(() => {});
		arrive('/search?q=dom', 'enter');
		arrive('/circles/c6');
		arrive('/circles/c6/posts/p6');
		// Возврат на поиск и новая запись из него: источник — поиск, не круг.
		window.history.replaceState(
			{ 'sveltekit:metadata': { historyIndex: idx - 2 } },
			'',
			'/search?q=dom'
		);
		recordArrival(new URL('/search?q=dom', location.origin), 'popstate');
		arrive('/circles/c6/posts/p9');
		await navigateBack();
		// Сосед позади — круг, но источник дальше — поиск: ведёт туда переходом
		// с заменой (не go: нативная история могла обрезать хвост, C223).
		expect(goto).toHaveBeenCalledWith('/search?q=dom', { replaceState: true });
		expect(go).not.toHaveBeenCalled();
		expect(back).not.toHaveBeenCalled();
		go.mockRestore();
		back.mockRestore();
	});

	// «В ленте» в шапке обсуждения (слово владельца 05.12): лента выше
	// обсуждения и открывается с заменой записи — как подъём. «Назад» из ленты
	// идёт к источнику обсуждения, а не в само обсуждение.
	it('«В ленте»: «Назад» из ленты ведёт к источнику обсуждения, не в обсуждение', async () => {
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		const go = vi.spyOn(history, 'go').mockImplementation(() => {});
		arrive('/search?q=dom', 'enter');
		arrive('/circles/c6/posts/p6');
		window.history.replaceState(
			{ 'sveltekit:metadata': { historyIndex: idx } },
			'',
			'/circles/c6?post=p6'
		);
		recordArrival(new URL('/circles/c6?post=p6', location.origin), 'goto', {
			previousPath: '/circles/c6/posts/p6'
		});
		await navigateBack();
		expect(back).toHaveBeenCalledTimes(1);
		expect(go).not.toHaveBeenCalled();
		expect(vi.mocked(goto)).not.toHaveBeenCalled();
		go.mockRestore();
		back.mockRestore();
	});

	it('«В ленте» при прямом заходе в обсуждение: «Назад» из ленты — на улочку', async () => {
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		arrive('/circles/c1/posts/p1', 'enter');
		window.history.replaceState(
			{ 'sveltekit:metadata': { historyIndex: idx } },
			'',
			'/circles/c1?post=p1'
		);
		recordArrival(new URL('/circles/c1?post=p1', location.origin), 'goto', {
			previousPath: '/circles/c1/posts/p1'
		});
		await navigateBack();
		expect(back).not.toHaveBeenCalled();
		expect(vi.mocked(goto)).toHaveBeenCalledWith('/circles', { replaceState: true });
		back.mockRestore();
	});

	// Владелец 07.12: повтор «Запись → Обсуждение → В ленте» копил в истории
	// копии ленты с `?post=` — каждая заменяла запись обсуждения. «Назад» с
	// ленты ходил между этими копиями (менялся только адрес, экран тот же) и
	// лишь через несколько нажатий возвращал на улочку. Лента с запросом — тот
	// же экран, шаг на неё немой: цель ищется дальше, за все копии.
	it('«В ленте» при ленте позади: «Назад» из ленты — сразу на улочку, без немого шага', async () => {
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		const go = vi.spyOn(history, 'go').mockImplementation(() => {});
		arrive('/circles', 'enter');
		arrive('/circles/c1', 'link');
		arrive('/circles/c1/posts/p1', 'link');
		window.history.replaceState(
			{ 'sveltekit:metadata': { historyIndex: idx } },
			'',
			'/circles/c1?post=p1'
		);
		recordArrival(new URL('/circles/c1?post=p1', location.origin), 'goto', {
			previousPath: '/circles/c1/posts/p1'
		});
		await navigateBack();
		// Позади лента без запроса — тот же экран. Цель — улочка, и сразу
		// заменой записи, а не шагом на копию ленты.
		expect(vi.mocked(goto)).toHaveBeenCalledWith('/circles', { replaceState: true });
		expect(back).not.toHaveBeenCalled();
		expect(go).not.toHaveBeenCalled();
		go.mockRestore();
		back.mockRestore();
	});

	it('цикл «Запись → Обсуждение → В ленте»: «Назад» из ленты — на улочку с одного нажатия', async () => {
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		const go = vi.spyOn(history, 'go').mockImplementation(() => {});
		arrive('/circles', 'enter');
		arrive('/circles/c1', 'link');
		for (let n = 1; n <= 3; n++) {
			arrive(`/circles/c1/posts/p${n}`, 'link');
			window.history.replaceState(
				{ 'sveltekit:metadata': { historyIndex: idx } },
				'',
				`/circles/c1?post=p${n}`
			);
			recordArrival(new URL(`/circles/c1?post=p${n}`, location.origin), 'goto', {
				previousPath: `/circles/c1/posts/p${n}`
			});
		}
		await navigateBack();
		expect(vi.mocked(goto)).toHaveBeenCalledWith('/circles', { replaceState: true });
		expect(back).not.toHaveBeenCalled();
		expect(go).not.toHaveBeenCalled();
		go.mockRestore();
		back.mockRestore();
	});

	it('системная «Назад» на копию ленты с ?post= перехватывается, а не меняет только адрес', () => {
		arrive('/circles', 'enter');
		arrive('/circles/c1', 'link');
		arrive('/circles/c1/posts/p1', 'link');
		// «В ленте» заменила запись обсуждения лентой с ?post=; копия ленты
		// позади — тот же экран, мёртвый след.
		window.history.replaceState(
			{ 'sveltekit:metadata': { historyIndex: idx } },
			'',
			'/circles/c1?post=p1'
		);
		recordArrival(new URL('/circles/c1?post=p1', location.origin), 'goto', {
			previousPath: '/circles/c1/posts/p1'
		});
		// Браузерный шаг назад встаёт на мёртвую копию ленты.
		window.history.replaceState(
			{ 'sveltekit:metadata': { historyIndex: idx - 1 } },
			'',
			'/circles/c1'
		);
		expect(
			interceptHistoryBack(
				-1,
				new URL('https://w/circles/c1?post=p1'),
				new URL('https://w/circles/c1')
			)
		).toBe(true);
	});

	it('системная «Назад» между адресами ленты перехватывается и без мёртвой пометки', () => {
		// Карта от прежней версии: копия ленты не помечена dead.
		push('/circles');
		push('/circles/c1');
		push('/circles/c1?post=p1');
		// Браузерный шаг назад: история уже стоит на ленте без запроса.
		window.history.replaceState(
			{ 'sveltekit:metadata': { historyIndex: idx - 1 } },
			'',
			'/circles/c1'
		);
		expect(
			interceptHistoryBack(
				-1,
				new URL('https://w/circles/c1?post=p1'),
				new URL('https://w/circles/c1')
			)
		).toBe(true);
	});

	it('кнопка «В ленте» открывает ленту с заменой записи и сдвигом назад — сторож решения', () => {
		const page = readFileSync(
			join(process.cwd(), 'src/routes/circles/[id]/posts/[postId]/+page.svelte'),
			'utf8'
		);
		// «В ленте» — подъём к родителю: отметка «назад» ставится до перехода,
		// иначе переход выглядит вперёд и узкая раскладка сдвигает его влево (18.12).
		const body = page.match(/function openInFeed\(\) \{([\s\S]*?)\n\t\}/)?.[1];
		expect(body, 'openInFeed не найдена').toBeTruthy();
		expect(body).toMatch(
			/markBack\(\);[\s\S]*?goto\([^\n]*\?post=\$\{encodeURIComponent\(postId\)\}`, \{ replaceState: true \}\)/
		);
	});

	it('подъём с заменой по родителю помечает пройденное мёртвым — системный шаг перехватывается', async () => {
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		// Прямой заход: кто я и форма фото, позади круга нет.
		push('/circles/c1/settings/members');
		push('/circles/c1/settings/photo');
		// «Сохранить» заменяет запись формы настройками круга…
		window.history.replaceState(
			{ 'sveltekit:metadata': { historyIndex: idx } },
			'',
			'/circles/c1/settings'
		);
		recordEntry(new URL('/circles/c1/settings', location.origin));
		// …стрелка «Назад» поднимается в круг с заменой записи.
		await goUp('/circles/c1');
		expect(vi.mocked(goto)).toHaveBeenCalledWith('/circles/c1', { replaceState: true });
		// «Кто я» остался позади записи круга — помечен мёртвым: системный
		// шаг на него отменяем (true), обработчик после popstate поднимается сам.
		window.history.replaceState(
			{ 'sveltekit:metadata': { historyIndex: idx - 1 } },
			'',
			'/circles/c1/settings/members'
		);
		expect(
			interceptHistoryBack(
				-1,
				new URL('https://w/circles/c1'),
				new URL('https://w/circles/c1/settings/members')
			)
		).toBe(true);
		// Живой шаг не трогаем: на записи без метки перехвата нет.
		window.history.replaceState(
			{ 'sveltekit:metadata': { historyIndex: idx } },
			'',
			'/circles/c1/settings'
		);
		expect(
			interceptHistoryBack(
				-1,
				new URL('https://w/circles/c1'),
				new URL('https://w/circles/c1/settings')
			)
		).toBe(false);
		back.mockRestore();
	});

	it('goUp: родитель ровно позади — шаг истории без замены', async () => {
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		push('/circles/c1');
		push('/circles/c1/settings');
		await goUp('/circles/c1');
		expect(back).toHaveBeenCalledTimes(1);
		expect(vi.mocked(goto)).not.toHaveBeenCalled();
		back.mockRestore();
	});

	it('без живых записей позади «Назад» не молчит: родитель с заменой', async () => {
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		push('/settings/news');
		await navigateBack();
		expect(back).not.toHaveBeenCalled();
		expect(vi.mocked(goto)).toHaveBeenCalledWith('/settings', { replaceState: true });
		back.mockRestore();
	});
});

// План 82 (16.12): на узкой раскладке экраны сдвигаются по горизонтали, и
// сторона зависит от того, «назад» это или «вперёд». Шаг по истории виден в
// nav.type (popstate), а подъём с заменой записи — нет: он обычный goto,
// поэтому «назад» отмечается в самом модуле навигации.
describe('отметка «назад» для анимации перехода', () => {
	it('подъём с заменой записи отмечает переход как «назад»', async () => {
		consumeBackMark();
		push('/circles/c1/days/2026-11-09');
		await navigateBack();
		expect(vi.mocked(goto)).toHaveBeenCalledWith('/circles/c1/days', { replaceState: true });
		expect(consumeBackMark()).toBe(true);
	});

	it('шаг по истории отмечает переход как «назад»', async () => {
		consumeBackMark();
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		push('/circles/c2');
		push('/circles/c2/posts/p2/album');
		void navigateBack();
		expect(back).toHaveBeenCalledTimes(1);
		expect(consumeBackMark()).toBe(true);
		back.mockRestore();
	});

	it('обычный переход вперёд отметки не ставит', () => {
		consumeBackMark();
		push('/circles/c3');
		expect(consumeBackMark()).toBe(false);
	});

	it('отметка одноразовая: второй переход считается «вперёд»', async () => {
		push('/circles/c4/days/2026-11-09');
		await navigateBack();
		expect(consumeBackMark()).toBe(true);
		expect(consumeBackMark()).toBe(false);
	});
});
