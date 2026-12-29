import {
	PTR,
	pullEnd,
	pullFinished,
	pullIdle,
	pullMove,
	pullReturned,
	pullSettled,
	pullStart,
	type PullState
} from './pullToRefresh';

/**
 * «Потянуть, чтобы обновить» на экране (план 47, 2.8): касания списка,
 * пауза доигрыша и вызов обновления. Был скопирован в улочку и ленту —
 * вместе с таймером, который надо снимать при уходе с экрана (GUI-5).
 * Полосу со знаком рисует `$ui/data/PullRefresh` по `state`.
 */
export class PullRefresh {
	state = $state<PullState>(pullIdle());
	#timer: ReturnType<typeof setTimeout> | null = null;
	#destroyed = false;
	#scrollTop: () => number;
	#refresh: () => Promise<unknown>;

	/**
	 * @param scrollTop прокрутка списка: жест начинается только от верха.
	 * @param refresh перечитать данные; полоса держится, пока он не закончится.
	 */
	constructor(scrollTop: () => number, refresh: () => Promise<unknown>) {
		this.#scrollTop = scrollTop;
		this.#refresh = refresh;
	}

	start = (e: TouchEvent) => {
		if (this.state.phase === 'returning' && this.#timer !== null) {
			clearTimeout(this.#timer);
			this.#timer = null;
		}
		const t = e.touches[0];
		this.state = pullStart(this.state, t?.clientY ?? 0, this.#scrollTop(), t?.clientX ?? 0);
	};

	move = (e: TouchEvent) => {
		const t = e.touches[0];
		this.state = pullMove(this.state, t?.clientY ?? 0, this.#scrollTop(), t?.clientX ?? 0);
	};

	end = () => {
		if (this.#timer !== null) {
			clearTimeout(this.#timer);
			this.#timer = null;
		}
		this.state = pullEnd(this.state);
		if (this.state.phase === 'returning') {
			this.#armReturnTimer();
			return;
		}
		if (this.state.phase !== 'settling') return;
		this.#timer = setTimeout(() => {
			this.#timer = null;
			this.state = pullSettled(this.state);
			void this.#refresh().finally(() => {
				if (this.#destroyed) return;
				this.state = pullFinished();
				this.#armReturnTimer();
			});
		}, PTR.settleMs);
	};

	#armReturnTimer() {
		if (this.#destroyed) return;
		this.#timer = setTimeout(() => {
			this.#timer = null;
			this.state = pullReturned(this.state);
		}, PTR.returnMs);
	}

	/** Уход с экрана: таймер не должен доживать до размонтированного экрана. */
	destroy() {
		this.#destroyed = true;
		if (this.#timer !== null) clearTimeout(this.#timer);
		this.#timer = null;
	}
}
