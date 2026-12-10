/**
 * План 82: какие переходы между экранами анимировать.
 *
 * Вью-переход (View Transition API) запускается только для реальной смены
 * экрана. Три случая оставляем мгновенными:
 *   - нет исходного адреса (первый вход/гидратация) — нечего «растворять»;
 *   - тот же путь (фильтры, `?post=`, смена запроса) — экран не меняется,
 *     анимация будет дёргать открытую страницу;
 *   - переключение вкладок круга (Хронология/Дни/Сетка/Карта/Отклики) — у
 *     них своя анимация свайпа и replaceState, вью-переход поверх неё
 *     только мешает.
 *
 * Поиск по кругу (поиск ↔ поиск по кругу) анимируется отдельным классом
 * `search-scope-transition` (см. search-scope.ts) — здесь он не учитывается.
 */
export function isCircleTabPath(pathname: string): boolean {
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
	return true;
}
