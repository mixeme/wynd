<script lang="ts">
	import Button from '$ui/forms/Button.svelte';
	import Icon from '$ui/Icon.svelte';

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

<div class="pay-banner">
	<button type="button" class="pay-banner-main" onclick={() => onAction()}>
		<div class="pay-banner-copy">
			<div class="pay-banner-strong">{t.title}</div>
			<div class="pay-banner-muted">{t.line}</div>
		</div>
		<Icon name="chevr" size="sm" class="pay-banner-chev" />
	</button>
	<Button variant="ghost" onclick={() => onLater()}>Позже</Button>
</div>
