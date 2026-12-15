<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Action } from 'svelte/action';
	import ContextMenu from '$ui/overlays/ContextMenu.svelte';
	import { copyText } from '$lib/clipboard';
	import { rightClickMenusEnabled } from '$lib/desktop/contextmenu';

	let {
		author,
		text,
		media,
		reactions,
		comments,
		headerRight,
		queued = false,
		onclick,
		/** Текст записи словами — для «Копировать текст» (план 80, шаг 1). */
		copyTextValue,
		/** Ссылка на запись — для «Копировать ссылку». */
		copyLink,
		class: className = '',
		style = '',
		...rest
	}: {
		author?: Snippet;
		text?: Snippet;
		media?: Snippet;
		reactions?: Snippet;
		comments?: Snippet;
		headerRight?: Snippet;
		queued?: boolean;
		onclick?: () => void;
		copyTextValue?: string;
		copyLink?: string;
		class?: string;
		style?: string;
		[key: string]: unknown;
	} = $props();

	const bindOpen: Action<HTMLElement, (() => void) | undefined> = (node, fn) => {
		let current = fn;
		function onClick(e: MouseEvent) {
			if (!current) return;
			const target = e.target as HTMLElement;
			if (target.closest('button, a, input, textarea, select, label, .rxpick')) return;
			current();
		}
		node.addEventListener('click', onClick);
		return {
			update(next) {
				current = next;
			},
			destroy() {
				node.removeEventListener('click', onClick);
			}
		};
	};

	// Контекстное меню записи (план 80, шаг 1): правый щелчок на тексте —
	// «Копировать текст» и «Копировать ссылку». Меню правки в полях ввода
	// остаётся системным (решение владельца 08.12, пункт 4).
	let menuOpen = $state(false);
	let menuX = $state(0);
	let menuY = $state(0);

	const items = $derived(
		[
			copyTextValue ? { id: 'copy-text', label: 'Копировать текст' } : null,
			copyLink ? { id: 'copy-link', label: 'Копировать ссылку' } : null
		].filter((item): item is { id: string; label: string } => item !== null)
	);

	function onContextMenu(e: MouseEvent) {
		if (!rightClickMenusEnabled() || !items.length) return;
		e.preventDefault();
		menuX = e.clientX;
		menuY = e.clientY;
		menuOpen = true;
	}

	function onSelect(id: string) {
		if (id === 'copy-text' && copyTextValue) void copyText(copyTextValue);
		if (id === 'copy-link' && copyLink) void copyText(copyLink);
	}
</script>

<div
	class="post {queued ? 'q' : ''} {className}"
	{...rest}
	{style}
	use:bindOpen={onclick}
	oncontextmenu={onContextMenu}
>
	{#if author || headerRight}
		<div class="pa">
			{@render author?.()}
			{@render headerRight?.()}
		</div>
	{/if}
	{#if text}
		<!-- В одну строку: с pre-wrap перенос разметки стал бы пустой строкой. -->
		<div class="pt">{@render text()}</div>
	{/if}
	{@render media?.()}
	{@render reactions?.()}
	{@render comments?.()}
</div>

{#if menuOpen}
	<ContextMenu {items} bind:open={menuOpen} x={menuX} y={menuY} onselect={onSelect} />
{/if}
