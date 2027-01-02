import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import StreetLayout from './StreetLayout.svelte';
import { goto } from '$app/navigation';

const navHooks = vi.hoisted(() => ({
	before: [] as Array<(nav: unknown) => void>,
	after: [] as Array<(nav: unknown) => void>
}));

vi.mock('$app/navigation', () => ({
	goto: vi.fn(async () => undefined),
	beforeNavigate: (cb: (nav: unknown) => void) => {
		navHooks.before.push(cb);
		return () => {
			const i = navHooks.before.indexOf(cb);
			if (i >= 0) navHooks.before.splice(i, 1);
		};
	},
	afterNavigate: (cb: (nav: unknown) => void) => {
		navHooks.after.push(cb);
		return () => {
			const i = navHooks.after.indexOf(cb);
			if (i >= 0) navHooks.after.splice(i, 1);
		};
	}
}));

const fixtureSession = {
	origin: '',
	name: 'Дом Ани',
	email: 'anya@example.org',
	token: 'token-test',
	account_id: 'a1',
	signed_in_at: '2026-12-01T10:00:00Z'
};

const fixtureCircles = [
	{
		origin: '',
		instanceName: 'Дом Ани',
		id: 'c0',
		name: 'Родители',
		unread: 0,
		pinned: true,
		pinnedAt: 1700000000000,
		color: 'terracotta',
		initial: 'Р',
		preview: 'Мама: привезли яблоки с дачи',
		time: '08:40',
		lastAt: '2026-12-28T08:40:00Z'
	},
	{
		origin: '',
		instanceName: 'Дом Ани',
		id: 'c1',
		name: 'Большой семейный круг',
		unread: 3,
		pinned: false,
		pinnedAt: 0,
		color: 'olive',
		initial: 'Б',
		preview: 'Аня: фотографии с прогулки',
		time: '09:20',
		lastAt: '2026-12-28T09:20:00Z'
	},
	{
		origin: '',
		instanceName: 'Дом Ани',
		id: 'c2',
		name: 'Дача и соседи',
		unread: 0,
		pinned: false,
		pinnedAt: 0,
		color: 'teal',
		initial: 'Д',
		preview: 'Петя: ключ у Вити',
		time: 'вчера',
		lastAt: '2026-12-27T18:10:00Z'
	}
];

const fixtureGroups = [{ name: 'Семья', keys: [':c1'], collapsed: false }];

vi.mock('$lib/circles/circles', async (original) => ({
	...(await original<typeof import('$lib/circles/circles')>()),
	loadStreet: vi.fn(async () => ({ circles: fixtureCircles, groups: fixtureGroups })),
	loadStreetCached: vi.fn(async () => ({ circles: fixtureCircles, groups: fixtureGroups }))
}));

vi.mock('$lib/session/session.svelte', async (original) => ({
	...(await original<typeof import('$lib/session/session.svelte')>()),
	initSession: vi.fn(async () => undefined),
	loadSessions: vi.fn(async () => [fixtureSession])
}));

vi.mock('$lib/pay/pay', async (original) => ({
	...(await original<typeof import('$lib/pay/pay')>()),
	fetchPayStatus: vi.fn(async () => ({
		required: true,
		expires_at: '2027-01-15T12:00:00Z',
		expired: false,
		pending: false,
		requisites: 'Реквизиты сервера',
		has_requisites: true,
		banner: { text: 'Помочь развитию Wynd', dismissible: true },
		dismissed: false,
		reminder: true,
		reminder_days_left: 18
	})),
	registerPayRefetch: vi.fn(() => () => {})
}));

vi.mock('$lib/sync/sync', async (original) => ({
	...(await original<typeof import('$lib/sync/sync')>()),
	registerRefetch: vi.fn(() => () => {})
}));

vi.mock('$lib/sync/live-read', () => ({
	LiveRead: class {
		private run: () => Promise<void>;
		constructor(run: () => Promise<void>) {
			this.run = run;
		}
		request() {
			void this.run();
		}
		stop() {}
	}
}));

function installRailMatchMedia(initial: boolean) {
	let mode: 'rail' | '200' | 'full' = initial ? 'rail' : 'full';
	const mqs = new Map<string, { listeners: Set<() => void>; obj: Record<string, unknown> }>();
	const matchesQuery = (query: string) => {
		const isRail = query.includes('1060px') && query.includes('1199.98px');
		const isCompact = query.includes('1060px') && query.includes('1439.98px');
		if (isRail) return mode === 'rail';
		if (isCompact) return mode === 'rail' || mode === '200';
		return false;
	};
	const getEntry = (query: string) => {
		let entry = mqs.get(query);
		if (!entry) {
			const listeners = new Set<() => void>();
			const obj: Record<string, unknown> = {
				matches: matchesQuery(query),
				media: query,
				onchange: null,
				addEventListener: (_type: string, cb: () => void) => listeners.add(cb),
				removeEventListener: (_type: string, cb: () => void) => listeners.delete(cb),
				addListener: (cb: () => void) => listeners.add(cb),
				removeListener: (cb: () => void) => listeners.delete(cb),
				dispatchEvent: () => true
			};
			entry = { listeners, obj };
			mqs.set(query, entry);
		}
		return entry;
	};
	const fn = ((query: string) => getEntry(query).obj) as unknown as typeof window.matchMedia;
	Object.defineProperty(window, 'matchMedia', { writable: true, configurable: true, value: fn });
	return {
		setRail(next: boolean) {
			this.setMode(next ? 'rail' : 'full');
		},
		setMode(next: 'rail' | '200' | 'full') {
			mode = next;
			for (const entry of mqs.values()) {
				const q = String(entry.obj.media);
				(entry.obj as { matches: boolean }).matches = matchesQuery(q);
				for (const cb of entry.listeners) cb();
			}
		}
	};
}

async function settle() {
	for (let i = 0; i < 10; i++) {
		await Promise.resolve();
		await tick();
	}
	flushSync();
	await tick();
}

function findRow(text: string): HTMLButtonElement {
	const btn = [...document.querySelectorAll<HTMLButtonElement>('button.r')].find((b) =>
		b.textContent?.includes(text)
	);
	if (!btn) throw new Error(`Строка не найдена: ${text}`);
	return btn;
}

describe('StreetLayout: лестница на ступени рейла 76 (план 89)', () => {
	let target: HTMLDivElement;
	let instance: Record<string, unknown> | undefined;
	let mm: ReturnType<typeof installRailMatchMedia>;

	beforeEach(() => {
		localStorage.clear();
		navHooks.before.length = 0;
		navHooks.after.length = 0;
		vi.clearAllMocks();
		mm = installRailMatchMedia(true);
		target = document.createElement('div');
		document.body.append(target);
	});

	afterEach(async () => {
		if (instance) await unmount(instance);
		instance = undefined;
		target?.remove();
		document
			.querySelectorAll('.rail-circle-pop, .rail-menu-pop, .rail-banners-pop')
			.forEach((el) => el.remove());
	});

	async function mountStreet() {
		instance = mount(StreetLayout, {
			target,
			props: { selectedId: 'c1', hideSearch: true }
		}) as Record<string, unknown>;
		await settle();
		expect(document.querySelectorAll('button.r').length).toBeGreaterThanOrEqual(2);
	}

	it('наведение открывает карточку круга порталом в body, фокус с клавиатуры — тоже, уход и Esc закрывают', async () => {
		await mountStreet();
		const row = findRow('Большой семейный круг');

		row.dispatchEvent(new MouseEvent('mouseenter'));
		await settle();
		const pop = document.body.querySelector('.rail-circle-pop');
		expect(pop).toBeTruthy();
		expect(pop?.textContent).toContain('Большой семейный круг');
		expect(pop?.textContent).toContain('Семья');

		// Карточка закреплённого круга показывает метку «Закреплён».
		row.dispatchEvent(new MouseEvent('mouseleave'));
		await settle();
		const pinRow = findRow('Родители');
		pinRow.dispatchEvent(new MouseEvent('mouseenter'));
		await settle();
		expect(
			document.body.querySelector('.rail-circle-pop-g')?.textContent?.replace(/\s+/g, ' ').trim()
		).toContain('Закреплён');
		pinRow.dispatchEvent(new MouseEvent('mouseleave'));
		await settle();

		row.dispatchEvent(new MouseEvent('mouseleave'));
		await settle();
		expect(document.body.querySelector('.rail-circle-pop')).toBeNull();

		// Клавиатурный фокус (:focus-visible) открывает карточку, blur — закрывает.
		const origMatches = row.matches.bind(row);
		vi.spyOn(row, 'matches').mockImplementation((sel: string) =>
			sel === ':focus-visible' ? true : origMatches(sel)
		);
		row.dispatchEvent(new FocusEvent('focus'));
		await settle();
		expect(document.body.querySelector('.rail-circle-pop')).toBeTruthy();
		row.dispatchEvent(new FocusEvent('blur'));
		await settle();
		expect(document.body.querySelector('.rail-circle-pop')).toBeNull();

		// Esc при открытой карточке закрывает её.
		row.dispatchEvent(new MouseEvent('mouseenter'));
		await settle();
		expect(document.body.querySelector('.rail-circle-pop')).toBeTruthy();
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
		await settle();
		expect(document.body.querySelector('.rail-circle-pop')).toBeNull();
	});

	it('меню строки на рейле открывается штатной карточкой в .rail-menu-pop, а строка в рейле не сжимается', async () => {
		await mountStreet();
		const row = findRow('Большой семейный круг');

		row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
		await new Promise((r) => setTimeout(r, 560));
		row.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
		await settle();

		const menu = document.body.querySelector('.rail-menu-pop');
		expect(menu).toBeTruthy();
		// Упрощённое меню: однострочный заголовок и пункты в стиле fab-menu-item, без карточки строки.
		expect(menu?.querySelector('.rail-menu-title')?.textContent?.trim()).toBe(
			'Большой семейный круг'
		);
		expect(menu?.querySelector('.circle-row-card')).toBeNull();
		const actions = [...menu!.querySelectorAll('.fab-menu-item')].map((b) => b.textContent?.trim());
		expect(actions).toEqual(['Закрепить', 'В группу…', 'Убрать из группы']);
		// Строка внутри колонки осталась обычной строкой, а не карточкой меню.
		expect(findRow('Большой семейный круг').closest('.circle-row-card')).toBeNull();

		// Клик по действию в меню применяет закрепление и закрывает плавающее меню.
		const pinBtn = [...menu!.querySelectorAll<HTMLButtonElement>('.fab-menu-item')].find(
			(b) => b.textContent?.trim() === 'Закрепить'
		);
		pinBtn?.click();
		await settle();
		expect(document.body.querySelector('.rail-menu-pop')).toBeNull();
	}, 10000);

	it('плашка «Оплата» открывает панель полных баннеров по клику/тапу и закрывается вне её, повторным кликом и Esc', async () => {
		await mountStreet();
		const flag = document.querySelector<HTMLButtonElement>('.rail-banner-flag.money');
		expect(flag).toBeTruthy();

		flag!.click();
		await settle();
		const pop = document.body.querySelector('.rail-banners-pop');
		expect(pop).toBeTruthy();
		expect(pop?.querySelector('.pay-reminder')).toBeTruthy();
		// Одновременные reminder и donate доступны в панели денежных баннеров.
		expect(pop?.querySelector('.pay-banner')).toBeTruthy();
		expect(flag!.getAttribute('aria-expanded')).toBe('true');

		// Касание вне панели и плашек закрывает её.
		document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
		await settle();
		expect(document.body.querySelector('.rail-banners-pop')).toBeNull();

		// Повторный клик открывает, второй клик по плашке закрывает.
		flag!.click();
		await settle();
		expect(document.body.querySelector('.rail-banners-pop')).toBeTruthy();
		flag!.click();
		await settle();
		expect(document.body.querySelector('.rail-banners-pop')).toBeNull();

		// Esc тоже закрывает закреплённую панель.
		flag!.click();
		await settle();
		expect(document.body.querySelector('.rail-banners-pop')).toBeTruthy();
		window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
		await settle();
		expect(document.body.querySelector('.rail-banners-pop')).toBeNull();
	});

	it('«В группу…» открывает однострочный список групп и кладёт круг в выбранную группу (рейл и 200)', async () => {
		const { listStreetOps } = await import('$lib/idb/db');
		await mountStreet();

		// Открываем меню долгим нажатием по кругу вне группы («Дача и соседи»).
		const row = findRow('Дача и соседи');
		row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
		await new Promise((r) => setTimeout(r, 560));
		row.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
		await settle();

		let items = [...document.querySelectorAll<HTMLButtonElement>('.rail-menu-pop .fab-menu-item')];
		expect(items.map((b) => b.textContent?.trim())).toEqual(['Закрепить', 'В группу…']);
		items.find((b) => b.textContent?.trim() === 'В группу…')!.click();
		await settle();

		items = [...document.querySelectorAll<HTMLButtonElement>('.rail-menu-groups .fab-menu-item')];
		expect(items.map((b) => b.textContent?.trim())).toEqual(['Семья']);
		expect(document.querySelector('.rail-menu-title')?.textContent?.trim()).toBe(
			'Дача и соседи — в группу'
		);
		items[0].click();
		await settle();

		expect(document.body.querySelector('.rail-menu-pop')).toBeNull();
		const ops = await listStreetOps();
		expect(
			ops.some((op) => op.op === 'group' && op.circle_id === 'c2' && op.name === 'Семья')
		).toBe(true);

		// На ступени 200 меню открывается тем же плавающим списком, а не карточкой внутри колонки.
		mm.setMode('200');
		await settle();
		const row2 = findRow('Дача и соседи');
		row2.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
		await new Promise((r) => setTimeout(r, 560));
		row2.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
		await settle();
		expect(document.body.querySelector('.rail-menu-pop')).toBeTruthy();
		expect(document.querySelector('.rail-menu-pop .fab-menu-item')?.textContent?.trim()).toBe(
			'Закрепить'
		);
		expect(findRow('Дача и соседи').closest('.circle-row-card')).toBeNull();
	}, 10000);

	it('уход ширины из диапазона рейла закрывает карточку и панель, а на другой ступени наведение их не открывает', async () => {
		await mountStreet();
		findRow('Большой семейный круг').dispatchEvent(new MouseEvent('mouseenter'));
		await settle();
		expect(document.body.querySelector('.rail-circle-pop')).toBeTruthy();

		mm.setRail(false);
		await settle();
		expect(document.body.querySelector('.rail-circle-pop')).toBeNull();

		findRow('Большой семейный круг').dispatchEvent(new MouseEvent('mouseenter'));
		await settle();
		expect(document.body.querySelector('.rail-circle-pop')).toBeNull();

		// Клик по строке круга на рейле работает штатно (ведёт в круг).
		mm.setRail(true);
		await settle();
		findRow('Большой семейный круг').click();
		await settle();
		expect(vi.mocked(goto)).toHaveBeenCalled();
	});
});

describe('StreetLayout: прокрутка при возврате «Назад» (C261, §21)', () => {
	const mounted: Array<{ comp: Record<string, unknown>; target: HTMLDivElement }> = [];

	beforeEach(() => {
		localStorage.clear();
		navHooks.before.length = 0;
		navHooks.after.length = 0;
		installRailMatchMedia(false);
	});

	afterEach(async () => {
		for (const item of mounted.splice(0).reverse()) {
			await unmount(item.comp);
			item.target.remove();
		}
		navHooks.before.length = 0;
		navHooks.after.length = 0;
	});

	async function mountStreet() {
		const target = document.createElement('div');
		document.body.append(target);
		const comp = mount(StreetLayout, { target }) as Record<string, unknown>;
		const item = { comp, target };
		mounted.push(item);
		await settle();
		const body = target.querySelector<HTMLElement>('.shell-body');
		expect(body).toBeTruthy();
		return body!;
	}

	async function leaveStreet(body: HTMLElement, top: number, search = '') {
		body.scrollTop = top;
		navHooks.before.forEach((cb) =>
			cb({
				type: 'goto',
				from: { url: new URL(`http://localhost/circles${search}`) },
				to: { url: new URL('http://localhost/circles/c1') },
				delta: 1,
				cancel() {}
			})
		);
		const current = mounted.pop()!;
		await unmount(current.comp);
		current.target.remove();
		// Следующая навигация придёт уже от нового экземпляра улицы.
		navHooks.before.length = 0;
		navHooks.after.length = 0;
	}

	async function backToStreet(search = '', type = 'popstate') {
		const body = await mountStreet();
		navHooks.after.forEach((cb) =>
			cb({
				type,
				from: { url: new URL('http://localhost/circles/c1') },
				to: { url: new URL(`http://localhost/circles${search}`) },
				delta: -1,
				cancel() {}
			})
		);
		return body;
	}

	it('улица → круг → системная Назад возвращает прежний scrollTop .shell-body к первому кадру', async () => {
		const first = await mountStreet();
		await leaveStreet(first, 537, '?c261=1');

		const restored = await backToStreet('?c261=1');
		expect(restored).not.toBe(first);
		expect(restored.scrollTop).toBe(537);
	});

	it('шаг назад с подъёмом через goto (например wynd:android-back → navigateBack → gotoUp) возвращает прежний scrollTop', async () => {
		const first = await mountStreet();
		await leaveStreet(first, 611, '?c261=2');

		const back = await backToStreet('?c261=2', 'goto');
		expect(back.scrollTop).toBe(611);
	});

	it('прямой переход вперёд на улицу по ссылке (link) не восстанавливает старую прокрутку', async () => {
		const first = await mountStreet();
		await leaveStreet(first, 611, '?c261=2');

		const fresh = await backToStreet('?c261=2', 'link');
		expect(fresh.scrollTop).toBe(0);
	});

	it('popstate на маршрут круга не трогает прокрутку открытого списка', async () => {
		const first = await mountStreet();
		await leaveStreet(first, 490, '?c261=3');

		const inCircle = await mountStreet();
		navHooks.after.forEach((cb) =>
			cb({
				type: 'popstate',
				from: { url: new URL('http://localhost/circles/c2') },
				to: { url: new URL('http://localhost/circles/c1') },
				delta: -1,
				cancel() {}
			})
		);
		expect(inCircle.scrollTop).toBe(0);
	});

	it('уход с улицы на верхушке (scrollTop = 0) забывает прежнюю позицию', async () => {
		const first = await mountStreet();
		await leaveStreet(first, 823, '?c261=4');
		const second = await backToStreet('?c261=4');
		expect(second.scrollTop).toBe(823);

		// Пользователь дошёл наверх и снова ушёл в круг — старое место не всплывает.
		await leaveStreet(second, 0, '?c261=4');
		const third = await backToStreet('?c261=4');
		expect(third.scrollTop).toBe(0);
	});
});

describe('StreetLayout: пустая улица на рейле 76 px (C267)', () => {
	it('compactEmpty оставляет иконки действий и «+», а факты и сессию отдаёт каркасу', async () => {
		const { loadStreet, loadStreetCached } = await import('$lib/circles/circles');
		const emptyData = { circles: [], groups: [] } as unknown as Awaited<
			ReturnType<typeof loadStreet>
		>;
		vi.mocked(loadStreetCached).mockResolvedValueOnce(emptyData);
		vi.mocked(loadStreet).mockResolvedValue(emptyData);
		const seen: Array<{ empty: boolean; facts: number; email?: string }> = [];
		const target = document.createElement('div');
		document.body.append(target);
		const instance = mount(StreetLayout, {
			target,
			props: {
				hideSearch: true,
				compactEmpty: true,
				onemptychange: (empty, info) => {
					seen.push({ empty, facts: info?.facts.length ?? 0, email: info?.session?.email });
				}
			}
		});
		for (let i = 0; i < 20 && !target.querySelector('.rail-empty-actions'); i++) {
			await new Promise((r) => setTimeout(r, 20));
			await tick();
		}
		flushSync();
		expect(target.querySelector('.rail-empty-actions')).not.toBeNull();
		expect(target.querySelector('button[aria-label="Настройки"]')).not.toBeNull();
		expect(target.querySelector('button[aria-label="У меня есть приглашение"]')).not.toBeNull();
		expect(target.querySelector('.empty-state')).toBeNull();
		expect(target.querySelector('.fab')).not.toBeNull();
		const last = seen.at(-1);
		expect(last?.empty).toBe(true);
		expect(last?.facts).toBe(5);
		expect(last?.email).toBe('anya@example.org');
		unmount(instance);
		target.remove();
	});
});
