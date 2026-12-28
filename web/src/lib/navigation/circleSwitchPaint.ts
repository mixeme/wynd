/**
 * C255: короткое удержание нового кадра View Transition при смене круга на
 * широком окне, пока макет не покрасил шапку и снимок ленты нового круга из
 * кэша. Старый кадр правой панели всё это время держит браузер сам (слой
 * view-transition-old), поэтому пустой лист между кругами не виден вовсе.
 * Ожидание ограничено maxMs — сеть и зависший кэш навигацию не держат.
 */

interface PaintWaiter {
	promise: Promise<void>;
	resolve: () => void;
	done: boolean;
}

const waiters = new Map<string, PaintWaiter>();

/** Начинает ожидание первого кадра цели (зовётся до startViewTransition). */
export function beginCircleFirstPaint(key: string): void {
	const existing = waiters.get(key);
	if (existing && !existing.done) return;
	let resolve!: () => void;
	const promise = new Promise<void>((r) => {
		resolve = r;
	});
	waiters.set(key, { promise, resolve, done: false });
}

/** Макет круга сообщает, что снимок круга нарисован (или переход прерван). */
export function noteCircleFirstPaint(key: string): void {
	const waiter = waiters.get(key);
	if (!waiter || waiter.done) return;
	waiter.done = true;
	waiter.resolve();
}

/** Ждёт сигнал макета не дольше maxMs; сама запись ожидания всегда убирается. */
export async function waitCircleFirstPaint(key: string, maxMs = 200): Promise<void> {
	const waiter = waiters.get(key);
	if (!waiter) return;
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		await Promise.race([
			waiter.promise,
			new Promise<void>((resolve) => {
				timer = setTimeout(resolve, maxMs);
			})
		]);
	} finally {
		clearTimeout(timer);
		if (waiters.get(key) === waiter) waiters.delete(key);
	}
}
