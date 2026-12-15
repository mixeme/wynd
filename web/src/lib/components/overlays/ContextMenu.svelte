<script lang="ts">
	import { modal } from '$lib/a11y/modal';

	// Своё контекстное меню (план 80, шаг 1; задача-пробел Wynd UI).
	// Появляется у курсора по правому щелчку: «Копировать текст»,
	// «Копировать ссылку». Меню правки в полях ввода остаётся системным
	// (решение владельца 08.12, пункт 4) — этот компонент его не заменяет.
	//
	// Позиция — от точки щелчка; у края экрана меню разворачивается внутрь,
	// чтобы не уехать за вьюпорт. Клавиатура: стрелки ходят по пунктам,
	// Escape и Tab закрывают (как у меню плюса, UI-3).

	export interface ContextMenuItem {
		id: string;
		label: string;
		/** Опасное действие — цвет ошибки. */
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
		/** Точка открытия в координатах вьюпорта (clientX/clientY). */
		x?: number;
		y?: number;
		onselect?: (id: string) => void;
		ondismiss?: () => void;
	} = $props();

	/** Ширина/высота меню для разворота у края; до замера — оценка. */
	const ESTIMATED_WIDTH = 200;
	const ESTIMATED_ITEM_HEIGHT = 38;
	const EDGE = 8;

	let menuEl = $state<HTMLDivElement | null>(null);
	let measured = $state({ width: 0, height: 0 });

	const height = $derived(
		measured.height || items.length * ESTIMATED_ITEM_HEIGHT + 8
	);
	const width = $derived(measured.width || ESTIMATED_WIDTH);

	// Меню не выходит за вьюпорт: у правого и нижнего края растёт влево/вверх.
	const left = $derived(
		typeof window === 'undefined'
			? x
			: Math.max(EDGE, Math.min(x, window.innerWidth - width - EDGE))
	);
	const top = $derived(
		typeof window === 'undefined'
			? y
			: Math.max(EDGE, Math.min(y, window.innerHeight - height - EDGE))
	);

	function close() {
		open = false;
		ondismiss?.();
	}

	function pick(item: ContextMenuItem) {
		if (item.disabled) return;
		onselect?.(item.id);
		close();
	}

	function enabledItems(): HTMLButtonElement[] {
		return [...(menuEl?.querySelectorAll<HTMLButtonElement>('.ctx-item') ?? [])].filter(
			(el) => !el.disabled
		);
	}

	// Открытое меню забирает фокус на себя (не на первый пункт): читалка
	// слышит меню, стрелки ходят по пунктам. Кольцо фокуса на пункте при
	// открытии мышью не нужно — оно появляется только при ходьбе Tab.
	$effect(() => {
		if (!open || !menuEl) return;
		const el = menuEl;
		requestAnimationFrame(() => {
			const rect = el.getBoundingClientRect();
			measured = { width: rect.width, height: rect.height };
			el.focus();
		});
	});

	function onKeydown(e: KeyboardEvent) {
		if (!open) return;
		if (e.key === 'Escape' || e.key === 'Tab') {
			e.preventDefault();
			close();
			return;
		}
		if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
		const list = enabledItems();
		if (!list.length) return;
		e.preventDefault();
		const idx = list.indexOf(document.activeElement as HTMLButtonElement);
		const step = e.key === 'ArrowDown' ? 1 : -1;
		list[(idx + step + list.length) % list.length].focus();
	}
</script>

<svelte:window onkeydown={onKeydown} />

{#if open}
	<!-- Подложка ловит нажатие мимо меню; правый щелчок по ней меню не
	     переоткрывает, а закрывает (как второе нажатие по строке). -->
	<button
		type="button"
		class="ctx-backdrop"
		aria-label="Закрыть меню"
		onclick={close}
		oncontextmenu={(e) => {
			e.preventDefault();
			close();
		}}
	></button>
	<div
		class="ctx-menu"
		role="menu"
		aria-label="Действия"
		bind:this={menuEl}
		style="left:{left}px;top:{top}px"
		use:modal={{ ondismiss: close }}
	>
		{#each items as item (item.id)}
			<button
				type="button"
				class="ctx-item"
				class:danger={item.danger}
				disabled={item.disabled}
				role="menuitem"
				onclick={() => pick(item)}
			>
				{item.label}
			</button>
		{/each}
	</div>
{/if}

<style>
	/* Подложка прозрачна: меню поверх любого экрана, но без затемнения —
	   контекстное меню не модальный диалог, экран остаётся виден. */
	.ctx-backdrop {
		position: fixed;
		inset: 0;
		z-index: 44;
		border: 0;
		padding: 0;
		background: transparent;
		cursor: default;
	}
	.ctx-menu {
		position: fixed;
		z-index: 45;
		min-width: 180px;
		padding: 4px;
		border: 1px solid var(--line);
		border-radius: 14px;
		background: var(--card);
		box-shadow: 0 6px 18px rgba(0, 0, 0, 0.12);
		display: flex;
		flex-direction: column;
		overflow: hidden;
		outline: none;
	}
	.ctx-item {
		display: block;
		width: 100%;
		padding: 9px 12px;
		border: 0;
		border-radius: 10px;
		background: none;
		color: var(--ink);
		font: inherit;
		font-weight: 600;
		text-align: left;
		cursor: pointer;
	}
	.ctx-item.danger {
		color: #b5482f;
	}
	.ctx-item:disabled {
		opacity: 0.45;
		cursor: default;
	}
	/* Подсветка — та же вуаль, что у меню плюса (план 80, шаг 2): только
	   на мыши, текст и размеры не меняются. */
	@media (hover: hover) and (pointer: fine) {
		.ctx-item:not(:disabled):hover {
			background-image: linear-gradient(var(--hover-veil), var(--hover-veil));
		}
		.ctx-item:not(:disabled):active {
			background-image: linear-gradient(var(--press-veil), var(--press-veil));
		}
	}
</style>
