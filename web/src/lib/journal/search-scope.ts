import type { ReadonlyURL } from '$app/state';
import type { CircleSeed } from '$lib/circles/seed';

type SearchCircle = Omit<CircleSeed, 'at'>;
let circle: SearchCircle | undefined;
let destination: string | undefined;

function isCircleSearch(url: ReadonlyURL, id: string | null): boolean {
	return Boolean(id && url.pathname === '/circles/' + encodeURIComponent(id) + '/search');
}

export function searchScopeChanges(from: URL | undefined, to: URL | undefined): boolean {
	if (!from || !to) return false;
	if (from.pathname === '/search') return isCircleSearch(to, from.searchParams.get('circle'));
	return to.pathname === '/search' && isCircleSearch(from, to.searchParams.get('circle'));
}

/** Keep the circle shell only while moving between the two scopes of this search. */
export function trackSearchScope(from: URL | undefined, to: URL | undefined): void {
	destination = searchScopeChanges(from, to) ? to?.pathname : undefined;
	if (!destination) circle = undefined;
}

export function rememberSearchCircle(seed: SearchCircle): void {
	circle = seed;
}

export function searchCircleSeed(path: string, id: string): SearchCircle | undefined {
	if (path === destination && circle?.id === id) return circle;
}

// Чем мы попали на экран: обычным переходом или шагом по истории. Возврат с
// записи на поиск — шаг по истории, поле при этом уже было в работе; поднимать
// клавиатуру заново не нужно (C160, запись владельца «И снова экран мигает»).
let arrival: 'popstate' | 'other' = 'other';

/** Тип перехода запоминает корневой макет в beforeNavigate. */
export function noteArrival(type: string): void {
	arrival = type === 'popstate' ? 'popstate' : 'other';
}

export function searchFocusAfterNavigation(path: string): boolean {
	if (arrival === 'popstate') return false;
	return path !== destination;
}
