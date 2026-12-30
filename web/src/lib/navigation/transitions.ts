import { splitLayout } from '$lib/session/layout.svelte';

/**
 * План 82: какие переходы между экранами анимировать.
 *
 * Вью-переход (View Transition API) запускается только для реальной смены
 * экрана. Четыре случая оставляем мгновенными:
 *   - нет исходного адреса (первый вход/гидратация) — нечего «растворять»;
 *   - тот же путь (фильтры, `?post=`, смена запроса) — экран не меняется,
 *     анимация будет дёргать открытую страницу;
 *   - переключение вкладок круга (Хронология/Дни/Сетка/Карта/Отклики) — у
 *     них своя анимация свайпа и replaceState, вью-переход поверх неё
 *     только мешает;
 *   - смена круга в широком интерфейсе (split layout) — левая панель со
 *     списком кругов остаётся на месте, но анимация cross-fade затрагивает
 *     её и вызывает визуальное дёргание (11.12, UI-замечания).
 *
 * Поиск по кругу (поиск ↔ поиск по кругу) анимируется отдельным классом
 * `search-scope-transition` (см. search-scope.ts) — здесь он не учитывается.
 */
/**
 * C263: свой View Transition нельзя запускать, когда переход уже сыграла сама
 * система (`PopStateEvent.hasUAVisualTransition === true` — жест «назад» в iOS
 * Safari/PWA): иначе экраны сдвигаются дважды и накладывают снимки друг на друга.
 * Второй случай — внутренний откат истории после того, как наш `beforeNavigate`
 * отменил `popstate` (`interceptHistoryBack` + `nav.cancel()` → `history.go(-delta)`):
 * возврат на место тоже должен быть мгновенным, без нашего повторного слайда.
 * SvelteKit 3 передаёт исходный `PopStateEvent` в поле `event` объекта навигации
 * (`nav.event`, в публичном типе `OnNavigate` поле не объявлено).
 */
export function hasUaVisualTransition(type: string | undefined, event: unknown): boolean {
	if (type !== 'popstate' || !event || typeof event !== 'object') return false;
	return (event as { hasUAVisualTransition?: unknown }).hasUAVisualTransition === true;
}

export function skipAuthorScreenTransition(opts: {
	type?: string;
	event?: unknown;
	rollback?: boolean;
}): boolean {
	if (opts.rollback) return true;
	return hasUaVisualTransition(opts.type, opts.event);
}

export function isCircleTabPath(pathname: string): boolean {
	return /^\/circles\/[^/]+(\/(days|grid|map|responses))?\/?$/.test(pathname);
}

/** Проверяет, является ли путь страницей круга (лента или вкладки). */
function isCirclePath(pathname: string): boolean {
	return /^\/circles\/[^/]+(\/(days|grid|map|responses))?\/?$/.test(pathname);
}

export function shouldAnimateScreenTransition(
	from: { pathname: string } | undefined,
	to: { pathname: string } | undefined
): boolean {
	if (!from || !to) return false;
	if (from.pathname === to.pathname) return false;
	if (
		isCircleTabPath(from.pathname) &&
		isCircleTabPath(to.pathname) &&
		from.pathname.split('/')[2] === to.pathname.split('/')[2]
	) {
		return false;
	}
	// Широкий интерфейс: смена круга идёт своей анимацией правой панели
	// (isCirclePanelTransition), а не кросс-фейдом всего окна (C255).
	if (isCirclePanelTransition(from, to)) {
		return false;
	}
	if (splitLayout() && isCirclePath(from.pathname) && isCirclePath(to.pathname)) {
		return false;
	}
	return true;
}

/** Поверхность широкого каркаса с правой колонкой (.split-main): улочка и экраны круга, кроме /join и /new. */
function isWideCircleSurface(pathname: string): boolean {
	if (pathname === '/circles') return true;
	if (pathname.startsWith('/circles/new')) return false;
	const m = /^\/circles\/([^/]+)(?:\/.*)?$/.exec(pathname);
	if (!m) return false;
	return m[1] !== 'join';
}

/** Идентификатор круга из пути широкого каркаса ('' для /circles). */
function wideCircleId(pathname: string): string {
	if (pathname === '/circles') return '';
	return /^\/circles\/([^/]+)/.exec(pathname)?.[1] ?? '';
}

/**
 * C255: на широком окне смена круга (A → B, вкладки A → вкладки B, настройки A → круг B)
 * анимируется кросс-фейдом только правой колонки `.split-main`, а левая колонка
 * списка остаётся неподвижной. Переходы внутри одного круга (вкладки, настройки
 * того же круга) этим правилом не охватываются.
 */
export function isCirclePanelTransition(
	from: { pathname: string } | undefined,
	to: { pathname: string } | undefined
): boolean {
	if (!splitLayout() || !from || !to) return false;
	if (from.pathname === to.pathname) return false;
	if (!isWideCircleSurface(from.pathname) || !isWideCircleSurface(to.pathname)) return false;
	return wideCircleId(from.pathname) !== wideCircleId(to.pathname);
}
