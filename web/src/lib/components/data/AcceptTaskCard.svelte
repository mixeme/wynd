<script lang="ts">
	import Button from '$ui/forms/Button.svelte';
	import Meter from '$ui/forms/Meter.svelte';

	// Карточка задачи принятия круга на «Принять круг» (C253, план
	// docs/plans/c253-accept-tasks.plan.md). Не строка меню: круг с цветной
	// плиткой, вид работы, состояние, пояснение и своя кнопка внутри карточки.
	// Несколько задач ставятся вертикально одна под другой.
	let {
		kind,
		title,
		initial,
		color,
		statusLabel,
		tone = 'pending',
		text,
		progress,
		actionLabel,
		onaction,
		class: className = ''
	}: {
		/** Вид работы: «Оживление из архива», «Перенос с другого сервера». */
		kind: string;
		/** Имя круга. */
		title: string;
		initial: string;
		/** CSS-цвет плитки круга. */
		color?: string;
		/** Короткое состояние в плашке: «Место попросили», «Идёт перенос». */
		statusLabel: string;
		tone?: 'pending' | 'active';
		text: string;
		/** Доля выполненного (0..1) для идущего переноса; без неё полосы нет. */
		progress?: number;
		actionLabel: string;
		onaction: () => void;
		class?: string;
	} = $props();
</script>

<div class="task-card {className}" style:--task-c={color || 'var(--ink)'}>
	<div class="task-card-main">
		<div class="task-card-top">
			<div class="task-av" aria-hidden="true">{initial}</div>
			<div class="task-head-text">
				<div class="task-kind">{kind}</div>
				<div class="task-name">{title}</div>
			</div>
			<div class="task-pill task-pill-{tone}">
				<span class="task-dot"></span>{statusLabel}
			</div>
		</div>
		<div class="task-text">{text}</div>
		{#if progress !== undefined}
			<div class="task-meter">
				<Meter value={progress} max={1} color={color || 'var(--teal)'} />
			</div>
		{/if}
	</div>
	<div class="task-foot">
		<Button class="task-btn" onclick={() => onaction()}>{actionLabel}</Button>
	</div>
</div>
