import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkFirstFrameReturn, checkFontEarlyLoad } from '../../scripts/first-frame-guard.mjs';

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function tree(files: Record<string, string>): string {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wynd-first-frame-'));
	const web = path.join(root, 'web');
	for (const [rel, text] of Object.entries(files)) {
		const abs = path.join(web, rel);
		fs.mkdirSync(path.dirname(abs), { recursive: true });
		fs.writeFileSync(abs, text);
	}
	return web;
}

const PAGE = 'src/routes/circles/[id]/search/+page.svelte';
const SCOPE = 'src/lib/journal/search-scope.ts';
const FIELD = 'src/lib/components/forms/SearchField.svelte';

const healthy = {
	[PAGE]: `const remembered = recallSearchScreen(memoryKey());
let loading = $state(false);
let hits = $state(remembered?.hits ?? []);
$effect(() => { rememberSearchScreen(memoryKey(), { hits, loading }); });
`,
	[SCOPE]: `export function noteArrival(type) { arrival = type === 'popstate' ? 'popstate' : 'other'; }
export function searchFocusAfterNavigation(path) { if (arrival === 'popstate') return false; return true; }
`,
	[FIELD]: `onMount(() => { if (autofocus && searchFocusAfterNavigation(window.location.pathname)) input?.focus(); });
`
};

// C160: без памяти кадра возврат с записи показывал «Ищем…» и пустое место,
// а повторный фокус поля в PWA Firefox поднимал клавиатуру.
describe('сторож первого кадра возврата', () => {
	it('ловит пропавшую память кадра и фокус без гейта', () => {
		const web = tree({
			[PAGE]: `let hits = $state([]);
$effect(() => { void reload(); });
`,
			[SCOPE]: 'export function searchFocusAfterNavigation() { return true; }\n',
			[FIELD]: 'onMount(() => { input?.focus(); });\n'
		});
		const hits = checkFirstFrameReturn(web);
		expect(hits.some((h) => h.includes('recallSearchScreen'))).toBe(true);
		expect(hits.some((h) => h.includes('rememberSearchScreen'))).toBe(true);
		expect(hits.some((h) => h.includes('noteArrival'))).toBe(true);
		expect(hits.some((h) => h.includes('popstate'))).toBe(true);
		expect(hits.some((h) => h.includes('searchFocusAfterNavigation'))).toBe(true);
	});

	it('ловит память, вспомянутую после инициализации строк', () => {
		const web = tree({
			...healthy,
			[PAGE]: `let hits = $state([]);
const remembered = recallSearchScreen(memoryKey());
$effect(() => { rememberSearchScreen(memoryKey(), { hits }); });
`
		});
		const hits = checkFirstFrameReturn(web);
		expect(hits.some((h) => h.includes('после инициализации'))).toBe(true);
	});

	it('на нынешнем дереве возврат в поиск помнит кадр', () => {
		expect(checkFirstFrameReturn(webRoot)).toEqual([]);
	});
});

const APP_HTML = 'src/app.html';
const TOKENS = 'src/lib/styles/tokens.css';
const LAYOUT = 'src/routes/+layout.svelte';

function readSource(rel: string): string {
	return fs.readFileSync(path.join(webRoot, rel), 'utf8');
}

const realFontSources = {
	[APP_HTML]: readSource(APP_HTML),
	[TOKENS]: readSource(TOKENS),
	[LAYOUT]: readSource(LAYOUT)
};

// §56: пока @font-face жил в <svelte:head> +layout.svelte, первый кадр рисовался
// системным шрифтом и перерисовывался в Golos Text после монтирования макета.
describe('сторож ранней загрузки шрифта', () => {
	it('на нынешнем дереве правила шрифта статические, preload с crossorigin', () => {
		expect(checkFontEarlyLoad(webRoot)).toEqual([]);
		expect(checkFontEarlyLoad(tree(realFontSources))).toEqual([]);
	});

	it('ловит отсутствие preload и потерю crossorigin', () => {
		const noPreload = tree({
			...realFontSources,
			[APP_HTML]: realFontSources[APP_HTML].replace(
				/<link[^>]*GolosText-Variable-cyrillic\.woff2[\s\S]*?\/>/,
				''
			)
		});
		expect(checkFontEarlyLoad(noPreload).some((h) => h.includes('preload'))).toBe(true);

		const noCors = tree({
			...realFontSources,
			[APP_HTML]: realFontSources[APP_HTML].replace(
				/(href="\/fonts\/GolosText-Variable-latin\.woff2"[^>]*?)crossorigin/,
				'$1'
			)
		});
		expect(checkFontEarlyLoad(noCors).some((h) => h.includes('crossorigin'))).toBe(true);
	});

	it('ловит возврат @font-face в макет и пропажу из tokens.css', () => {
		const backInLayout = tree({
			...realFontSources,
			[LAYOUT]: `${realFontSources[LAYOUT]}\n<style>\n@font-face { font-family: 'Golos Text'; }\n</style>\n`
		});
		expect(checkFontEarlyLoad(backInLayout).some((h) => h.includes('+layout.svelte'))).toBe(true);

		const goneFromTokens = tree({
			...realFontSources,
			[TOKENS]: ':root { --ui: sans-serif; }\n'
		});
		expect(checkFontEarlyLoad(goneFromTokens).some((h) => h.includes(TOKENS))).toBe(true);
	});
});
