<script lang="ts">
	import { modal } from '$lib/a11y/modal';
	import type { Snippet } from 'svelte';

	let {
		children,
		label,
		ondismiss,
		/** По центру экрана: карточка профиля, а не полоса снизу. */
		center = false,
		/** Куда ставить фокус при открытии: `container` — на сам диалог. */
		initialFocus = 'first',
		class: className = '',
		style = ''
	}: {
		children: Snippet;
		/** Имя для читалки (`aria-label`). */
		label?: string;
		/** Задан — диалог модален: фокус внутри, Escape закрывает (UI-1). */
		ondismiss?: () => void;
		center?: boolean;
		initialFocus?: 'first' | 'last' | 'container';
		class?: string;
		style?: string;
	} = $props();
</script>

<div
	class="dlg {center ? 'center' : ''} {className}"
	{style}
	role={ondismiss ? 'dialog' : undefined}
	aria-modal={ondismiss ? 'true' : undefined}
	aria-label={label}
	use:modal={{ ondismiss, initialFocus }}
>
	{@render children()}
</div>
