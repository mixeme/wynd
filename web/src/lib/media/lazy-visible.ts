import type { Action } from 'svelte/action';

/**
 * Один IntersectionObserver на документ для всех ленивых обложек карточек.
 * Колбэк вызывается один раз, когда элемент подходит к видимой области
 * (запас 400 px сверху и снизу), после чего наблюдение за ним снимается.
 * Если `undefined` передан позже (адрес уже есть) — тоже снимается.
 */
interface Entry {
	cb?: () => void;
}

let io: IntersectionObserver | undefined;
const entries = new Map<Element, Entry>();

function observer(): IntersectionObserver {
	if (!io) {
		io = new IntersectionObserver(
			(items) => {
				for (const item of items) {
					if (!item.isIntersecting) continue;
					const entry = entries.get(item.target);
					if (!entry) continue;
					const cb = entry.cb;
					io?.unobserve(item.target);
					entries.delete(item.target);
					cb?.();
				}
			},
			{ rootMargin: '400px 0px 400px 0px', threshold: 0 }
		);
	}
	return io;
}

export const lazyOnce: Action<HTMLElement, (() => void) | undefined> = (node, cb) => {
	if (!cb) return {};
	if (typeof IntersectionObserver === 'undefined') {
		queueMicrotask(cb);
		return {};
	}
	const entry: Entry = { cb };
	entries.set(node, entry);
	observer().observe(node);
	return {
		update(next?: () => void) {
			if (!next) {
				// Адрес уже загружен или колбэк снят — дальше следить не нужно.
				io?.unobserve(node);
				entries.delete(node);
				entry.cb = undefined;
				return;
			}
			// Элемент мог быть удалён из entries при первом пересечении — тогда
			// повторно не наблюдаем.
			if (entries.has(node)) {
				entry.cb = next;
			}
		},
		destroy() {
			io?.unobserve(node);
			entries.delete(node);
			entry.cb = undefined;
		}
	};
};
