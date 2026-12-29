/**
 * Автомат «потянуть, чтобы обновить».
 *
 * Жил в экране ленты: состояние жеста хранилось в `feedEl.dataset`, пороги
 * были магическими числами, а `setTimeout` при уходе с экрана не снимался
 * (GUI-5). Здесь та же логика без DOM — её видно и можно проверить тестом.
 *
 * Правила: тянем только от самого верха списка; ход ограничен `maxPull`;
 * отпустили дальше `threshold` — полоса замирает на `restHeight`, и через
 * `settleMs` начинается обновление. Всё остальное просто возвращает полосу.
 */
export const PTR = {
	/** Дальше этого палец не тянет полосу. */
	maxPull: 80,
	/** За этой чертой отпускание запускает обновление. */
	threshold: 48,
	/** Высота знака, пока идёт обновление. */
	restHeight: 69,
	/** Отступ над знаком (3.5): без него знак прилипал к шапке круга. Растёт
	 *  вместе с жестом, чтобы не появляться рывком. */
	gap: 22,
	/** Пауза между «отпустил» и запросом — на ней доигрывает знак. */
	settleMs: 280,
	/** Плавный возврат полосы вверх (C259): совпадает с --anim-ptr-return-dur. */
	returnMs: 240,
	/** До этого хода палец просто касается: тап по кругу или записи у
	 *  верха списка не должен показывать знак обновления. */
	slop: 8
} as const;

export type PullPhase = 'idle' | 'pulling' | 'settling' | 'refreshing' | 'returning';

export interface PullState {
	phase: PullPhase;
	/** Насколько полоса вытянута сейчас. */
	pull: number;
	/** Точка, с которой начался жест; null — жест не начат. */
	startY: number | null;
	/** По горизонтали: жест вбок — свайп вкладок, не обновление (C9). */
	startX?: number;
}

export function pullIdle(): PullState {
	return { phase: 'idle', pull: 0, startY: null };
}

/** Палец коснулся списка. Жест начинается только от самого верха. */
export function pullStart(state: PullState, y: number, scrollTop: number, x = 0): PullState {
	if (state.phase === 'settling' || state.phase === 'refreshing') return state;
	if (scrollTop > 0) return { ...state, startY: null, pull: 0, phase: 'idle' };
	return { phase: 'pulling', pull: 0, startY: y, startX: x };
}

/** Палец ведёт вниз. Вверх не тянем, дальше maxPull — тоже. */
export function pullMove(state: PullState, y: number, scrollTop: number, x = 0): PullState {
	if (state.phase !== 'pulling' || state.startY === null) return state;
	if (scrollTop > 0) return { ...state, pull: 0 };
	// Пока знак не показан: палец ушёл больше вбок, чем вниз — жест не наш.
	const dx = Math.abs(x - (state.startX ?? x));
	if (state.pull <= PTR.slop && dx > PTR.slop && dx > Math.abs(y - state.startY)) return pullIdle();
	const pull = Math.max(0, Math.min(PTR.maxPull, y - state.startY));
	return { ...state, pull };
}

/**
 * Палец отпустили. Дальше порога — фаза settling: полоса плавно встаёт на
 * высоту обновления, а через PTR.settleMs вызывающий зовёт pullSettled.
 * Ниже порога (но знак уже показан) — фаза returning: высота плавно уходит в 0.
 */
export function pullEnd(state: PullState): PullState {
	if (state.phase !== 'pulling') return state;
	if (state.pull > PTR.threshold) {
		return { phase: 'settling', pull: PTR.restHeight, startY: null };
	}
	if (state.pull > PTR.slop) {
		return { phase: 'returning', pull: 0, startY: null };
	}
	return pullIdle();
}

/** Пауза доиграла — пора обновлять. */
export function pullSettled(state: PullState): PullState {
	if (state.phase !== 'settling') return state;
	return { phase: 'refreshing', pull: PTR.restHeight, startY: null };
}

/** Обновление закончилось (успехом или ошибкой): полоса плавно схлопывается вверх. */
export function pullFinished(): PullState {
	return { phase: 'returning', pull: 0, startY: null };
}

/** Плавный возврат доиграл (пауза PTR.returnMs) — полосу можно убрать из потока. */
export function pullReturned(state: PullState): PullState {
	if (state.phase !== 'returning') return state;
	return pullIdle();
}

/** Высота полосы для отрисовки. */
export function pullHeight(state: PullState): number {
	if (state.phase === 'returning') return 0;
	if (state.phase === 'settling' || state.phase === 'refreshing') return PTR.restHeight + PTR.gap;
	return pullMarkHeight(state) + pullGap(state);
}

/** Отступ над знаком: подрастает с жестом до PTR.gap. */
export function pullGap(state: PullState): number {
	if (state.phase === 'returning') return 0;
	if (state.phase === 'settling' || state.phase === 'refreshing') return PTR.gap;
	return Math.min(PTR.gap, Math.round(state.pull * 0.3));
}

/** Высота знака внутри полосы: он подрастает вместе с жестом и схлопывается на возврате. */
export function pullMarkHeight(state: PullState): number {
	if (state.phase === 'returning') return 0;
	if (state.phase === 'settling' || state.phase === 'refreshing') return PTR.restHeight;
	return Math.max(8, state.pull * 0.85);
}

/** Показывать ли полосу вообще. Касание без хода вниз — ещё не жест. */
export function pullVisible(state: PullState): boolean {
	if (state.phase === 'settling' || state.phase === 'refreshing' || state.phase === 'returning')
		return true;
	return state.pull > PTR.slop;
}
