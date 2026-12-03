/**
 * Живое чтение экрана: один активный запрос и ровно один догоняющий.
 *
 * Событие синхронизации во время запроса не теряется: после завершения
 * текущего экран получит ещё один запрос. Пока идёт догоняющий, новые события
 * снова ставят флаг — число прогонов растёт только вместе с событиями, но
 * параллельных одинаковых запросов не бывает. Ответы идут строго по очереди,
 * поэтому поздний старый ответ не может перезаписать более новый; отдельное
 * поколение ответа для этого не нужно.
 */
export class LiveRead {
	private inFlight: Promise<void> | undefined;
	private dirty = false;
	private stopped = false;

	constructor(private readonly run: () => Promise<void>) {}

	/** Ручное обновление или событие: ждёт текущий запрос и ставит догоняющий. */
	request(): Promise<void> {
		if (this.stopped) return Promise.resolve();
		if (this.inFlight) {
			this.dirty = true;
			return this.inFlight;
		}
		this.inFlight = this.drain().finally(() => {
			this.inFlight = undefined;
		});
		return this.inFlight;
	}

	/** Экран закрыт: текущий ответ доигрывает, догоняющих больше не будет. */
	stop(): void {
		this.stopped = true;
		this.dirty = false;
	}

	private async drain(): Promise<void> {
		do {
			this.dirty = false;
			try {
				await this.run();
			} catch {
				// Ошибку показывает сам экран; событие, пришедшее во время
				// неудачной попытки, всё равно получит догоняющий запрос.
			}
		} while (this.dirty && !this.stopped);
	}
}
