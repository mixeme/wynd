// «Подписать всё» (кадр «Подпись · Подписать всё», 30.11.2026): один проход
// по всем черновикам. Неподписанные выпуски подписываются, уже подписанные
// проверяются и публикуются без ключа. Пароль один на все ключи (решение
// владельца 30.11), поэтому спрашиваем его только когда есть что подписывать.
//
// Здесь — чистые правила экрана, без Svelte: их проверяют batch.test.mjs.
import type { BatchItem, BatchResult, Release } from './api';

/** Черновики, которые берёт «Подписать всё»: опубликованные не трогаем. */
export function batchTargets(releases: Release[]): Release[] {
	return releases.filter((r) => r.draft);
}

/** Пароль нужен, только если среди черновиков есть неподписанные. */
export function needsPassword(targets: Release[]): boolean {
	return targets.some((r) => !r.signed);
}

/** Можно ли начинать проход: есть что делать и введён пароль, если он нужен. */
export function canStart(targets: Release[], pass: string, running: boolean): boolean {
	if (running || targets.length === 0) return false;
	return !needsPassword(targets) || pass !== '';
}

/** Текущий этап выпуска по снимку прогресса: выполняющийся, иначе последний. */
export function currentStep(steps: { title: string; status: string }[]): string {
	const running = steps.find((s) => s.status === 'running');
	if (running) return running.title;
	const last = steps[steps.length - 1];
	return last ? last.title : '';
}

/** Строка выпуска на экране прохода: значок, цвет, бледность и пояснение. */
export interface BatchRow {
	mark: string;
	tone?: 'ok' | 'note' | 'block';
	dim: boolean;
	note: string;
}

/**
 * batchRow собирает строку из итога по выпуску и текущего этапа.
 * Пока итога нет, строка показывает этап (или «ждёт»); после — итог.
 */
export function batchRow(item: BatchItem | undefined, step: string): BatchRow {
	if (!item) {
		return step
			? // Средние точки, а не обычное многоточие «…»: оно стоит на базовой
				// линии и в строке читается ниже текста. Правка та же, что в
				// StepList 25.11.2026, но здесь свой набор значков — общий
				// компонент MarkRow подставляет только то, что ему передали.
				{ mark: '···', tone: 'note', dim: false, note: step }
			: { mark: '·', dim: true, note: 'ждёт' };
	}
	if (!item.ok) {
		if (item.skipped) {
			return { mark: '·', tone: 'note', dim: true, note: item.message ?? 'пропущен' };
		}
		return { mark: '!', tone: 'block', dim: false, note: item.message ?? 'не удалось' };
	}
	if (item.verified) {
		return {
			mark: '✓',
			tone: 'ok',
			dim: false,
			note:
				item.message ??
				(item.published ? 'подпись проверена и опубликована' : 'подпись проверена, остался черновиком')
		};
	}
	return {
		mark: '✓',
		tone: 'ok',
		dim: false,
		note: item.message ?? (item.published ? 'подписан и опубликован' : 'подписан, остался черновиком')
	};
}

/**
 * mergeBatchItem встраивает итог выпуска, дошедший во время прохода:
 * строка тега заменяется, остальные не трогаются. Порядок не важен —
 * экран ищет строку по тегу (batchRow), а полный итог в конце прохода
 * заменяет набор целиком теми же данными.
 */
export function mergeBatchItem(items: BatchItem[], item: BatchItem): BatchItem[] {
	return [...items.filter((i) => i.tag !== item.tag), item];
}

/** Сводка прохода словами для плашки итога. */
export function batchSummary(targets: Release[], result: BatchResult | undefined): string {
	if (!result) return '';
	const done = Math.max(0, targets.length - result.failed - result.skipped);
	const parts = [`Готово: ${done} из ${targets.length}`];
	if (result.published) parts.push(`опубликовано: ${result.published}`);
	if (result.failed) parts.push(`не удалось: ${result.failed}`);
	if (result.skipped) parts.push(`пропущено: ${result.skipped}`);
	return parts.join(' · ') + '.';
}
