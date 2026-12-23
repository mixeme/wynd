import { mount, unmount } from 'svelte';
import { describe, expect, it } from 'vitest';
import Avatar from './Avatar.svelte';

describe('Avatar', () => {
	it('без фото рисует инициал', () => {
		const target = document.createElement('div');
		const instance = mount(Avatar, { target, props: { initial: 'О' } });
		expect(target.querySelector('img')).toBeNull();
		expect(target.textContent?.trim()).toBe('О');
		unmount(instance);
	});

	it('с фото рисует картинку', () => {
		const target = document.createElement('div');
		const instance = mount(Avatar, {
			target,
			props: { initial: 'О', src: 'blob:live' }
		});
		expect(target.querySelector('img')?.getAttribute('src')).toBe('blob:live');
		unmount(instance);
	});

	it('битый адрес (blob: отозван кэшем) — инициал вместо картинки', async () => {
		const target = document.createElement('div');
		const instance = mount(Avatar, {
			target,
			props: { initial: 'О', src: 'blob:revoked' }
		});
		const img = target.querySelector('img');
		expect(img).not.toBeNull();
		img!.dispatchEvent(new Event('error'));
		// Svelte применяет состояние не синхронно: даём микротаске пройти.
		await Promise.resolve();
		expect(target.querySelector('img')).toBeNull();
		expect(target.textContent?.trim()).toBe('О');
		unmount(instance);
	});
});
