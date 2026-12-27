import { afterEach, describe, expect, it, vi } from 'vitest';
import { lazyOnce } from './lazy-visible';

type Callback = (items: { target: Element; isIntersecting: boolean }[]) => void;

const created: FakeIO[] = [];
class FakeIO {
	cb: Callback;
	observed = new Set<Element>();
	rootMargin: string;
	constructor(cb: Callback, opts?: { rootMargin?: string }) {
		this.cb = cb;
		this.rootMargin = opts?.rootMargin ?? '';
		created.push(this);
	}
	observe(el: Element) {
		this.observed.add(el);
	}
	unobserve(el: Element) {
		this.observed.delete(el);
	}
	disconnect() {
		this.observed.clear();
	}
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('lazyOnce (общий IntersectionObserver для ленивых обложек)', () => {
	it('использует один наблюдатель, зовёт колбэк только при видимости и один раз', () => {
		vi.stubGlobal('IntersectionObserver', FakeIO);
		const a = document.createElement('button');
		const b = document.createElement('button');
		const ca = vi.fn();
		const cb = vi.fn();
		const sa = lazyOnce(a, ca);
		const sb = lazyOnce(b, cb);

		// Один общий экземпляр наблюдателя на оба элемента.
		expect(created.length).toBe(1);
		const io = created[0];
		expect(io.observed.has(a)).toBe(true);
		expect(io.observed.has(b)).toBe(true);

		io.cb([{ target: a, isIntersecting: false }]);
		expect(ca).not.toHaveBeenCalled();
		io.cb([{ target: a, isIntersecting: true }]);
		expect(ca).toHaveBeenCalledTimes(1);
		expect(io.observed.has(a)).toBe(false);

		// Повторное update не ставит уже показанный элемент под наблюдение.
		sa?.update?.(ca);
		expect(io.observed.has(a)).toBe(false);

		io.cb([{ target: b, isIntersecting: true }]);
		expect(cb).toHaveBeenCalledTimes(1);
		io.cb([{ target: b, isIntersecting: true }]);
		expect(cb).toHaveBeenCalledTimes(1);

		sa?.destroy?.();
		sb?.destroy?.();
	});

	it('при снятии функции (адрес уже есть) прекращает наблюдение без вызова', () => {
		vi.stubGlobal('IntersectionObserver', FakeIO);
		const el = document.createElement('button');
		const cb = vi.fn();
		const s = lazyOnce(el, cb);
		s?.update?.(undefined);
		const io = created.at(-1)!;
		expect(io.observed.has(el)).toBe(false);
		io.cb([{ target: el, isIntersecting: true }]);
		expect(cb).not.toHaveBeenCalled();
		s?.destroy?.();
	});
});
