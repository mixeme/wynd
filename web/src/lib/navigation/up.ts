import type { ReadonlyURL } from '$app/state';
import { goto, pushState } from '$app/navigation';
import { splitLayout } from '$lib/session/layout.svelte';

/**
 * «Назад» — на уровень вверх (план 46, C13), и в шапке, и системной кнопкой.
 *
 * Экран сам знает родителя и передаёт его в `goUp`. Если прошлая запись
 * истории и есть родитель — шаг назад по истории (прокрутка родителя на
 * месте). Иначе — переход к родителю с заменой записи, чтобы история не
 * копила экраны, с которых ушли вверх.
 *
 * Системная «Назад» (жест Android, кнопка браузера) идёт по истории — на
 * прошлый экран, а не на родителя. Поэтому её шаг назад перехватываем и
 * зовём тот же обработчик, что у стрелки в шапке (`setBackHandler`).
 *
 * Одно правило цели (владелец, 05.12 — системная переделка вместо точечных
 * C216/C217): «Назад» ведёт на **источник** текущего экрана или на живого
 * предка, а не на любую запись позади. Экран, пройденный «вперёд» и
 * оставленный позади подъёмом с заменой записи (форма после «Сохранить»,
 * открытый раздел), не переоткрывается никогда: записи-потомки помечаются
 * мёртвыми, и системный шаг на них перехватывается. Разные пути попадания на
 * экран (поиск, лента, пуш) дают разный источник — его помнит сама запись.
 */

// Индекс записи истории у SvelteKit → путь с запросом. Живёт в sessionStorage:
// после перезагрузки вкладки история браузера та же.
const STORE = 'wynd:history';
// Для приглашения с другой страницы у предыдущей записи нет пути Wynd.
interface HistoryEntry {
	path: string;
	/** Позади настоящий прошлый документ (вход по внешней ссылке). */
	previousDocument?: true;
	/** Запись истории, с которой этот экран открыт («откуда пришли»). */
	from?: number;
	/** Съеденный след: экран, пройденный «вперёд» и оставленный подъёмом вверх. */
	dead?: true;
}
let entries = new Map<number, HistoryEntry>();
try {
	// Старые значения были строкой или объектом с одним флагом — нормализуем
	// на чтении, на записи всегда полный объект.
	for (const [index, value] of new Map<number, unknown>(
		JSON.parse(sessionStorage.getItem(STORE) ?? '[]')
	)) {
		if (typeof value === 'string') entries.set(index, { path: value });
		else if (
			value &&
			typeof value === 'object' &&
			typeof (value as { path?: unknown }).path === 'string'
		)
			entries.set(index, value as HistoryEntry);
	}
} catch {
	/* нет хранилища — живём в памяти */
}

function save() {
	// Память держит столько же записей, сколько хранилище: долгая сессия не
	// копит карту без предела, а поиск цели «Назад» смотрит только недавнее.
	// Режем по индексам, не по порядку вставки: возврат по popstate
	// пере-вставляет старую запись в конец.
	if (entries.size > 100) {
		const keys = [...entries.keys()].sort((a, b) => a - b).slice(-100);
		entries = new Map(keys.map((k) => [k, entries.get(k) as HistoryEntry]));
	}
	try {
		sessionStorage.setItem(STORE, JSON.stringify([...entries]));
	} catch {
		/* не страшно */
	}
}

/** Сброс карты истории — для тестов: витест держит модуль на весь файл. */
export function resetHistoryMapForTests(): void {
	entries.clear();
	docEntries.clear();
	lastSeenIndex = undefined;
	guardIndex = undefined;
	lastActionBack = false;
}

// SvelteKit 3 (C176, 29.11) переложил все служебные поля записи истории в
// объект `sveltekit:metadata`: historyIndex, navigationIndex, resetIndex,
// state, pageUrl. Прежние версии держали индекс верхним ключом
// `sveltekit:history`. Читаем новый формат первым: после перехода на
// SvelteKit 3 старый ключ не пишется, история перестала запоминаться,
// «Назад» всегда шёл по таблице `upTarget` — из формы смены почты это
// закрывало правую панель до «Выберите раздел» вместо «Серверов» (C193).
// Старый ключ оставлен для страниц, открытых до обновления, и старых
// тестовых стендов.
const HISTORY_METADATA = 'sveltekit:metadata';

function historyIndex(): number | undefined {
	const state = history.state as Record<string, unknown> | null;
	const meta = state?.[HISTORY_METADATA] as { historyIndex?: unknown } | undefined;
	if (typeof meta?.historyIndex === 'number') return meta.historyIndex;
	const legacy = state?.['sveltekit:history'];
	return typeof legacy === 'number' ? legacy : undefined;
}

function key(url: ReadonlyURL): string {
	return url.pathname + url.search;
}

function entryRecord(index: number | undefined): HistoryEntry | undefined {
	if (index === undefined) return undefined;
	return entries.get(index);
}

/**
 * Сколько записей было в окне при загрузке этого документа. Карта путей
 * живёт в sessionStorage и переживает перезапуск или обновление PWA, а
 * история браузера — нет: после обновления в окне может остаться одна
 * запись, тогда как карта помнит прошлые экраны. Без сверки «Назад» звал
 * history.back() в пустоту: ни стрелка в шапке, ни системная кнопка ничего
 * не меняли (C212, 03.12).
 *
 * `history.length` при импорте уже включает текущую загрузку, поэтому
 * записей до неё — `baseLength - 1`.
 */
const baseLength = typeof window === 'undefined' ? 0 : history.length;

/** Индексы записей, созданных этим документом: они в истории точно есть. */
const docEntries = new Set<number>();

/**
 * Существует ли запись истории с этим индексом на самом деле. Запись этого
 * документа есть всегда (мы сами её добавили). Запись прошлого документа
 * доступна, только если позади загрузки осталось достаточно записей:
 * расстояние от текущей не больше `baseLength - 1`.
 */
function canGoBackTo(index: number | undefined): boolean {
	if (index === undefined) return false;
	if (docEntries.has(index)) return true;
	const i = historyIndex();
	if (i === undefined || index >= i) return false;
	return baseLength - 1 >= i - index;
}

function hasPreviousDocument(index: number): boolean {
	return entryRecord(index)?.previousDocument === true;
}

/** Настоящая запись прошлого документа позади этой загрузки (C110). */
function fromPreviousDocument(openingInvite: boolean): boolean {
	return (
		openingInvite &&
		history.length > 1 &&
		(performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)
			?.type === 'navigate'
	);
}

/** Строгий предок на границе сегмента: `/circles/x` — предок `/circles/x/days`. */
function isStrictAncestorPath(ancestor: string, path: string): boolean {
	const a = barePath(ancestor);
	const p = barePath(path);
	if (a === p) return false;
	if (a === '/') return true;
	return p.startsWith(`${a}/`);
}

/**
 * Лента круга с запросом — тот же экран, а не другой: `?post=` прокручивает к
 * записи и подсвечивает её, `?reactions=` открывает лист поверх, `?dayPrompt=`
 * — подсказку дня. «В ленте» в шапке обсуждения заменяет запись обсуждения
 * лентой с `?post=`, и повтор связки «Запись → Обсуждение → В ленте» копил в
 * истории копии ленты: шаг между ними менял только адрес, нажатие «Назад»
 * было немым, а до улочки приходилось жать несколько раз (07.12). Поэтому
 * записи ленты с запросом и без — один экран: шаг на такую запись «Назад» не
 * делает, цель ищется дальше. Другие адреса с запросом (поиск, шлюз
 * «Доступ закрыт») остаются разными экранами.
 */
const FEED_ROUTE = /^\/circles\/[^/]+$/;

function isSameScreen(a: string, b: string): boolean {
	const path = barePath(a);
	return path === barePath(b) && FEED_ROUTE.test(path);
}
/**
 * Экран `child` — потомок `parent` по таблице родителей UP_RULES: поднимаясь
 * по таблице с `child`, мы доходим до `parent`. «Назад» не ведёт на такой экран,
 * когда он стоит позади текущего: мы уже выше него.
 */
function isDescendantByTable(child: string, parent: string): boolean {
	// Один и тот же экран — не «вниз», это уже отсечено проверкой равенства.
	if (barePath(child) === barePath(parent)) return false;
	const target = barePath(parent);
	let cur = barePath(child);
	for (let depth = 0; depth < 12 && cur !== '/' && cur !== target; depth++) {
		const up = barePath(upTarget(new URL(cur, 'http://w')));
		if (up === cur) return false;
		cur = up;
	}
	return cur === target;
}

/** Корневой макет зовёт после каждого перехода, включая вход по ссылке. */
export function recordEntry(url: ReadonlyURL, openingInvite = false): void {
	const i = historyIndex();
	if (i === undefined) return;
	const existing = entryRecord(i);
	docEntries.add(i);
	entries.set(i, {
		path: key(url),
		...(fromPreviousDocument(openingInvite) || existing?.previousDocument
			? { previousDocument: true }
			: {}),
		...(existing?.from !== undefined ? { from: existing.from } : {})
	});
	save();
}

// Индекс записи, с которой ушёл последний переход; обновляет recordArrival.
let lastSeenIndex: number | undefined;

/**
 * Прибытие на экран после перехода корневого макета. От `recordEntry`
 * отличается тем, что помнит, **откуда** экран открыт: новая запись получает
 * `from` — индекс экрана, с которого ушли. Подъём с заменой записи
 * (сохранение формы, закрытие панели) источник сбрасывает: путь стал выше
 * прежнего, и «Назад» с него не вернётся на пройденную форму (C217).
 */
export function recordArrival(
	url: ReadonlyURL,
	type: 'enter' | 'link' | 'goto' | 'form' | 'popstate',
	opts: { openingInvite?: boolean; previousPath?: string } = {}
): void {
	const i = historyIndex();
	if (i === undefined) return;
	const prevIndex = lastSeenIndex;
	lastSeenIndex = i;
	const existing = entryRecord(i);
	let from = existing?.from;
	if ((type === 'link' || type === 'goto' || type === 'form') && prevIndex !== undefined) {
		if (i > prevIndex) {
			// Новая запись: экран открыт с того, что было текущим. Разные пути
			// попадания (поиск, лента, меню) дают разный источник.
			from = prevIndex;
		} else if (
			i === prevIndex &&
			opts.previousPath &&
			isStrictAncestorPath(url.pathname, opts.previousPath)
		) {
			from = undefined;
		}
	}
	docEntries.add(i);
	entries.set(i, {
		path: key(url),
		...(fromPreviousDocument(opts.openingInvite === true) || existing?.previousDocument
			? { previousDocument: true }
			: {}),
		...(from !== undefined ? { from } : {})
	});

	/**
	 * Замена записи landing на тот же экран: копии того же экрана позади —
	 * мёртвый след, шаг «Назад» на них не ведёт, цель ищется дальше.
	 * Только replaceState (i === prevIndex): новый переход добавляет
	 * запись, а не замещает.
	 */
	if (type === 'goto' && prevIndex !== undefined && i === prevIndex) {
		for (const [j, entry] of entries) {
			if (j >= i || entry.dead || entry.previousDocument) continue;
			if (isSameScreen(entry.path, key(url))) {
				entries.set(j, { ...entry, dead: true });
			}
		}
	}

	save();
}

/** Экран, откуда пришли на текущую запись истории (приём записи, план 46, C13). */
export function previousEntry(): string | undefined {
	const i = historyIndex();
	const entry = entryRecord(i !== undefined ? i - 1 : undefined);
	return entry?.path;
}

/** Запись истории по индексу — нужна, чтобы перескочить список разделов. */
function entryAt(index: number | undefined): string | undefined {
	return entryRecord(index)?.path;
}

/**
 * Верхний раздел общих настроек. Вложенные экраны «Серверов» сюда не входят:
 * у них свой родитель (`/settings/servers`), и «Назад» у них обычный.
 */
const SETTINGS_SECTION = /^\/settings\/(?:servers|app|news)$/;

/**
 * Широкое окно: список разделов — постоянная левая колонка. Шаг из раздела в
 * `/settings` здесь ничего не открывает, а гасит правую панель, поэтому
 * «Назад» идёт мимо списка — туда, откуда в настройки пришли. На телефоне
 * списка на экране нет, и шаг к нему остаётся верным.
 */
function settingsSectionInSplit(url: URL): boolean {
	return splitLayout() && SETTINGS_SECTION.test(barePath(url));
}

// Шаг назад сделал сам goUp — его не перехватываем.
let ownBack = false;

// Последнее действие было «назад» (план 82, 16.12): анимация перехода на
// узкой раскладке сдвигает экраны в сторону истории. Ставят его и шаг по
// истории (popstate), и подъём с заменой записи (gotoUp) — второй по
// nav.type выглядит как обычный переход, поэтому отметка отдельная.
// Читает и сбрасывает корневой макет в onNavigate.
let lastActionBack = false;

/** Следующий переход — «назад» (шаг по истории или подъём вверх). */
export function markBack(): void {
	lastActionBack = true;
}

/** Был ли последний переход «назад»; чтение сбрасывает отметку. */
export function consumeBackMark(): boolean {
	const was = lastActionBack;
	lastActionBack = false;
	return was;
}

/**
 * Родитель по адресу — одна таблица на всё приложение. Экраны больше не
 * передают своего родителя: иначе каждый новый экран — новая забытая строка,
 * и «Назад» уезжает не туда (C89). Таблица покрыта тестом: на каждый маршрут
 * в `web/src/routes` находится правило, новый маршрут без правила ломает тест.
 */
const UP_RULES: Array<[RegExp, string]> = [
	// Запись и её альбом.
	[/^\/circles\/([^/]+)\/posts\/([^/]+)\/album$/, '/circles/$1/posts/$2'],
	[/^\/circles\/([^/]+)\/posts\/([^/]+)$/, '/circles/$1'],
	// День и альбом дня.
	[/^\/circles\/([^/]+)\/days\/([^/]+)\/album$/, '/circles/$1/days/$2'],
	[/^\/circles\/([^/]+)\/days\/([^/]+)$/, '/circles/$1/days'],
	[/^\/circles\/([^/]+)\/days$/, '/circles/$1'],
	// Квота, архив, отделение, перенос — из настроек круга.
	[/^\/circles\/([^/]+)\/quota$/, '/circles/$1/settings'],
	[/^\/circles\/([^/]+)\/quota\/[^/]+$/, '/circles/$1/quota'],
	[/^\/circles\/([^/]+)\/archive$/, '/circles/$1/settings'],
	[/^\/circles\/([^/]+)\/split$/, '/circles/$1/settings'],
	[/^\/circles\/([^/]+)\/move$/, '/circles/$1/settings'],
	// Настройки круга и их разделы.
	[/^\/circles\/([^/]+)\/settings\/([^/]+)(\/[^/]+)*$/, '/circles/$1/settings'],
	[/^\/circles\/([^/]+)\/settings$/, '/circles/$1'],
	// Экраны круга.
	[/^\/circles\/([^/]+)\/(grid|map|responses|search)$/, '/circles/$1'],
	[/^\/circles\/([^/]+)\/compose$/, '/circles/$1'],
	[/^\/circles\/([^/]+)\/arrived$/, '/circles/$1/join'],
	[/^\/circles\/([^/]+)\/join$/, '/circles/$1'],
	[/^\/circles\/([^/]+)$/, '/circles'],
	// Новый круг — шаги формы.
	[/^\/circles\/new\/(you|server)$/, '/circles/new'],
	[/^\/circles\/new$/, '/circles'],
	[/^\/circles$/, '/'],
	// Вокруг клиента.
	[/^\/share$/, '/circles'],
	[/^\/search$/, '/circles'],
	[/^\/settings\/app\/interface$/, '/settings/app'],
	// Вложенные экраны «Серверов» (пароль/код почты, подключение устройства,
	// сессии, уход, приём круга) поднимаются на сам раздел, а не закрывают
	// правую панель до пустого `/settings`. Правило о разделе ниже остаётся
	// для самого `/settings/servers`: из него «Назад» закрывает панель —
	// так и задумано в плане 76. Порядок важен: частные строки выше общей.
	[/^\/settings\/servers\/email\/code$/, '/settings/servers/email'],
	[/^\/settings\/servers\/email$/, '/settings/servers'],
	[/^\/settings\/servers\/accept\/move$/, '/settings/servers/accept'],
	[/^\/settings\/servers\/(accept|connect|sessions|leave)$/, '/settings/servers'],
	[/^\/settings\/(servers|app|news)(\/[^/]+)*$/, '/settings'],
	[/^\/settings$/, '/circles'],
	[/^\/pay\/(extend|help)$/, '/pay'],
	[/^\/pay$/, '/settings'],
	[/^\/archive\/busy$/, '/circles'],
	[/^\/admin\/([^/]+)(\/[^/]+)*$/, '/admin'],
	[/^\/admin$/, '/'],
	// Вход, приглашения, вход на сервер, сканер, перенос по ссылке.
	[/^\/(invite|join|move|auth)(\/[^/]+)*$/, '/'],
	// Служебные экраны разработки.
	[/^\/dev\//, '/circles'],
	[/^\/$/, '/']
];

/** Родитель экрана по его адресу: `/circles/x/days/y` → `/circles/x/days`. */
export function upTarget(url: ReadonlyURL): string {
	const path = url.pathname.replace(/\/+$/, '') || '/';
	for (const [re, parent] of UP_RULES) {
		const m = path.match(re);
		if (m) return parent.replace(/\$(\d)/g, (_, n) => m[Number(n)] ?? '');
	}
	return '/circles';
}

/** Улочка — дом вошедшего приложения: выше неё только экран входа. */
const HOME = '/circles';

function barePath(target: ReadonlyURL | string): string {
	const path = typeof target === 'string' ? target.split(/[?#]/)[0] : target.pathname;
	return path.replace(/\/+$/, '') || '/';
}

/**
 * «Назад» с улочки к экрану входа — петля, а не возврат (C154). Запись `/`
 * остаётся в истории от запуска: экран входа увёл вошедшего на улочку. Но `/`
 * при сохранённом входе снова уводит на `/circles`, и человек видит мигание
 * загрузки. Выше улочки экранов нет, поэтому такой шаг не делаем. Назад на
 * настоящий прошлый экран (настройки, поиск, «Доступ закрыт» с `?closed=`) идёт
 * как раньше. Запись-копия улицы (armEntryGuard) — тот же адрес с тем же
 * поиском, её тоже пропускаем.
 *
 * В нативной оболочке Android этот же разбор значит больше: шаг назад с улочки
 * увёл бы из приложения, и там «Назад» закрывает его (C158,
 * androidBackClosesApp).
 */
export function blockedHomeBack(from: URL, to?: URL | string): boolean {
	if (barePath(from) !== HOME) return false;
	if (to === undefined) return true;
	// Улица — дом: шаг с неё не ведёт на другие экраны (см. streetStays).
	// Исключение — шлюз «Доступ закрыт» (/circles?closed=): с него шаг на чистую
	// улицу идёт, как и прежде.
	if (!from.search) return true;
	const target = typeof to === 'string' ? new URL(to, location.origin) : to;
	if (barePath(target) === '/') return true;
	return target.pathname === from.pathname && target.search === from.search;
}

/**
 * Годится ли запись `j` позади как цель «Назад» с текущего экрана: не копия
 * текущего адреса, не мёртвый след, не потомок текущего пути (экран,
 * пройденный «вперёд» и оставленный подъёмом вверх), не шаг к входу с улочки
 * — и запись есть в самой истории, а не только в карте (C212).
 */
function stepAllowed(j: number, url: URL, here: string): boolean {
	const entry = entryRecord(j);
	if (!entry) return false;
	if (entry.path === here || isSameScreen(entry.path, here)) return false;
	if (entry.dead) return false;
	// Потомок текущего пути: мы уже выше него — «Назад» туда не возвращается.
	if (isStrictAncestorPath(here, entry.path)) return false;
	// «Назад» не ходит вниз по дереву адресов: экран, который поднимается на
	// текущий (его родитель по таблице — текущий экран), не цель, даже если
	// запись истории оказалась позади. Закрывает циклы «экран -> родитель -> экран»
	// (например, /app, открытый с улицы), а не только потомков по адресу.
	if (isDescendantByTable(entry.path, here)) return false;
	if (blockedHomeBack(url, entry.path)) return false;
	return canGoBackTo(j);
}

// Глубина поиска ограничена картой: она хранит последние сто записей.
const SEARCH_DEPTH = 200;

/**
 * Цель «Назад» — живая запись позади: сначала источник текущего экрана
 * (`from`, помнит путь попадания — поиск, лента, пуш), затем ближайшая
 * запись позади (прошлый экран или предок). Потомки текущего пути и
 * съеденный след пропускаются: переоткрыть пройденное «Назад» не может.
 */
function behindTarget(i: number | undefined, url: URL, here: string): number | undefined {
	if (i === undefined) return undefined;
	const from = entryRecord(i)?.from;
	if (from !== undefined && from < i && stepAllowed(from, url, here)) return from;
	for (let j = i - 1; j >= 0 && j >= i - SEARCH_DEPTH; j--) {
		if (stepAllowed(j, url, here)) return j;
	}
	return undefined;
}

/**
 * Шаг по истории к записи позади: на соседнюю — `history.back()`, через
 * след — переход с заменой записи. `history.go(-n)` через несколько записей
 * ненадёжен: нативная история WebView после перехода вперёд обрезается
 * (forward-хвост), SvelteKit-индексы карты оказываются длиннее реальной
 * истории, и шаг уходил в пустоту немым нажатием (C223). Замена записи всегда
 * доводит до цели и сохраняет правило «пройденное не переоткрывается».
 */
function stepBack(i: number, target: number): Promise<void> {
	markBack();
	const dist = i - target;
	if (dist <= 0) return Promise.resolve();
	if (dist === 1) {
		ownBack = true;
		history.back();
		return Promise.resolve();
	}
	const path = entryAt(target);
	if (path) return gotoUp(path);
	ownBack = true;
	history.go(-dist);
	return Promise.resolve();
}

/**
 * Подняться с заменой записи: пометить позади записи-потомки нового пути
 * мёртвыми. После подъёма они остаются в истории браузера, но шаг «Назад» на
 * них перехватывается (`interceptHistoryBack`) и поднимает дальше, — форма,
 * закрытая «Сохранить», не переоткрывается.
 */
async function gotoUp(parent: string): Promise<void> {
	markBack();
	const i = historyIndex();
	if (i !== undefined) {
		let changed = false;
		for (const [j, entry] of entries) {
			if (j >= i || entry.dead || entry.previousDocument) continue;
			if (isStrictAncestorPath(parent, entry.path)) {
				entries.set(j, { ...entry, dead: true });
				changed = true;
			}
		}
		if (changed) save();
	}
	return goto(parent, { replaceState: true });
}

/**
 * «Назад» — одно правило на всё приложение (C89; переделка 05.12): на экран-
 * источник текущего экрана или на ближайшего живого предка; если позади
 * ничего живого нет — на родителя из таблицы с заменой записи. Шаг по
 * истории делается только к записи, которая в ней существует (`canGoBackTo`,
 * C212), и никогда — на потомка текущего пути: экраны, пройденные «вперёд»,
 * «Назад» не переоткрывает (C216, C217).
 */
export function navigateBack(): Promise<void> {
	// Сверху что-то открыто — закрываем его, экран остаётся.
	if (dismissOverlay()) return Promise.resolve();
	const url = new URL(location.href);
	const here = key(url);
	const i = historyIndex();
	if (i !== undefined && hasPreviousDocument(i)) {
		// Флаг ставится при загрузке только тогда, когда позади была история
		// (`history.length > 1`) — запись заведомо есть.
		history.back();
		return Promise.resolve();
	}
	// Широкое окно: `/settings` — это постоянный список разделов слева, и
	// шаг в пустую правую панель человек читает как «закрылось, а не
	// назад» (замечание владельца 01.12). Из раздела идём на запись,
	// которая стоит перед списком: туда, откуда пришли в настройки.
	const prev = previousEntry();
	if (settingsSectionInSplit(url) && prev && barePath(prev) === '/settings') {
		const before = entryAt(i !== undefined ? i - 2 : undefined);
		if (
			i !== undefined &&
			before &&
			barePath(before) !== '/settings' &&
			!blockedHomeBack(url, before) &&
			canGoBackTo(i - 2)
		) {
			return stepBack(i, i - 2);
		}
		// Записи перед списком нет — выходим из настроек на улицу.
		return goto(upTarget(new URL('/settings', location.origin)), { replaceState: true });
	}
	if (i !== undefined) {
		const target = behindTarget(i, url, here);
		if (target !== undefined) return stepBack(i, target);
	}
	const parent = upTarget(url);
	if (key(new URL(parent, location.origin)) === here) return Promise.resolve();
	if (blockedHomeBack(url, parent)) return Promise.resolve();
	// Прямой заход в раздел настроек на широком окне: позади записи нет, и
	// родитель `/settings` показал бы пустую правую панель. Выходим на улицу —
	// так же, как «Назад» из самого списка разделов.
	if (settingsSectionInSplit(url) && barePath(parent) === '/settings') {
		return goto(upTarget(new URL('/settings', location.origin)), { replaceState: true });
	}
	return gotoUp(parent);
}

/**
 * «Назад» в шапке правой панели широкого окна: закрыть панель — шаг на
 * уровень вверх по адресу, а не по истории.
 *
 * Слева постоянный список (разделы настроек, пункты настроек круга), и история
 * помнит ранее открытые пункты: шаг назад по ней возвращал панель к прошлому
 * пункту вместо закрытия (замечание владельца 04.12). Правило одно на все
 * панели с меню слева: `/settings/servers` → `/settings` (пустая панель
 * «Выберите раздел»), `/circles/x/settings/notify` → `/circles/x/settings`,
 * корень настроек круга → сам круг.
 *
 * На телефоне списка рядом нет: там остаётся `navigateBack` — «туда, откуда
 * пришли».
 */
export function closePanel(): Promise<void> {
	// Сверху что-то открыто — закрываем его, панель остаётся.
	if (dismissOverlay()) return Promise.resolve();
	const url = new URL(location.href);
	if (!splitLayout()) return navigateBack();
	const parent = upTarget(url);
	if (key(new URL(parent, location.origin)) === key(url)) return Promise.resolve();
	if (blockedHomeBack(url, parent)) return Promise.resolve();
	// Позади ровно родитель — шаг по истории: прокрутка списка остаётся.
	// Иначе (прямая ссылка, пуш, смена пункта с заменой записи) — переход с
	// заменой, чтобы история не копила пункты меню.
	return goUp(parent);
}

export function goUp(parent: string): Promise<void> {
	const target = key(new URL(parent, location.origin));
	const i = historyIndex();
	if (previousEntry() === target && canGoBackTo(i !== undefined ? i - 1 : undefined)) {
		ownBack = true;
		markBack();
		history.back();
		return Promise.resolve();
	}
	return gotoUp(parent);
}

// Оверлеи поверх экрана (листы, диалоги, просмотр фото): «Назад» — и стрелка
// в шапке, и системная — сперва закрывает верхний. Отдельный стек, а не общий
// с экранами: иначе стрелка не знает, что над экраном что-то открыто.
const overlays: Array<() => void> = [];

/** Оверлей открыт: «Назад» закроет его, а не уйдёт с экрана. */
export function setOverlayCloser(fn: () => void): () => void {
	overlays.push(fn);
	return () => {
		const i = overlays.lastIndexOf(fn);
		if (i >= 0) overlays.splice(i, 1);
	};
}

/** Нативная «Назад» закрывает окно до перехода между документами WebView. */
export function dismissOverlay(): boolean {
	// Снять со стека до вызова: ondismiss может сам позвать navigateBack.
	const closer = overlays.pop();
	if (!closer) return false;
	closer();
	return true;
}

/** Верхний оверлей, если он есть. */
function topOverlay(): (() => void) | undefined {
	return overlays[overlays.length - 1];
}

/**
 * Перед переходом по истории (корневой макет, beforeNavigate). Шаг отменяем,
 * когда сверху открыт оверлей (его и закрываем), когда он ведёт с улочки на
 * экран входа (C154) или когда цель шага — мёртвая запись следа: экран,
 * пройденный «вперёд» и оставленный подъёмом вверх; вместо него поднимаемся
 * сами (`navigateBack`). В остальных случаях шаг идёт своим ходом — «назад
 * туда, откуда пришли» и есть правило (navigateBack). Отменять шаг ради
 * обработчика экрана — гонка с откатом истории: системная «Назад» уезжала на
 * запись дальше (C89).
 */
export function interceptHistoryBack(
	delta: number | undefined,
	from?: URL,
	to?: URL,
	opts?: { hasUAVisualTransition?: boolean }
): boolean {
	// C263 (решение владельца, вариант Б): системный жест «назад» iOS уже показал
	// предпросмотр и сыграл переход к записи истории (`hasUAVisualTransition`).
	// Отменять его (`nav.cancel` → `history.go` обратно) значит устроить рывок
	// назад на улицу и наш второй сдвиг. Пускаем шаг к экрану, который выбрал
	// человек; правило «остаться на улице» (C227) остаётся для программного и
	// кнопочного «Назад» (кнопка в шапке идёт через navigateBack/goUp).
	if (opts?.hasUAVisualTransition) return false;
	if (ownBack) {
		ownBack = false;
		return false;
	}
	if ((delta ?? 0) >= 0) return false;
	const closer = topOverlay();
	if (!closer) {
		// Во время popstate история уже стоит на записи-цели: если она
		// помечена мёртвой, шаг отменяем и поднимаемся сами.
		const target = entryRecord(historyIndex());
		if (target?.dead) {
			addEventListener('popstate', () => setTimeout(() => void navigateBack()), { once: true });
			return true;
		}
		// Шаг между адресами одного экрана (лента с `?post=` и без) — немой:
		// меняется только адрес, экран тот же. Такой шаг отменяем и поднимаемся
		// сами. Это же ловит копии, оставшиеся в карте от прежней версии, где
		// мёртвой пометки ещё не было (07.12).
		if (from && to && isSameScreen(key(to), key(from))) {
			addEventListener('popstate', () => setTimeout(() => void navigateBack()), { once: true });
			return true;
		}
		return Boolean(from && to && blockedHomeBack(from, to));
	}
	addEventListener('popstate', () => setTimeout(closer), { once: true });
	return true;
}

// Позади нет записи (вход по пушу или ссылке, переход вверх с заменой), и
// системная «Назад» закрыла бы приложение. Ставим запись-копию: шаг назад
// с неё — к родителю. Экран регистрирует «Назад» позже входа (ждёт данных),
// поэтому запись ставится при первой регистрации на той же записи истории.
let guardIndex: number | undefined;

export async function armEntryGuard(url: ReadonlyURL): Promise<boolean> {
	const i = historyIndex();
	if (i === undefined) return false;
	// Карта путей могла сохраниться от прошлого документа, а записи в истории
	// уже нет (C212). Тогда копия нужна: иначе системная «Назад» уйдёт в пустоту.
	// Флаг previousDocument — исключение: он и значит «позади настоящий документ».
	if (hasPreviousDocument(i)) return false;
	if (entries.has(i - 1) && canGoBackTo(i - 1)) return false;
	// У экрана входа копия мешала бы: вошедшего он сразу уводит на улицу с
	// заменой записи (C157), а улица ставит свою копию. Иначе замена легла бы
	// на копию входа, а сам вход остался бы позади улицы.
	// /pay тоже заменяет свою запись при отправке или уже ожидающей заявке
	// (C166). Копия оставила бы исходный /pay за заменённой записью.
	if (barePath(url) === '/' || barePath(url) === '/pay') return false;
	// pushState в SvelteKit 3 асинхронный: запись истории появляется только
	// после await. Записать карту раньше нельзя — копия стала бы «фантомной»:
	// в истории WebView она есть, в карте нет, и первое нажатие «Назад»
	// молча съедалось бы ею (C223).
	await pushState('', {});
	guardIndex = historyIndex();
	recordEntry(url);
	return true;
}

/**
 * Позади улицы нет настоящего экрана — шаг назад с неё остаётся на месте.
 * Тот же разбор, что в navigateBack: позади только вход (`/`), запись-копия
 * улицы с тем же адресом или ничего; внешний документ — настоящий шаг.
 */
function streetStays(url: ReadonlyURL): boolean {
	const i = historyIndex();
	// Прошлый документ (вход по внешней ссылке) — настоящий шаг, копии нет.
	if (i === undefined || hasPreviousDocument(i)) return false;
	// Улица — дом приложения: «Назад» с неё не ведёт на экран, с которого пришли,
	// иначе экраны, открытые с улицы, возвращаются один за другим и получается
	// круг. Копия ставится всегда — шаг на неё немой и не уводит с экрана.
	if (barePath(url) !== HOME || url.search) return false;
	return true;
}

/**
 * Системная «Назад» в нативной оболочке Android на улице, за которой нет
 * настоящего экрана: приложение закрывается, как принято на платформе (C158).
 * Возвращает true, только когда шаг действительно увёл бы из приложения, —
 * назад на прошлый экран (настройки, поиск, другой круг) идёт как раньше.
 * Браузера это не касается: страница не может закрыть саму себя, там остаётся
 * запись-копия улицы (C157).
 */
export function androidBackClosesApp(url: ReadonlyURL = new URL(location.href)): boolean {
	if (barePath(url) !== HOME || url.search) return false;
	return streetStays(url);
}

/**
 * Системная «Назад» из нативной оболочки Android (событие `wynd:android-back`).
 *
 * Шаг делает сама страница — тем же правилом, что стрелка в шапке
 * (`navigateBack`): источник перехода, живой предок, подъём с заменой записи.
 * Оболочке отвечаем «разобрано», и она не делает шаг по своей истории WebView.
 * Так «Назад» не зависит от того, что осталось в нативной истории: после
 * восстановления документа или на экране, куда пришли с заменой записи, она
 * поднимает на родителя, а не закрывает приложение (C223).
 *
 * Приложение закрывает только улица — выше неё экранов нет (C158). Экран входа
 * разбирает «Назад» сам (план 50): его цель — ввод адреса, а не родитель по
 * таблице, поэтому `/` отсюда не трогаем. Отменённое событие (оверлей экрана,
 * форма выбора интерфейса) тоже не трогаем. Старая оболочка шлёт Event без
 * detail — для неё поведение остаётся прежним, шагом по истории.
 */
export function handleAndroidBack(event: Event): boolean {
	if (event.defaultPrevented) return false;
	if (dismissOverlay()) {
		event.preventDefault();
		return true;
	}
	const detail = (event as CustomEvent<{ exit?: boolean }>).detail;
	if (!detail) return false;
	if (androidBackClosesApp()) {
		detail.exit = true;
		event.preventDefault();
		return true;
	}
	if (barePath(new URL(location.href)) === '/') return false;
	event.preventDefault();
	void navigateBack();
	return true;
}

/**
 * Улица — дом вошедшего приложения: держим перед её записью копию того же
 * адреса (C157). «Назад» приходит на копию и обработчик ставит следующую:
 * шаг остаётся внутри документа, SvelteKit не подменяет экран и ничего не
 * загружает. Без копии шаг уходил на запись входа `/`, и там, где отмена шага
 * не срабатывает (оболочка Firefox на Android), страница перезагружалась —
 * белый экран. Копия ставится, только когда позади улицы нет настоящего
 * экрана: назад в настройки, поиск, шлюз «Доступ закрыт» или круг идёт как
 * раньше.
 */
export async function armStreetGuard(url: ReadonlyURL): Promise<boolean> {
	if (barePath(url) !== HOME || url.search) return false;
	if (!streetStays(url)) return false;
	const i = historyIndex();
	if (i === undefined) return false;
	// Та же асинхронность pushState, что в armEntryGuard (C223).
	await pushState('', {});
	guardIndex = historyIndex();
	recordEntry(url);
	return true;
}

/** Копия записи, чтобы системная «Назад» не увела с текущего экрана. */
export async function armBackGuard(url: ReadonlyURL): Promise<void> {
	if (!(await armStreetGuard(url))) await armEntryGuard(url);
}

export function handleGuardPopstate(event: PopStateEvent): void {
	// C263, вариант Б: на жесте «назад» iOS страж копии молчит и сбрасывает
	// старый индекс копии — иначе отложенный navigateBack() уводил бы с экрана,
	// на который система уже плавно перешла. Свежий страж поставит armBackGuard.
	if (event.hasUAVisualTransition) {
		guardIndex = undefined;
		return;
	}
	if (guardIndex === undefined || historyIndex() !== guardIndex - 1) return;
	guardIndex = undefined;
	const here = location.pathname + location.search;
	const index = historyIndex();
	const url = new URL(location.href);
	// Шаг назад упёрся в запись-копию: позади ничего нет — идём к родителю,
	// а не закрываем приложение. На улице с пустым хвостом (C157) копию
	// ставим сразу: следующий «Назад» не должен успеть дойти до входа.
	const stays = barePath(url) === HOME && streetStays(url);
	setTimeout(() => void navigateBack());
	// Экран остался на месте — позади снова пусто, нужна новая копия.
	setTimeout(
		() => {
			if (location.pathname + location.search === here && historyIndex() === index) {
				void armBackGuard(new URL(location.href));
			}
		},
		stays ? 0 : 400
	);
}

if (typeof window !== 'undefined') {
	addEventListener('popstate', handleGuardPopstate);
}
