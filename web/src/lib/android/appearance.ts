/**
 * Применяет цвет текущего экрана к строке состояния и панели навигации:
 * метка `theme-color` для браузера и мост установленного приложения.
 * Вынесено отдельно, чтобы тайминг применения (после вью-перехода) жил в
 * корневом макете, а способ передачи цвета — в одном месте.
 *
 * `durationMs` > 0 — оболочка переливает цвет строки состояния за это
 * время (в такт слайду экрана), а не ставит его скачком. Без перехода
 * (смена темы, reduce-motion) — 0, цвет применяется сразу.
 */
export function applyAppearance(status: string, navigation: string, durationMs = 0): void {
	if (typeof document !== 'undefined') {
		document.querySelector('meta[name="theme-color"]')?.setAttribute('content', status);
	}
	postAndroidAppearance(status, navigation, durationMs);
}

/** Дополнительная возможность оболочки; браузер и прежний APK продолжают работать. */
export function postAndroidAppearance(status: string, navigation: string, durationMs = 0): void {
	if (
		typeof window === 'undefined' ||
		![status, navigation].every((c) => c.length === 7 && /^#[0-9a-f]{6}$/i.test(c))
	)
		return;
	const port = (window as unknown as { __wyndAppearance?: { postMessage(message: string): void } })
		.__wyndAppearance;
	if (typeof port?.postMessage !== 'function') return;
	// Длительность ограничиваем сверху: перелив — короткое оформление, а не
	// способ удержать цвет. Без длительности ключ не шлём — старые оболочки
	// и тесты видят прежнюю пару.
	const duration =
		Number.isFinite(durationMs) && durationMs > 0 ? Math.min(Math.round(durationMs), 1000) : 0;
	try {
		port.postMessage(
			JSON.stringify(duration ? { status, navigation, duration } : { status, navigation })
		);
	} catch {
		/* Страница могла уйти; цвет не влияет на доступность приложения. */
	}
}
