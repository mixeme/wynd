<script lang="ts">
	import Button from '$ui/forms/Button.svelte';
	import TextButton from '$ui/forms/TextButton.svelte';

	// Баннер уведомлений на улице (шаг 9 плана 76). Показывается, когда
	// уведомления не настроены; текст и действие выбираются по причине.
	// «Позже» не меняет состояние доставщика — только прячет баннер.
	let {
		reason,
		onAction,
		onLater
	}: {
		/** 'disabled' | 'permission' | 'distributor' | 'server' */
		reason: string;
		onAction: () => void;
		onLater: () => void;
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
			line: 'Он назначит адрес доставки.',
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
		<Button onclick={() => onAction()}>{t.action}</Button>
		<TextButton variant="link" onclick={() => onLater()}>Позже</TextButton>
	</div>
</div>

<style>
	/* На телефоне текст сверху, действия снизу: длинная подпись вроде
	   «Открыть настройки» не помещается справа от текста и обрезалась. */
	.push-banner {
		flex-direction: column;
		align-items: stretch;
	}
	.push-banner-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
		justify-content: flex-end;
	}
</style>
