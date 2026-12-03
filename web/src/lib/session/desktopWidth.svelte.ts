import { getAppSettings, saveAppSettings, type DesktopWidth, type Theme } from '$lib/idb/db';

/**
 * Ширина интерфейса в окне Настольного (C212).
 *
 * Умолчание — `stretch`: лента и карточки занимают всю ширину окна. В
 * «Настройки → Приложение» переключатель оставляет читаемую колонку 720 px
 * (`readable`). Настройка действует только там, где app.html по мосту окна
 * поставил `desktop-window`; браузер, PWA и планшет её не видят.
 *
 * Зеркало в localStorage нужно не как источник истины, а для первого кадра:
 * app.html читает его синхронно и ставит класс до загрузки Svelte, поэтому
 * окно не мигает растянутой лентой у тех, кто выбрал читаемую колонку.
 */
export const DESKTOP_WIDTH_KEY = 'wynd:desktop-width';

let width = $state<DesktopWidth>('stretch');

/** Текущий режим ширины. До чтения настроек — растянутый (умолчание). */
export function desktopWidth(): DesktopWidth {
	return width;
}

/** Класс для `<html>`: CSS включает правила только вместе с `desktop-window`. */
export function desktopWidthClass(): 'desktop-stretch' | 'desktop-readable' {
	return width === 'readable' ? 'desktop-readable' : 'desktop-stretch';
}

function mirror(value: DesktopWidth) {
	try {
		localStorage.setItem(DESKTOP_WIDTH_KEY, value);
	} catch {
		// Приватный режим или запрет хранилища: остаётся IndexedDB, а до её
		// чтения — умолчание. Это не ошибка экрана.
	}
}

/** Выбор в «Настройки → Приложение»: действует сразу, сохраняется в фоне. */
export async function setDesktopWidth(next: DesktopWidth): Promise<void> {
	width = next;
	mirror(next);
	try {
		const current = (await getAppSettings()) ?? { theme: 'system' as Theme };
		await saveAppSettings({ ...current, desktop_width: next });
	} catch {
		// Хранилище недоступно (приватный режим, сбой IndexedDB): выбранный
		// режим уже применён к окну и записан в зеркало. Ошибку не показываем:
		// это не действие, которое человек может исправить на экране.
	}
}

let loading: Promise<void> | undefined;

/**
 * Читает сохранённый режим один раз за запуск страницы. Ошибка хранилища не
 * ломает окно: остаётся растянутый режим — тот же, что и по умолчанию.
 */
export function initDesktopWidth(): Promise<void> {
	loading ??= (async () => {
		try {
			const settings = await getAppSettings();
			width = settings?.desktop_width === 'readable' ? 'readable' : 'stretch';
			mirror(width);
		} catch {
			width = 'stretch';
		}
	})();
	return loading;
}
