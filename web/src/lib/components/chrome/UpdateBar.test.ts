import { mount, unmount } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import UpdateBar from './UpdateBar.svelte';

function mountBar(props: Record<string, unknown> = {}) {
	const target = document.createElement('div');
	const instance = mount(UpdateBar, {
		target,
		props: {
			head: 'Вышла Мастерская 0.5.2',
			onapply: () => {},
			onhide: () => {},
			onreleases: () => {},
			...props
		}
	});
	return { target, instance };
}

function buttonByText(target: HTMLElement, text: string): HTMLButtonElement | undefined {
	return [...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as
		HTMLButtonElement | undefined;
}

describe('UpdateBar', () => {
	it('без onattest ссылки «Проверить сборку» нет', () => {
		const { target, instance } = mountBar();
		expect(buttonByText(target, 'Проверить сборку')).toBeUndefined();
		unmount(instance);
	});

	it('с onattest ссылка есть и нажимается', () => {
		const onattest = vi.fn();
		const { target, instance } = mountBar({ attestation: true, onattest });
		const btn = buttonByText(target, 'Проверить сборку');
		expect(btn).toBeDefined();
		btn?.click();
		expect(onattest).toHaveBeenCalledOnce();
		unmount(instance);
	});

	it('ссылка стоит после «Что нового»', () => {
		const { target, instance } = mountBar({ attestation: true, onattest: () => {} });
		const labels = [...target.querySelectorAll('button')].map((b) => b.textContent?.trim());
		const news = labels.indexOf('Что нового');
		const attest = labels.indexOf('Проверить сборку');
		expect(news).toBeGreaterThan(-1);
		expect(attest).toBe(news + 1);
		unmount(instance);
	});
});
