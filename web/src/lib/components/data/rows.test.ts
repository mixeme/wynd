import { createRawSnippet, flushSync, mount, unmount, type Component } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import CircleRow from './CircleRow.svelte';
import MemberRow from './MemberRow.svelte';
import SearchResultRow from './SearchResultRow.svelte';
import ServerRow from './ServerRow.svelte';
import SettingsRow from './SettingsRow.svelte';

const snippet = (html: string) =>
	createRawSnippet(() => ({ render: () => html, setup: () => () => {} }));
const noop = () => {};

// Разметка строки без служебных комментариев Svelte и без пробелов между
// тегами (в flex-строке и между блоками они не видны): сравниваем то, что
// видит браузер.
function render<P extends Record<string, unknown>>(component: Component<P>, props: P): string {
	const target = document.createElement('div');
	const instance = mount(component, { target, props });
	flushSync();
	const html = target.innerHTML.replace(/<!--[^>]*-->/g, '').replace(/>\s+</g, '><');
	unmount(instance);
	return html;
}

// Инвариант (план 42, UI-5): четыре строки собраны на общей основе, и их
// разметка во всех вариантах та же, что до слияния, — слепки сняты со старых
// компонентов. Меняется разметка — меняется и слепок, осознанно.
describe('row components markup', () => {
	it('ServerRow: удаление отдельно от выбора, без вложенных кнопок', () => {
		const target = document.createElement('div');
		const choose = vi.fn(),
			remove = vi.fn();
		const instance = mount(ServerRow, {
			target,
			props: {
				name: 'Дом',
				subtitle: 'wynd.example',
				onclick: choose,
				onremove: remove
			}
		});
		flushSync();
		expect(target.querySelector('button button')).toBeNull();
		(target.querySelector('.ib') as HTMLButtonElement).click();
		expect(remove).toHaveBeenCalledOnce();
		expect(choose).not.toHaveBeenCalled();
		(target.querySelector('.row2') as HTMLButtonElement).click();
		expect(choose).toHaveBeenCalledOnce();
		unmount(instance);
	});
	// Подтверждённые сведения не исчезают из-за потери связи.
	it('ServerRow: связь заменяет только третью строку', () => {
		const html = render(ServerRow, {
			name: 'Дом',
			subtitle: 'wynd.example',
			detail: 'Квота по умолчанию 3 ГБ',
			connection: 'unavailable' as const,
			gdpr: true,
			card: true
		});
		expect(html).toContain('wynd.example');
		expect(html).toContain('GDPR');
		expect(html).toContain('Сервер не отвечает');
		expect(html).not.toContain('Квота по умолчанию');
	});
	// C123, §34: устаревший сервер предупреждает о функциях, а не «не отвечает».
	it('ServerRow: устаревший сервер предупреждает о функциях', () => {
		const html = render(ServerRow, {
			name: 'Дом',
			subtitle: 'wynd.example',
			connection: 'outdated' as const,
			card: true
		});
		expect(html).toContain('Сервер устарел — не все функции доступны');
		expect(html).not.toContain('Сервер не отвечает');
	});
	it('ServerRow: неизвестное имя не дублирует адрес', () => {
		const html = render(ServerRow, { name: 'wynd.example', subtitle: 'wynd.example' });
		expect(html.match(/wynd\.example/g)).toHaveLength(1);
	});
	it('ServerRow: карточки с действием и без занимают одинаковую ширину', () => {
		for (const onclick of [undefined, noop]) {
			expect(
				render(ServerRow, { name: 'Дом', subtitle: 'wynd.example', card: true, onclick })
			).toMatch(/width:\s*calc\(100% - 32px\)/);
		}
	});
	it('ServerRow', () => {
		for (const variant of ['select', 'ok', 'warn', 'info'] as const) {
			for (const onclick of [undefined, noop]) {
				for (const card of [false, true]) {
					expect(
						render(ServerRow, {
							name: 'Дом',
							subtitle: 'wynd.example',
							variant,
							card,
							onclick,
							style: 'color: red'
						})
					).toMatchSnapshot(`${variant} click=${Boolean(onclick)} card=${card}`);
				}
			}
		}
	});

	it('ServerRow: значок GDPR у имени (1.10)', () => {
		const html = render(ServerRow, {
			name: 'Дом',
			subtitle: 'wynd.example',
			card: true,
			gdpr: true
		});
		expect(html).toContain('Дом<span class="gdpr">GDPR</span>');
		expect(render(ServerRow, { name: 'Дом', subtitle: 'wynd.example', card: true })).not.toContain(
			'GDPR'
		);
	});

	it('SettingsRow', () => {
		const cases: Array<[string, Record<string, unknown>]> = [
			['plain', { title: 'Имя' }],
			['subtitle', { title: 'Имя', subtitle: 'Аня' }],
			['icon value', { title: 'Имя', icon: 'user', value: 'Аня' }],
			['link', { title: 'Выйти', link: true }],
			['no chevron', { title: 'Имя', chevron: false }],
			['click', { title: 'Имя', subtitle: 'Аня', value: 'x', onclick: noop }],
			['click link', { title: 'Выйти', link: true, onclick: noop }],
			['control', { title: 'Звук', control: snippet('<span class="sw"></span>') }],
			[
				'control subtitle',
				{
					title: 'Звук',
					subtitle: 'в круге',
					icon: 'bell',
					control: snippet('<span class="sw"></span>')
				}
			],
			['control link', { title: 'Звук', link: true, control: snippet('<span class="sw"></span>') }]
		];
		for (const [name, props] of cases) {
			expect(
				render(SettingsRow as unknown as Component<Record<string, unknown>>, {
					class: 'c',
					style: 'color: red',
					...props
				})
			).toMatchSnapshot(name);
		}
	});

	it('MemberRow', () => {
		const cases: Array<[string, Record<string, unknown>]> = [
			['plain', { initial: 'А', name: 'Аня' }],
			[
				'subtitle faded',
				{ initial: 'А', name: 'Аня', subtitle: 'владелец', color: '#c47', faded: true }
			],
			['menu', { initial: 'А', name: 'Аня', menu: true, onmenu: noop }],
			[
				'click',
				{ initial: 'А', name: 'Аня', subtitle: 'x', onclick: noop, menu: true, onmenu: noop }
			],
			['click faded', { initial: 'А', name: 'Аня', onclick: noop, faded: true }]
		];
		for (const [name, props] of cases) {
			expect(
				render(MemberRow as unknown as Component<Record<string, unknown>>, {
					style: 'color: red',
					...props
				})
			).toMatchSnapshot(name);
		}
	});

	it('CircleRow', () => {
		const base = {
			initial: 'С',
			name: 'Семья',
			preview: 'Аня: привет',
			time: '12:30',
			style: 'color: red'
		};
		const cases: Array<[string, Record<string, unknown>]> = [
			['plain', {}],
			['badge color', { badge: 3, color: '#c47' }],
			['click', { onclick: noop, badge: 0 }],
			['card', { card: true, class: 'c' }],
			[
				'card click actions',
				{
					card: true,
					onclick: noop,
					actionLabel: 'В группу',
					onaction: noop,
					actionLabel2: 'Открепить',
					onaction2: noop
				}
			],
			['card action without handler', { card: true, actionLabel: 'В группу' }],
			['silent', { silent: 'dacha.example.ru', onclick: noop }],
			['closed', { closed: 'dacha.example.ru', onclick: noop }]
		];
		for (const [name, props] of cases) {
			expect(
				render(CircleRow as unknown as Component<Record<string, unknown>>, { ...base, ...props })
			).toMatchSnapshot(name);
		}
	});

	it('SearchResultRow', () => {
		const preview = snippet('<span>текст <b>найдено</b></span>');
		const cases: Array<[string, Record<string, unknown>]> = [
			['plain', {}],
			['thumb placeholder', { thumb: true }],
			['thumb variant', { thumb: true, thumbVariant: 'p3' }],
			['thumb url', { thumb: true, thumbUrl: 'blob:x' }],
			['click thumb url', { thumb: true, thumbUrl: 'blob:x', onclick: noop }],
			['click', { onclick: noop }]
		];
		for (const [name, props] of cases) {
			expect(
				render(SearchResultRow as unknown as Component<Record<string, unknown>>, {
					author: 'Аня',
					time: 'вчера',
					preview,
					style: 'color: red',
					...props
				})
			).toMatchSnapshot(name);
		}
	});
});
