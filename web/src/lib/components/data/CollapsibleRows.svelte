<script lang="ts">
	import type { Snippet } from 'svelte';

	// План 82, шаг 2: раскрывающийся блок строк под нажимаемой строкой
	// («Серверы»: карточка сервера и её пункты). Слайд по высоте
	// (grid 0fr → 1fr): строки остаются в DOM, видимость — класс .open,
	// иначе анимировать нечем. `prefers-reduced-motion` гасит переход.
	let {
		open,
		children
	}: {
		open: boolean;
		children: Snippet;
	} = $props();
</script>

<div class="srv-rows" class:open>
	<div class="srv-rows-inner">
		{@render children()}
	</div>
</div>
