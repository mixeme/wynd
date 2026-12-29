import { describe, expect, it } from 'vitest';
import {
	PTR,
	pullEnd,
	pullFinished,
	pullGap,
	pullHeight,
	pullIdle,
	pullMarkHeight,
	pullMove,
	pullReturned,
	pullSettled,
	pullStart,
	pullVisible
} from './pullToRefresh';

describe('потянуть, чтобы обновить', () => {
	it('касание у верха — не жест: знака нет, пока палец не потянул', () => {
		let s = pullStart(pullIdle(), 100, 0);
		expect(pullVisible(s)).toBe(false);
		s = pullMove(s, 100 + PTR.slop, 0);
		expect(pullVisible(s)).toBe(false);
		s = pullMove(s, 100 + PTR.slop + 12, 0);
		expect(pullVisible(s)).toBe(true);
	});

	it('палец вбок — свайп вкладок, не обновление', () => {
		const s = pullMove(pullStart(pullIdle(), 100, 0, 200), 104, 0, 140);
		expect(s.phase).toBe('idle');
		expect(pullMove(s, 200, 0, 140).pull).toBe(0);
	});

	it('тянется только от самого верха списка', () => {
		const started = pullStart(pullIdle(), 100, 40);
		expect(started.phase).toBe('idle');
		expect(pullMove(started, 200, 40).pull).toBe(0);
	});

	it('ведёт полосу за пальцем и не пускает вверх', () => {
		let s = pullStart(pullIdle(), 100, 0);
		s = pullMove(s, 130, 0);
		expect(s.pull).toBe(30);
		s = pullMove(s, 60, 0);
		expect(s.pull).toBe(0);
	});

	it('дальше потолка не тянет', () => {
		let s = pullStart(pullIdle(), 0, 0);
		s = pullMove(s, 500, 0);
		expect(s.pull).toBe(PTR.maxPull);
	});

	it('отпустили не дотянув — полоса плавно возвращается вверх, а не исчезает скачком', () => {
		let s = pullStart(pullIdle(), 0, 0);
		s = pullMove(s, PTR.threshold - 5, 0);
		expect(pullHeight(s)).toBeGreaterThan(PTR.slop);
		s = pullEnd(s);
		expect(s.phase).toBe('returning');
		expect(pullHeight(s)).toBe(0);
		expect(pullMarkHeight(s)).toBe(0);
		expect(pullGap(s)).toBe(0);
		expect(pullVisible(s)).toBe(true);
		s = pullReturned(s);
		expect(s).toEqual(pullIdle());
		expect(pullVisible(s)).toBe(false);
	});

	it('касание без знака (меньше slop) убирается сразу, без пустой фазы возврата', () => {
		let s = pullStart(pullIdle(), 0, 0);
		s = pullMove(s, PTR.slop - 1, 0);
		s = pullEnd(s);
		expect(s).toEqual(pullIdle());
	});

	it('после завершения обновления полоса тоже плавно схлопывается вверх', () => {
		const refreshing = pullSettled(pullEnd(pullMove(pullStart(pullIdle(), 0, 0), 80, 0)));
		const finished = pullFinished();
		expect(finished.phase).toBe('returning');
		expect(pullVisible(finished)).toBe(true);
		expect(pullHeight(finished)).toBe(0);
		expect(pullReturned(refreshing).phase).toBe('refreshing');
		expect(pullReturned(finished)).toEqual(pullIdle());
	});

	it('отпустили за чертой — полоса замирает и ждёт паузу', () => {
		let s = pullStart(pullIdle(), 0, 0);
		s = pullMove(s, PTR.threshold + 10, 0);
		s = pullEnd(s);
		expect(s.phase).toBe('settling');
		expect(pullHeight(s)).toBe(PTR.restHeight + PTR.gap);
		s = pullSettled(s);
		expect(s.phase).toBe('refreshing');
	});

	it('во время обновления жест не начинается заново', () => {
		const s = pullSettled(pullEnd(pullMove(pullStart(pullIdle(), 0, 0), 80, 0)));
		expect(s.phase).toBe('refreshing');
		const again = pullStart(s, 0, 0);
		expect(again.phase).toBe('refreshing');
		expect(pullMove(again, 300, 0).pull).toBe(PTR.restHeight);
	});

	it('знак подрастает вместе с жестом, но не меньше восьми', () => {
		let s = pullStart(pullIdle(), 0, 0);
		s = pullMove(s, 4, 0);
		expect(pullMarkHeight(s)).toBe(8);
		s = pullMove(s, 40, 0);
		expect(pullMarkHeight(s)).toBe(34);
	});

	it('над знаком отступ от шапки — растёт с жестом, без рывка', () => {
		let s = pullStart(pullIdle(), 0, 0);
		s = pullMove(s, 10, 0);
		expect(pullGap(s)).toBe(3);
		expect(pullHeight(s)).toBe(pullMarkHeight(s) + 3);
		s = pullMove(s, 200, 0);
		expect(pullGap(s)).toBe(PTR.gap);
	});
});
