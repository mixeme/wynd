<script lang="ts">
	import Button from '$ui/forms/Button.svelte';
	import TextButton from '$ui/forms/TextButton.svelte';

	// Баннер уведомлений на улице (шаг 9 плана 76). Показывается, когда
	// уведомления не настроены; текст и действие выбираются по причине.
	// «Позже» не меняет состояние доставщика — только прячет баннер.
	let {
		reason,
		onAction,
		onLater,
		busy = false,
		hint = ''
	}: {
		/** 'disabled' | 'permission' | 'distributor' | 'server' */
		reason: string;
		onAction: () => void;
		onLater: () => void;
		busy?: boolean;
		hint?: string;
	} = $props();

	// Тексты утверждены владельцем 03.12 (вариант 1 — краткий).
	const texts: Record<string, { title: string; line: string; action: string }> = {
		disabled: {
			title: 'Уведомления выключены',
			line: 'Включите, чтобы узнавать о новых записях и ответах.',
			action: 'Включить'
		},
		permission: {
			title: 'Разрешите уведомления',
			line: 'Без разрешения телефон не покажет их.',
			action: 'Открыть настройки'
		},
		distributor: {
			title: 'Нужно приложение Wynd Push',
			line: 'Оно доставляет уведомления на телефон.',
			action: 'Установить'
		},
		server: {
			title: 'Выберите сервер уведомлений',
			line: 'Через него уведомления приходят на телефон.',
			action: 'Настроить'
		}
	};

	const t = $derived(texts[reason] ?? texts.disabled);
</script>

<div class="pay-banner push-banner">
	<div class="pay-banner-copy">
		<div class="pay-banner-strong">{t.title}</div>
		<div class="pay-banner-muted">{t.line}</div>
	</div>
	<div class="push-banner-actions">
		<Button onclick={() => onAction()} loading={busy} disabled={busy}>{t.action}</Button>
		<TextButton onclick={() => onLater()}>Позже</TextButton>
	</div>
	{#if hint}
		<div class="push-banner-muted push-banner-hint">{hint}</div>
	{/if}
</div>

<style>
	/* Как у остальных баннеров улицы: строка, текст слева, действия справа
	   одним рядом; при нехватке ширины ряд переносится под текст целиком,
	   «Позже» остаётся рядом с кнопкой. Кнопка не форма на всю ширину:
	   .btn в ui.css тянется на calc(100% - 32px) с внешними отступами —
	   в баннере компактная. */
	.push-banner {
		align-items: center;
		flex-wrap: wrap;
	}
	.push-banner .pay-banner-copy {
		flex: 1 1 60%;
		min-width: 60%;
	}
	.push-banner-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		align-items: center;
		margin-left: auto;
	}
	.push-banner :global(.btn) {
		width: auto;
		margin: 0;
		padding: 8px 12px;
		font-size: 12.5px;
		border-radius: 10px;
	}
	.push-banner-hint {
		flex: 1 1 100%;
		margin-top: 6px;
	}
</style>
