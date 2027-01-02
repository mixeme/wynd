import { createRawSnippet, mount, tick, unmount } from 'svelte';
import { beforeEach, describe, expect, it } from 'vitest';
import CirclesSplitLayout from './CirclesSplitLayout.svelte';

// Разделитель панелей (широкое окно): ширина левой колонки тянется мышью,
// меняется стрелками и запоминается. Проверяем поведение на настоящем
// компоненте — оболочка PhoneFrame и стили в jsdom не мешают. Состояние
// Svelte 5 применяется на микрозадаче, поэтому после каждого действия
// ждём tick().

const STORAGE_KEY = 'wynd:split-side-width';

/** Сниппет с одной строкой: Layout ждёт snippet, а не строку. */
function text(content: string) {
	return createRawSnippet(() => ({ render: () => `<span>${content}</span>` }));
}

function mountLayout(props: Record<string, unknown> = {}) {
	const target = document.createElement('div');
	document.body.append(target);
	const instance = mount(CirclesSplitLayout, {
		target,
		props: { sidebar: text('список'), children: text('содержимое'), ...props }
	});
	return { target, instance };
}

function side(target: HTMLElement): HTMLElement {
	const el = target.querySelector('.split-side');
	if (!el) throw new Error('левая колонка не отрисовалась');
	return el as HTMLElement;
}

function divider(target: HTMLElement): HTMLElement {
	const el = target.querySelector('.split-divider');
	if (!el) throw new Error('разделитель не отрисовался');
	return el as HTMLElement;
}

/** Ширина из CSS-переменной, которую компонент ставит на колонку. */
function width(target: HTMLElement): number {
	return Number.parseInt(side(target).style.getPropertyValue('--split-side-w'), 10);
}

/** События указателя в jsdom — MouseEvent с координатами. */
function pointer(el: HTMLElement, type: string, clientX: number) {
	el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX }));
}

describe('CirclesSplitLayout: разделитель', () => {
	beforeEach(() => localStorage.clear());

	it('по умолчанию колонка 340 px и разделитель виден', async () => {
		const { target, instance } = mountLayout();
		await tick();
		expect(width(target)).toBe(340);
		expect(divider(target).getAttribute('role')).toBe('separator');
		expect(divider(target).getAttribute('aria-valuenow')).toBe('340');
		unmount(instance);
	});

	it('сохранённая ширина возвращается при открытии', async () => {
		localStorage.setItem(STORAGE_KEY, '420');
		const { target, instance } = mountLayout();
		// onMount применяет сохранённое значение — ждём отрисовку.
		await tick();
		expect(width(target)).toBe(420);
		unmount(instance);
	});

	it('испорченное сохранение не выходит за пределы', async () => {
		localStorage.setItem(STORAGE_KEY, '9999');
		const { target, instance } = mountLayout();
		await tick();
		expect(width(target)).toBe(560);
		unmount(instance);
	});

	it('перетаскивание мышью меняет ширину и запоминает её', async () => {
		const { target, instance } = mountLayout();
		await tick();
		const grip = divider(target);
		pointer(grip, 'pointerdown', 340);
		pointer(grip, 'pointermove', 400);
		await tick();
		expect(width(target)).toBe(400);
		pointer(grip, 'pointerup', 400);
		expect(localStorage.getItem(STORAGE_KEY)).toBe('400');
		unmount(instance);
	});

	it('перетаскивание не выходит за минимум и максимум', async () => {
		const { target, instance } = mountLayout();
		await tick();
		const grip = divider(target);
		pointer(grip, 'pointerdown', 340);
		pointer(grip, 'pointermove', -1000);
		await tick();
		expect(width(target)).toBe(240);
		pointer(grip, 'pointermove', 5000);
		await tick();
		expect(width(target)).toBe(560);
		pointer(grip, 'pointerup', 5000);
		unmount(instance);
	});

	it('стрелки клавиатуры меняют ширину шагом 20', async () => {
		const { target, instance } = mountLayout();
		await tick();
		const grip = divider(target);
		grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
		await tick();
		expect(width(target)).toBe(360);
		grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
		await tick();
		expect(width(target)).toBe(340);
		grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
		await tick();
		expect(width(target)).toBe(340);
		unmount(instance);
	});

	it('двойной щелчок возвращает ширину по умолчанию', async () => {
		localStorage.setItem(STORAGE_KEY, '500');
		const { target, instance } = mountLayout();
		await tick();
		divider(target).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
		await tick();
		expect(width(target)).toBe(340);
		expect(localStorage.getItem(STORAGE_KEY)).toBe('340');
		unmount(instance);
	});
});

describe('CirclesSplitLayout: лестница списка кругов (план 89)', () => {
	it('по умолчанию лестница выключена, с пропом ladder получает класс side-ladder', async () => {
		const plain = mountLayout();
		await tick();
		expect(plain.target.querySelector('.ph.app.split')?.classList.contains('side-ladder')).toBe(
			false
		);
		unmount(plain.instance);
		plain.target.remove();

		const ladder = mountLayout({ ladder: true });
		await tick();
		expect(ladder.target.querySelector('.ph.app.split')?.classList.contains('side-ladder')).toBe(
			true
		);
		// Сохранённая ширина колонки в CSS-переменной остаётся для верхней ступени 340.
		expect(width(ladder.target)).toBe(340);
		unmount(ladder.instance);
		ladder.target.remove();
	});
});

describe('CirclesSplitLayout: полное приветствие пустой улицы (C267)', () => {
	it('emptyContent заменяет штатную заглушку правой панели', async () => {
		const { target, instance } = mountLayout({
			empty: true,
			emptyContent: text('приветствие с фактами')
		});
		await tick();
		const emptyPane = target.querySelector('.split-empty');
		expect(emptyPane?.classList.contains('street-welcome-full')).toBe(true);
		expect(emptyPane?.textContent).toContain('приветствие с фактами');
		expect(emptyPane?.textContent).not.toContain('Выберите круг');
		unmount(instance);
		target.remove();
	});

	it('без emptyContent остаётся прежняя заглушка «Выберите круг»', async () => {
		const { target, instance } = mountLayout({ empty: true });
		await tick();
		const emptyPane = target.querySelector('.split-empty');
		expect(emptyPane?.classList.contains('street-welcome-full')).toBe(false);
		expect(emptyPane?.textContent).toContain('Выберите круг');
		unmount(instance);
		target.remove();
	});
});
