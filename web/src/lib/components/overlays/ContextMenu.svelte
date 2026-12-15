<script lang="ts">
	import { modal } from '$lib/a11y/modal';
	import type { Snippet } from 'svelte';

	export interface ContextMenuItem {
		id: string;
		label: string;
		danger?: boolean;
		disabled?: boolean;
	}

	let {
		items,
		open = $bindable(false),
		x = 0,
		y = 0,
		onselect,
		ondismiss
	}: {
		items: ContextMenuItem[];
		open?: boolean;
		x?: number;
		y?: number;
		onselect?: (id: string) => void;
		ondismiss?: () => void;
	} = $props();

	function close() {
		open = false;
		ondismiss?.();
	}
	function pick(id: string) {
		onselect?.(id);
		close();
	}
</script>

{#if open}
	<div class="ctx-backdrop" role="presentation" onclick={close} oncontextmenu={(e) => e.preventDefault()}></div>
	<div
		class="ctx-menu"
		role="menu"
		aria-label="Контекстное меню"
		style="left:{x}px;top:{y}px"
		use:modal={{ ondismiss: close }}
	>
		{#each items as item (item.id)}
			<button
				type="button"
				class="ctx-item"
				class:danger={item.danger}
				disabled={item.disabled}
				role="menuitem"
				onclick={() => pick(item.id)}
			>
				{item.label}
			</button>
		{/each}
	</div>
{/if}

<style>
	.ctx-backdrop {
		position: fixed;
		inset: 0;
		z-index: 40;
	}
	.ctx-menu {
		position: fixed;
		z-index: 41;
		min-width: 180px;
		padding: 4px;
		border: 1px solid var(--line, #d9d2c3);
		border-radius: 8px;
		background: var(--paper, #f4f0e9);
		box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.ctx-item {
		text-align: left;
		padding: 6px 10px;
		border: 0;
		border-radius: 6px;
		background: transparent;
		cursor: pointer;
		font: inherit;
		color: inherit;
	}
	.ctx-item:hover {
		background: var(--hover-veil, rgba(0, 0, 0, 0.06));
	}
	.ctx-item:active {
		background: var(--press-veil, rgba(0, 0, 0, 0.1));
	}
	.ctx-item.danger {
		color: var(--color-error, #b00020);
	}
	.ctx-item:disabled {
		opacity: 0.4;
		cursor: default;
	}
</style>
