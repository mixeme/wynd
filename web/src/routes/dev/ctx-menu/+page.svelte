<script lang="ts">
	import ContextMenu from '$lib/components/overlays/ContextMenu.svelte';

	const items = [
		{ id: 'copy-text', label: 'Копировать текст' },
		{ id: 'copy-link', label: 'Копировать ссылку' },
		{ id: 'edit', label: 'Править' },
		{ id: 'delete', label: 'Удалить', danger: true }
	];

	let open = $state(false);
	let x = $state(0);
	let y = $state(0);
	function show(e: MouseEvent) {
		e.preventDefault();
		x = e.clientX;
		y = e.clientY;
		open = true;
	}
</script>

<div class="p-24">
	<h3>Контекстное меню — smoke</h3>
	<p class="mt-8">Правый щелчок по строке ниже открывает меню.</p>
	<div class="row2 mt-16" oncontextmenu={show} role="button" tabindex="0">Строка с действием</div>
</div>

<ContextMenu {items} bind:open {x} {y} onselect={(id) => console.log('selected', id)} />
