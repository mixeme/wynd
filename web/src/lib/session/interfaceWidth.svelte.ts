import { getAppSettings, saveAppSettings, type InterfaceWidth, type Theme } from '$lib/idb/db';

/**
 * Ширина интерфейса на широком экране (C213, план 82).
 *
 * Умолчание — `stretch`: каркас раздела и правая панель занимают всю ширину
 * окна. В «Настройки → Приложение» переключатель оставляет принятый вид
 * плана 76: каркас 1060 px по центру, правая панель 720 px (`readable`).
 * Настройка действует везде, где включился широкий каркас — браузер, PWA,
 * планшет, Android и окно Настольного; на телефонной ширине её нет.
 *
 * Зеркало в localStorage нужно не как источник истины, а для первого кадра:
 * app.html читает его синхронно и ставит класс до загрузки Svelte, поэтому
 * никто не видит кадр растянутой ленты, выбрав читаемую колонку.
 *
 * Ключ хранения (`desktop_width`) и зеркало (`wynd:desktop-width`) оставлены
 * прежними: настройка выросла из окна Настольного, и переименование ради
 * имени потребовало бы миграции сохранённых значений.
 */
export const INTERFACE_WIDTH_KEY = 'wynd:desktop-width';

let width = $state<InterfaceWidth>('stretch');

/** Текущий режим ширины. До чтения настроек — растянутый (умолчание). */
export function interfaceWidth(): InterfaceWidth {
	return width;
}

/** Класс для `<html>`: CSS включает правила на любом широком клиенте. */
export function interfaceWidthClass(): 'wide-stretch' | 'wide-readable' {
	return width === 'readable' ? 'wide-readable' : 'wide-stretch';
}

function mirror(value: InterfaceWidth) {
	try {
		localStorage.setItem(INTERFACE_WIDTH_KEY, value);
	} catch {
		// Приватный режим или запрет хранилища: остаётся IndexedDB, а до её
		// чтения — умолчание. Это не ошибка экрана.
	}
}

/** Выбор в «Настройки → Приложение»: действует сразу, сохраняется в фоне. */
export async function setInterfaceWidth(next: InterfaceWidth): Promise<void> {
	width = next;
	mirror(next);
	try {
		const current = (await getAppSettings()) ?? { theme: 'system' as Theme };
		await saveAppSettings({ ...current, desktop_width: next });
	} catch {
		// Хранилище недоступно (приватный режим, сбой IndexedDB): выбранный
		// режим уже применён к экрану и записан в зеркало. Ошибку не показываем:
		// это не действие, которое человек может исправить на экране.
	}
}

let loading: Promise<void> | undefined;

/**
 * Читает сохранённый режим один раз за запуск страницы. Ошибка хранилища не
 * ломает экран: остаётся растянутый режим — тот же, что и по умолчанию.
 */
export function initInterfaceWidth(): Promise<void> {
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
