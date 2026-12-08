<script lang="ts">
	import Button from '$ui/forms/Button.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import Meter from '$ui/forms/Meter.svelte';
	import TextButton from '$ui/forms/TextButton.svelte';

	// Установка Wynd Push из приложения (план 76, этап B, вторая половина).
	// Блок «Настройки → Приложение»: подсказка и действия по состояниям.
	// Тексты согласованы с владельцем 06.12; установка — нативный мост
	// (скачать APK, SHA-256 и подпись, системный установщик, автоповтор).
	export type InstallState =
		| 'install'
		| 'download'
		| 'verify'
		| 'permission'
		| 'incomplete'
		| 'cancelled'
		| 'noNetwork'
		| 'noRelease'
		| 'badFile'
		| 'installer';

	let {
		state = 'install',
		version = '',
		percent = 0,
		githubHref = '',
		onInstall,
		onRetry,
		onSettings,
		onGithub
	}: {
		state?: InstallState;
		/** Версия выпуска для строки скачивания, например «0.1.7». */
		version?: string;
		/** Проценты скачивания 0–100 (только для state='download'). */
		percent?: number;
		/** Страница выпусков для запасного пути; настоящая ссылка, не
		 *  обработчик — в WebView жест по ссылке открывает браузер, а вызов
		 *  из JS без жеста может быть проигнорирован. */
		githubHref?: string;
		onInstall?: () => void;
		onRetry?: () => void;
		onSettings?: () => void;
		onGithub?: () => void;
	} = $props();
</script>

<div class="push-install">
	{#if state === 'install'}
		<Hint>Приложение Wynd Push на телефоне не установлено.</Hint>
		<div class="actions">
			<Button onclick={() => onInstall?.()}>Установить</Button>
		</div>
	{:else if state === 'download'}
		<Hint>Скачиваем Wynd Push {version}</Hint>
		<div class="progress">
			<Meter value={percent} max={100} />
			<span class="pct">{percent} %</span>
		</div>
	{:else if state === 'verify'}
		<Hint>Проверяем подпись и сумму…</Hint>
	{:else if state === 'permission'}
		<Hint>Разрешите установку из этого приложения.</Hint>
		<div class="actions">
			<Button onclick={() => onSettings?.()}>Открыть настройки</Button>
		</div>
	{:else if state === 'incomplete'}
		<!-- §63: вернулись из установщика, а пакет так и не появился
		     (например, проверка ColorOS убила установщик). Не зависаем
		     в «Проверяем…»: честно говорим и предлагаем повторить. -->
		<Hint>Установка не завершилась. Можно повторить.</Hint>
		<div class="actions">
			<Button onclick={() => onRetry?.()}>Повторить</Button>
		</div>
	{:else if state === 'cancelled'}
		<Hint>Установка отменена. Можно повторить.</Hint>
		<div class="actions">
			<Button onclick={() => onInstall?.()}>Установить</Button>
		</div>
	{:else if state === 'noNetwork'}
		<Hint>
			Не удалось скачать Wynd Push: сервер GitHub не ответил. Проверьте связь и повторите.
		</Hint>
		<div class="actions">
			<Button onclick={() => onRetry?.()}>Повторить</Button>
		</div>
	{:else if state === 'noRelease'}
		<Hint>Не удалось получить сведения о Wynd Push. Проверьте связь и повторите.</Hint>
		<div class="actions">
			<Button onclick={() => onRetry?.()}>Повторить</Button>
		</div>
	{:else if state === 'badFile'}
		<Hint>Файл не прошёл проверку. Wynd его не устанавливает.</Hint>
		<div class="actions">
			<Button onclick={() => onRetry?.()}>Скачать заново</Button>
			{#if githubHref}
				<a class="under" href={githubHref}>скачать с GitHub</a>
			{:else}
				<TextButton onclick={() => onGithub?.()}>скачать с GitHub</TextButton>
			{/if}
		</div>
	{:else if state === 'installer'}
		<Hint>Не удалось открыть установку Android. Попробуйте ещё раз.</Hint>
		<div class="actions">
			<Button onclick={() => onRetry?.()}>Повторить</Button>
		</div>
	{/if}
</div>

<style>
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		align-items: center;
		justify-content: flex-end;
		margin: 8px 0 0;
	}
	/* Компактная кнопка, как у баннера уведомлений: .btn в ui.css — форма
	   на всю ширину с внешними отступами, в настройках это лишнее. */
	.actions :global(.btn) {
		width: auto;
		margin: 0;
		padding: 8px 12px;
		font-size: 12.5px;
		border-radius: 10px;
	}
	.progress {
		display: flex;
		align-items: center;
		gap: 10px;
		margin: 8px 0 0;
	}
	.progress :global(.meter) {
		flex: 1;
		margin: 0;
	}
	.pct {
		font-size: 12.5px;
		color: var(--muted);
		font-variant-numeric: tabular-nums;
	}
</style>
