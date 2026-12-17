<script lang="ts">
	import Avatar from '$ui/data/Avatar.svelte';
	import IconButton from '$ui/forms/IconButton.svelte';
	import ContextMenu from '$ui/overlays/ContextMenu.svelte';
	import { copyText } from '$lib/clipboard';
	import { rightClickMenusEnabled } from '$lib/desktop/contextmenu';
	import type { Snippet } from 'svelte';

	let {
		initial,
		name,
		color,
		src,
		queued = false,
		time,
		children,
		onedit,
		ondelete,
		/** Текст комментария словами — для «Копировать текст» (план 80, шаг 1). */
		copyTextValue,
		bare = false,
		class: className = '',
		style = ''
	}: {
		initial: string;
		name: string;
		color?: string;
		src?: string;
		queued?: boolean;
		time: Snippet;
		children: Snippet;
		onedit?: () => void;
		ondelete?: () => void;
		copyTextValue?: string;
		/** Без колонки действий: строка-ссылка («Отклики»), не тред. В треде
		 *  колонка стоит всегда — текст одной ширины у своих и чужих. */
		bare?: boolean;
		class?: string;
		style?: string;
	} = $props();

	// Контекстное меню комментария (план 80, шаг 1): «Копировать текст».
	// Меню правки в полях ввода остаётся системным (решение владельца 08.12).
	let menuOpen = $state(false);
	let menuX = $state(0);
	let menuY = $state(0);

	function onContextMenu(e: MouseEvent) {
		if (!rightClickMenusEnabled() || !copyTextValue) return;
		e.preventDefault();
		menuX = e.clientX;
		menuY = e.clientY;
		menuOpen = true;
	}
</script>

<div
	class="cmt {className}"
	class:q={queued}
	{style}
	role="presentation"
	oncontextmenu={onContextMenu}
>
	<Avatar {initial} {color} {src} />
	<div class="g">
		<div class="who">
			<b>{name}</b>
			<span class="tm">{@render time()}</span>
		</div>
		{@render children()}
	</div>
	{#if !bare}
		<div class="acts">
			{#if onedit}
				<IconButton name="edit" label="Править" size="sm" onclick={() => onedit()} />
			{/if}
			{#if ondelete}
				<IconButton name="trash" label="Удалить" size="sm" onclick={() => ondelete()} />
			{/if}
		</div>
	{/if}
</div>

{#if menuOpen}
	<ContextMenu
		items={[{ id: 'copy-text', label: 'Копировать текст' }]}
		bind:open={menuOpen}
		x={menuX}
		y={menuY}
		onselect={(id) => {
			if (id === 'copy-text' && copyTextValue) void copyText(copyTextValue);
		}}
	/>
{/if}
