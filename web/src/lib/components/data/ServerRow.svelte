<script lang="ts">
	import Icon from '$ui/Icon.svelte';
	import IconButton from '$ui/forms/IconButton.svelte';
	import Row from '$ui/data/Row.svelte';
	import { OUTDATED_SERVER_CAPTION } from '$lib/instance/serverVersion';

	type ServerRowVariant = 'select' | 'ok' | 'warn' | 'info' | 'placeholder' | 'placeholder-dashed';

	let {
		name,
		subtitle,
		detail,
		connection,
		variant = 'info',
		card = false,
		gdpr,
		top = 14,
		reserveCaption = false,
		expanded,
		onclick,
		onremove,
		removeDisabled = false,
		class: className = '',
		style = ''
	}: {
		name: string;
		subtitle: string;
		/** Третья строка: сведения по контексту или состояние связи (план 56). */
		detail?: string;
		/** Состояние связи заменяет третью строку, сохраняя имя и адрес. */
		connection?: 'checking' | 'unavailable' | 'outdated';
		/**
		 * Вид карточки: select — выбор, ok — галочка, warn — «!», info — без хвоста;
		 * placeholder — нейтральная заглушка пустого адреса (приглушённый текст),
		 * placeholder-dashed — та же заглушка с пунктирной рамкой и без фона.
		 */
		variant?: ServerRowVariant;
		card?: boolean;
		/**
		 * Значок «GDPR» у имени (1.2): администратор разрешил уходящим стирать
		 * имена и фото (9.4). Свойство сервера — стоит везде, где виден сервер.
		 */
		gdpr?: boolean;
		/** Верхний отступ карточки, px: 0 — сразу под подписью поля («Сервер» на 1.1). */
		top?: number;
		/**
		 * Держать слот третьей строки (20 px) с первого кадра, пока сведения
		 * с сети не пришли, — нижние поля и кнопки формы не прыгают (C258).
		 */
		reserveCaption?: boolean;
		/** Раскрыта ли плашка: шеврон вниз/вправо (для сервера на «Серверах»). */
		expanded?: boolean;
		onclick?: () => void;
		/** Отдельное подтверждение удаления неактивного источника, план 62 / Android 50. */
		onremove?: () => void;
		removeDisabled?: boolean;
		class?: string;
		style?: string;
	} = $props();

	// Одна ширина для div и button: auto у кнопки сжимало карточку по содержимому.
	const isPlaceholder = $derived(variant === 'placeholder' || variant === 'placeholder-dashed');
	const cardStyle = $derived(
		card
			? `margin:${top}px 16px 0;width:calc(100% - 32px);border:1px ${variant === 'placeholder-dashed' ? 'dashed' : 'solid'} var(--line);background:${variant === 'placeholder-dashed' ? 'transparent' : 'var(--card)'};border-radius:12px;padding:12px 14px`
			: ''
	);
	const rowStyle = $derived(
		`${cardStyle ? `${cardStyle};${style}` : style}${onremove ? ';padding-right:52px' : ''}`
	);
	const caption = $derived(
		connection === 'checking'
			? 'Проверяем связь…'
			: connection === 'unavailable'
				? 'Сервер не отвечает'
				: connection === 'outdated'
					? OUTDATED_SERVER_CAPTION
					: detail
	);
</script>

{#snippet row()}
	<Row
		{onclick}
		class={`${card ? 'server-card' : ''} ${isPlaceholder ? 'ph-muted' : ''} ${className}`.trim()}
		style={rowStyle}
		{expanded}
	>
		{#snippet leading()}<Icon name="cloud" />{/snippet}
		{#snippet main()}
			<div style="font-weight:600;line-height:20px;overflow-wrap:anywhere">
				{name}{#if gdpr}<span class="gdpr">GDPR</span>{/if}
			</div>
			{#if (subtitle && subtitle !== name) || reserveCaption}
				<div class="sub" style="line-height:20px;min-height:20px;overflow-wrap:anywhere">
					{subtitle && subtitle !== name ? subtitle : ''}
				</div>
			{/if}
			{#if caption || reserveCaption}
				<div class="sub" style="line-height:20px;min-height:20px">{caption ?? ''}</div>
			{/if}
		{/snippet}
		{#snippet trailing()}
			{#if expanded !== undefined}
				<Icon name={expanded ? 'chev' : 'chevr'} size="sm" />
			{:else if variant === 'select'}
				<Icon name="chevr" size="sm" />
			{:else if variant === 'ok'}
				<span class="st ok"><Icon name="check" /></span>
			{:else if variant === 'warn'}
				<span class="st warn">!</span>
			{/if}
		{/snippet}
	</Row>
{/snippet}

{#if onremove}
	<div class="removable-server">
		{@render row()}
		<IconButton
			name="x"
			size="sm"
			label={`Убрать сервер «${name}» из списка`}
			disabled={removeDisabled}
			onclick={onremove}
		/>
	</div>
{:else}
	{@render row()}
{/if}

<style>
	.removable-server {
		position: relative;
	}
	.removable-server :global(.ib) {
		position: absolute;
		right: 16px;
		top: 50%;
		transform: translateY(-50%);
	}
</style>
