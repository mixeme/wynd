/**
 * Применяет цвет текущего экрана к строке состояния и панели навигации:
 * метка `theme-color` для браузера и мост установленного приложения.
 * Вынесено отдельно, чтобы тайминг применения (после вью-перехода) жил в
 * корневом макете, а способ передачи цвета — в одном месте.
 */
export function applyAppearance(status: string, navigation: string): void {
	if (typeof document !== 'undefined') {
		document.querySelector('meta[name="theme-color"]')?.setAttribute('content', status);
	}
	postAndroidAppearance(status, navigation);
}

/** Дополнительная возможность оболочки; браузер и прежний APK продолжают работать. */
export function postAndroidAppearance(status: string, navigation: string): void {
	if (
		typeof window === 'undefined' ||
		![status, navigation].every((c) => c.length === 7 && /^#[0-9a-f]{6}$/i.test(c))
	)
		return;
	const port = (window as unknown as { __wyndAppearance?: { postMessage(message: string): void } })
		.__wyndAppearance;
	if (typeof port?.postMessage !== 'function') return;
	try {
		port.postMessage(JSON.stringify({ status, navigation }));
	} catch {
		/* Страница могла уйти; цвет не влияет на доступность приложения. */
	}
}
