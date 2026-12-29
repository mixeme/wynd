<script lang="ts">
	import Mark from '$ui/Mark.svelte';
	import {
		pullHeight,
		pullMarkHeight,
		pullVisible,
		type PullState
	} from '$lib/gestures/pullToRefresh';

	// Полоса «потянуть, чтобы обновить» (3.5; план 47, 2.8): знак
	// дорисовывается вместе с жестом и держится, пока идёт обновление.
	// Жест ведёт контроллер `PullRefresh` из `$lib/gestures/pullRefresh.svelte`.
	let { pull }: { pull: PullState } = $props();
</script>

<!-- За пальцем полоса идёт без перехода (1:1); после отпускания и в конце
     обновления плавно возвращается вверх (C259). -->
{#if pullVisible(pull)}
	<div
		class="ptr"
		class:ptr-smooth={pull.phase !== 'pulling'}
		style:height="{pullHeight(pull)}px"
		aria-hidden="true"
	>
		<div
			class="ptr-mark"
			class:ptr-smooth={pull.phase !== 'pulling'}
			style:height="{pullMarkHeight(pull)}px"
		>
			<Mark />
		</div>
	</div>
{/if}

<style>
	.ptr-smooth {
		transition: height var(--anim-ptr-return-dur, 240ms) cubic-bezier(0.22, 0.61, 0.36, 1);
	}
	@media (prefers-reduced-motion: reduce) {
		.ptr-smooth {
			transition: none;
		}
	}
</style>
