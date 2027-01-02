<script lang="ts">
	import { pushStatusColor } from '$lib/session/statusColor.svelte';
	import { CIRCLE_COLORS } from '$lib/theme/colors';
	import { rememberScroll, restoreScroll, scrollKey } from '$lib/navigation/scrollSpot';
	import { afterNavigate, beforeNavigate } from '$app/navigation';
	import { onDestroy } from 'svelte';
	import BackBar from '$ui/chrome/BackBar.svelte';
	import ComposeHeader from '$ui/chrome/ComposeHeader.svelte';
	import PhoneFrame from '$ui/chrome/PhoneFrame.svelte';
	import StatusBar from '$ui/chrome/StatusBar.svelte';
	import IconButton from '$ui/forms/IconButton.svelte';
	import type { CircleColor } from '$lib/theme/colors';
	import type { Snippet } from 'svelte';

	let {
		color,
		shell = false,
		dark = false,
		app = false,
		centered = false,
		height,
		class: className = '',
		title,
		circleTitle,
		subtitle,
		right,
		search,
		compact = false,
		barMinHeight,
		bar,
		compose = false,
		publishLabel = 'Опубликовать',
		cancelBack = false,
		canPublish = false,
		publishing = false,
		oncancel,
		onpublish,
		footer,
		onback,
		onright,
		children
	}: {
		color?: CircleColor;
		shell?: boolean;
		dark?: boolean;
		app?: boolean;
		/** Центрировать содержимое app-формы по высоте; при переполнении прокручивается с верха. */
		centered?: boolean | 'window' | 'compact';
		height?: string;
		class?: string;
		title?: string;
		circleTitle?: string;
		subtitle?: string;
		right?: string;
		search?: string;
		/** Уменьшает нижний отступ BackBar или убирает его в редакторе. */
		compact?: boolean;
		barMinHeight?: number;
		bar?: Snippet;
		compose?: boolean;
		publishLabel?: string;
		/** Слева стрелка «Назад» вместо «Отмена» (обложка дня, C44). */
		cancelBack?: boolean;
		canPublish?: boolean;
		publishing?: boolean;
		oncancel?: () => void;
		onpublish?: () => void;
		footer?: Snippet;
		onback?: () => void;
		onright?: () => void;
		children: Snippet;
	} = $props();

	// Строка состояния — в цвет шапки круга (C23): сливается с ней, как в приложении.
	$effect(() => {
		if (!(app && compose && color)) return;
		return pushStatusColor(CIRCLE_COLORS[color ?? 'terracotta'].hex);
	});

	// Прокрутка экрана: уходя — запомнить, вернувшись шагом назад — поставить.
	let formBody = $state<HTMLDivElement | undefined>();
	let stopRestore = () => {};
	beforeNavigate(({ from }) => {
		if (formBody && from?.url) rememberScroll(scrollKey(from.url), formBody.scrollTop);
	});
	afterNavigate(({ type, to }) => {
		stopRestore();
		if (type === 'popstate' && formBody && to?.url) {
			stopRestore = restoreScroll(formBody, scrollKey(to.url));
		}
	});
	onDestroy(() => stopRestore());
</script>

<PhoneFrame {color} {shell} {dark} {app} {height} class={className}>
	{#if !app}
		<StatusBar />
	{/if}
	{#if compose}
		<ComposeHeader
			{title}
			{cancelBack}
			{publishLabel}
			{canPublish}
			{publishing}
			{compact}
			{oncancel}
			{onpublish}
		/>
	{:else if circleTitle}
		<div class="cbar">
			<div class="top" style="justify-content:center">
				<!-- Вступающему (1.4) — к списку кругов; создателю (1.4 после 2.14) — к форме круга. -->
				{#if onback}
					<IconButton name="back" label="Назад" class="top-back" onclick={() => onback()} />
				{/if}
				<span class="t">{circleTitle}</span>
			</div>
		</div>
	{:else if bar}
		<BackBar {compact} minHeight={barMinHeight} {onback}>{@render bar()}</BackBar>
	{:else if color && subtitle}
		<div class="cbar">
			<div class="top">
				{#if onback}
					<IconButton name="back" label="Назад" onclick={() => onback()} />
				{/if}
				<span class="t">{title}</span>
				{#if right}
					<span class="rt" style="margin-left:auto;font-size:12.5px;color:rgba(255,255,255,.85)"
						>{right}</span
					>
				{/if}
			</div>
			<!-- Правило C98 (вариант A): вторая строка по центру блока 24 — 3 сверху и снизу. -->
			<div style="padding:3px 0;font-size:12.5px;line-height:18px;color:rgba(255,255,255,.85)">
				{subtitle}
			</div>
		</div>
	{:else}
		<BackBar {title} {right} {search} {compact} minHeight={barMinHeight} {onback} {onright} />
	{/if}
	{#if compose}
		<!-- Тело новой записи — прокручивается под шапкой «Отмена / Опубликовать»
		     (был класс экрана compose-body, план 47). -->
		<div class="compose-body">
			{@render children()}
		</div>
	{:else if app}
		<div
			class="form-body"
			class:center-body={centered === true}
			class:center-window-body={centered === 'window'}
			class:compact-top-body={centered === 'compact'}
			bind:this={formBody}
		>
			{@render children()}
		</div>
	{:else}
		{@render children()}
	{/if}
	{#if footer}
		{@render footer()}
	{/if}
</PhoneFrame>

<style>
	/* Центрирование через auto-распорки: при нехватке высоты auto становится 0,
	   верхний блок не обрезается и остаётся доступен прокруткой. Поля 16 px сверху
	   и снизу делают свободное место симметричным. */
	.form-body.center-body {
		display: flex;
		flex-direction: column;
		padding-top: 16px;
	}
	.form-body.center-body::before,
	.form-body.center-body::after,
	.form-body.center-window-body::before,
	.form-body.center-window-body::after {
		content: '';
		margin-top: auto;
		margin-bottom: auto;
	}
	/* Середина всего окна по видимым элементам: компенсируем высоту шапки (48 px)
	   нижним полем и 14 px верхнего поля карточки внутри резерва плашки. */
	.form-body.center-window-body {
		display: flex;
		flex-direction: column;
		padding-top: 16px;
		padding-bottom: 78px;
	}
	/* Верх формы с умеренным отступом 16 px под шапкой (без центрирования). */
	.form-body.compact-top-body {
		padding-top: 16px;
	}
</style>
