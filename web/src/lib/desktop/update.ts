// Ручная проверка обновлений Настольного из «Настроек»: веб-клиент живёт в
// iframe оболочки и зовёт её Wails-метод через window.parent. Найденный выпуск
// отправляем оболочке сообщением — она покажет полосу обновления.
import { desktopBridge } from './bridge';

export interface DesktopUpdateInfo {
	available: boolean;
	version?: string;
	failed?: boolean;
	notes?: string[];
	attestation?: string;
}

export type DesktopUpdateState = 'idle' | 'checking' | 'latest' | 'failed' | 'available';

interface DesktopUpdateApp {
	CheckSelfUpdate(): Promise<DesktopUpdateInfo>;
}

function desktopApp(): DesktopUpdateApp | undefined {
	if (typeof window === 'undefined' || !desktopBridge()) return undefined;
	const top = window.parent as unknown as { go?: { main?: { App?: DesktopUpdateApp } } };
	const app = top.go?.main?.App;
	return app && typeof app.CheckSelfUpdate === 'function' ? app : undefined;
}

/** Окно Настольного с методом проверки: строка настроек имеет смысл. */
export function desktopUpdateSupported(): boolean {
	return desktopApp() !== undefined;
}

/**
 * Спрашивает оболочку о новой версии. null — моста нет (браузер, старая
 * оболочка). Найденный выпуск уходит оболочке сообщением: она покажет полосу,
 * даже если её скрыли кнопкой «Позже».
 */
export async function checkDesktopUpdate(): Promise<DesktopUpdateInfo | null> {
	const app = desktopApp();
	if (!app) return null;
	const found = await app.CheckSelfUpdate();
	if (!found || typeof found !== 'object') return null;
	if (found.available === true && typeof found.version === 'string' && found.version) {
		window.parent.postMessage(
			{ type: 'wynd:show-update', update: found },
			window.location.origin
		);
	}
	return found;
}

/** «Обновить до X» в строке: оболочка ставит последний найденный выпуск. */
export function applyDesktopUpdate(): void {
	if (typeof window === 'undefined' || !desktopBridge()) return;
	window.parent.postMessage({ type: 'wynd:apply-update' }, window.location.origin);
}

/** Подпись строки «Проверить обновления» во всех состояниях. */
export function desktopUpdateNote(state: DesktopUpdateState): string {
	switch (state) {
		case 'checking':
			return 'проверяем…';
		case 'available':
			return 'полоса обновления сверху';
		case 'latest':
			return 'это последняя версия';
		case 'failed':
			return 'не удалось проверить — попробуйте ещё раз';
		default:
			return 'Wynd проверяет обновления сам';
	}
}
