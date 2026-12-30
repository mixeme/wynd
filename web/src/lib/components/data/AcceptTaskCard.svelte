<script lang="ts">
	import type { Snippet } from 'svelte';
	import Meter from '$ui/forms/Meter.svelte';

	// Единая карточка задачи принятия круга (C253, план
	// docs/plans/c253-accept-tasks.plan.md). Все состояния задачи рисуются на
	// ней одной: та же шапка с кругом и плашкой состояния, текст/полоса/поле
	// состояния в теле и нужные только этому состоянию кнопки в подвале.
	// Отдельных самобытных экранов для состояний задачи нет.
	let {
		kind,
		title,
		initial,
		color,
		statusLabel,
		tone = 'pending',
		text = '',
		progress,
		children,
		actions,
		class: className = ''
	}: {
		/** Вид работы: «Оживление из архива», «Перенос с другого сервера». */
		kind: string;
		/** Имя круга. */
		title: string;
		initial: string;
		/** CSS-цвет плитки круга и главной кнопки. */
		color?: string;
		/** Короткое состояние в плашке. */
		statusLabel: string;
		tone?: 'pending' | 'active' | 'done' | 'bad';
		/** Основное пояснение состояния (можно пустым, если всё в children). */
		text?: string;
		/** Доля выполненного (0..1); без неё полосы нет. */
		progress?: number;
		/** Содержимое состояния внутри карточки (поле размера и т.п.). */
		children?: Snippet;
		/** Кнопки действий этого состояния внутри карточки. */
		actions?: Snippet;
		class?: string;
	} = $props();
</script>

<div
	class="task-card {className}"
	style:--task-c={color || 'var(--ink)'}
	style:--c={color || 'var(--teal)'}
>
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
		{#if text}
			<div class="task-text">{text}</div>
		{/if}
		{#if children}
			<div class="task-extra">
				{@render children()}
			</div>
		{/if}
		{#if progress !== undefined}
			<div class="task-meter">
				<Meter value={progress} max={1} color={color || 'var(--teal)'} />
			</div>
		{/if}
	</div>
	{#if actions}
		<div class="task-foot">
			{@render actions()}
		</div>
	{/if}
</div>
