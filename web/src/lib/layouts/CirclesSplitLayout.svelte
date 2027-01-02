<script lang="ts">
	import { onMount } from 'svelte';
	import EmptyState from '$ui/data/EmptyState.svelte';
	import PhoneFrame from '$ui/chrome/PhoneFrame.svelte';
	import type { Snippet } from 'svelte';

	// План 76: широкое окно — у раздела своя левая колонка, справа выбранное.
	// Каркас общий: колонки прокручиваются сами. Ширина левой панели по
	// умолчанию 340 px, меняется перетаскиванием разделителя и запоминается
	// в localStorage. Телефон сюда не попадает: вызывается только когда
	// ширина позволяет.
	let {
		sidebar,
		empty = false,
		emptyTitle = 'Выберите круг',
		emptyText = 'Откройте круг в списке слева — он появится здесь.',
		ladder = false,
		emptyActions,
		emptyContent,
		children
	}: {
		sidebar: Snippet;
		/** Ничего не выбрано: справа пусто, первый сам не открывается. */
		empty?: boolean;
		emptyTitle?: string;
		emptyText?: string;
		/** План 89: лестница ширины списка кругов по ширине окна (76 / 200 / штатная). */
		ladder?: boolean;
		/** Действия в пустой правой панели (кадр приветствия пустой улицы). */
		emptyActions?: Snippet;
		/** Полное содержимое пустой правой панели вместо стандартного заглушка-текста. */
		emptyContent?: Snippet;
		children: Snippet;
	} = $props();

	const STORAGE_KEY = 'wynd:split-side-width';
	/** Ниже — строка круга обрезается до бессмысленного; выше — правая панель уже телефонной. */
	const MIN_WIDTH = 240;
	const MAX_WIDTH = 560;
	const DEFAULT_WIDTH = 340;
	/** Стрелки клавиатуры меняют ширину этим шагом. */
	const KEY_STEP = 20;

	let sideWidth = $state(DEFAULT_WIDTH);
	let dragging = $state(false);
	let dragStartX = 0;
	let dragStartWidth = 0;

	/** Ширина не выходит за пределы ни в сохранении, ни при перетаскивании. */
	function clamp(width: number): number {
		return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(width)));
	}

	function remember(width: number) {
		try {
			localStorage.setItem(STORAGE_KEY, String(width));
		} catch {
			// Приватный режим: ширина живёт до перезагрузки, это не ошибка.
		}
	}

	onMount(() => {
		let saved = NaN;
		try {
			saved = Number.parseInt(localStorage.getItem(STORAGE_KEY) ?? '', 10);
		} catch {
			// Нет доступа к localStorage — остаётся ширина по умолчанию.
		}
		if (Number.isFinite(saved)) sideWidth = clamp(saved);
	});

	// Курсор и запрет выделения на время перетаскивания — на <body>, чтобы
	// dragging не срывался, когда указатель уходит за разделитель.
	$effect(() => {
		if (!dragging || typeof document === 'undefined') return;
		const { body } = document;
		const cursor = body.style.cursor;
		const select = body.style.userSelect;
		body.style.cursor = 'col-resize';
		body.style.userSelect = 'none';
		return () => {
			body.style.cursor = cursor;
			body.style.userSelect = select;
		};
	});

	function onPointerDown(e: PointerEvent) {
		// Только основная кнопка мыши; касание тоже приходит как pointer.
		if (e.button !== 0) return;
		e.preventDefault();
		dragging = true;
		dragStartX = e.clientX;
		dragStartWidth = sideWidth;
		// Захват указателя не обязателен: без него перетаскивание тоже идёт,
		// пока курсор над разделителем. jsdom и старые WebView его не знают.
		try {
			(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
		} catch {
			// Нет активного указателя — обычный захват не нужен.
		}
	}

	function onPointerMove(e: PointerEvent) {
		if (!dragging) return;
		sideWidth = clamp(dragStartWidth + (e.clientX - dragStartX));
	}

	function onPointerUp(e: PointerEvent) {
		if (!dragging) return;
		dragging = false;
		try {
			(e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
		} catch {
			// Указатель уже отпущен — освобождать нечего.
		}
		remember(sideWidth);
	}

	function onKeyDown(e: KeyboardEvent) {
		if (e.key === 'ArrowLeft') {
			sideWidth = clamp(sideWidth - KEY_STEP);
		} else if (e.key === 'ArrowRight') {
			sideWidth = clamp(sideWidth + KEY_STEP);
		} else if (e.key === 'Home') {
			sideWidth = DEFAULT_WIDTH;
		} else {
			return;
		}
		e.preventDefault();
		remember(sideWidth);
	}
</script>

<PhoneFrame app class={`split${ladder ? ' side-ladder' : ''}`}>
	<aside class="split-side" style:--split-side-w="{sideWidth}px">{@render sidebar()}</aside>
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<!-- Разделитель панелей: тянется мышью или стрелками клавиатуры. -->
	<div
		class="split-divider"
		class:dragging
		role="separator"
		aria-orientation="vertical"
		aria-label="Ширина списка"
		aria-valuemin={MIN_WIDTH}
		aria-valuemax={MAX_WIDTH}
		aria-valuenow={sideWidth}
		tabindex="0"
		onpointerdown={onPointerDown}
		onpointermove={onPointerMove}
		onpointerup={onPointerUp}
		onpointercancel={onPointerUp}
		onkeydown={onKeyDown}
		ondblclick={() => {
			sideWidth = DEFAULT_WIDTH;
			remember(sideWidth);
		}}
	></div>
	<div class="split-main">
		{#if empty}
			<div
				class="split-empty"
				class:has-actions={Boolean(emptyActions || emptyContent)}
				class:street-welcome-full={Boolean(emptyContent)}
			>
				{#if emptyContent}
					{@render emptyContent()}
				{:else}
					<EmptyState place="tab" title={emptyTitle} actions={emptyActions}>{emptyText}</EmptyState>
				{/if}
			</div>
		{:else}
			{@render children()}
		{/if}
	</div>
</PhoneFrame>
