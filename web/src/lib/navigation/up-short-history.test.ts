import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('$app/navigation', () => ({
	goto: vi.fn(async () => {}),
	pushState: vi.fn()
}));

// Раскладка решает, куда ведёт «Назад» из раздела настроек.
vi.mock('$lib/session/layout.svelte', () => ({ splitLayout: vi.fn(() => false) }));

import { goto, pushState } from '$app/navigation';
import { splitLayout } from '$lib/session/layout.svelte';

// C212, 03.12: после обновления PWA стрелка «Назад» и системная кнопка на
// экране «Настройки» ничего не меняли. Причина — карта путей `wynd:history`
// лежит в sessionStorage и переживает перезапуск или обновление приложения,
// тогда как история браузера начинается заново. `navigateBack` верил карте и
// звал history.back()/go(-2) к записи, которой позади нет: шаг не происходил,
// и экран оставался прежним.
//
// Здесь проверяется именно это состояние: путь в карте есть (его записал
// прошлый документ), но в истории окна позади только текущая загрузка.

let idx = 0;

/** Запись, о которой знает карта: путь и индекс истории. */
function push(path: string, mod: typeof import('./up')): void {
	window.history.pushState({ 'sveltekit:metadata': { historyIndex: ++idx } }, '', path);
	mod.recordEntry(new URL(path, location.origin));
}

/**
 * Новый экземпляр модуля — как после перезагрузки документа. `length = 1`
 * означает, что в истории окна осталась только текущая загрузка: ровно это
 * видит приложение после обновления PWA.
 */
async function reloadDocument(length = 1): Promise<typeof import('./up')> {
	vi.resetModules();
	vi.spyOn(history, 'length', 'get').mockReturnValue(length);
	return await import('./up');
}

beforeEach(() => {
	sessionStorage.clear();
	vi.mocked(goto).mockClear();
	vi.mocked(pushState).mockClear();
	vi.mocked(splitLayout).mockReturnValue(false);
	idx += 20;
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('C212 — карта путей пережила историю', () => {
	it('стрелка на разделе настроек идёт к родителю, а не зовёт back в пустоту', async () => {
		const first = await import('./up');
		push('/settings', first);
		push('/settings/app', first);

		const fresh = await reloadDocument(1);
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		const go = vi.spyOn(history, 'go').mockImplementation(() => {});

		await fresh.navigateBack();

		// Шага по истории нет: позади только текущая загрузка.
		expect(back).not.toHaveBeenCalled();
		expect(go).not.toHaveBeenCalled();
		// Зато «Назад» не молчит: экран «Приложение» уходит к списку разделов.
		expect(goto).toHaveBeenCalledWith('/settings', { replaceState: true });
	});

	it('широкое окно: go(-2) не зовётся, если записи перед списком нет', async () => {
		const first = await import('./up');
		push('/circles', first);
		push('/settings', first);
		push('/settings/app', first);

		const fresh = await reloadDocument(1);
		vi.mocked(splitLayout).mockReturnValue(true);
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});
		const go = vi.spyOn(history, 'go').mockImplementation(() => {});

		await fresh.navigateBack();

		expect(go).not.toHaveBeenCalled();
		expect(back).not.toHaveBeenCalled();
		expect(goto).toHaveBeenCalledWith('/circles', { replaceState: true });
	});

	it('системная кнопка получит копию: armEntryGuard не верит одной карте', async () => {
		const first = await import('./up');
		push('/settings', first);
		push('/settings/app', first);

		const fresh = await reloadDocument(1);
		await fresh.armEntryGuard(new URL('/settings/app', location.origin));

		// Позади настоящего экрана нет — ставим запись-копию, с которой
		// системная «Назад» уйдёт к родителю, а не в пустоту.
		expect(pushState).toHaveBeenCalledTimes(1);
	});

	it('goUp идёт к родителю, если прошлый экран есть только в карте', async () => {
		const first = await import('./up');
		push('/settings', first);
		push('/settings/app', first);

		const fresh = await reloadDocument(1);
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});

		await fresh.goUp('/settings');

		expect(back).not.toHaveBeenCalled();
		expect(goto).toHaveBeenCalledWith('/settings', { replaceState: true });
	});

	it('улица после перезапуска остаётся на месте и ставит копию', async () => {
		const first = await import('./up');
		push('/circles', first);

		const fresh = await reloadDocument(1);
		const armed = await fresh.armStreetGuard(new URL('/circles', location.origin));

		expect(armed).toBe(true);
		expect(pushState).toHaveBeenCalledTimes(1);
	});

	it('настоящая история из прошлого документа шагу не мешает', async () => {
		const first = await import('./up');
		push('/settings', first);
		push('/settings/app', first);

		// Загрузка в окне, где позади остались две записи (перезагрузка
		// страницы, переход по ссылке) — шаг по истории по-прежнему верен.
		const fresh = await reloadDocument(3);
		const back = vi.spyOn(history, 'back').mockImplementation(() => {});

		await fresh.navigateBack();

		expect(back).toHaveBeenCalledTimes(1);
		expect(goto).not.toHaveBeenCalled();
	});
});

// C166: прямая ссылка на /pay может сразу заменить страницу улицей.
// Копия за время загрузки статуса оставила бы исходный /pay в истории.
it('C166 — не создаёт копию записи прямого входа на /pay', async () => {
	const fresh = await reloadDocument(1);
	push('/pay', fresh);
	const armed = await fresh.armEntryGuard(new URL('/pay', location.origin));
	expect(armed).toBe(false);
	expect(pushState).not.toHaveBeenCalled();
});
