<script lang="ts">
	import type { Snippet } from 'svelte';
	import ServerRow from '$ui/data/ServerRow.svelte';

	/**
	 * Плашка ответа сервера с резервом высоты (план 85).
	 *
	 * Держит место под карточку ServerRow, чтобы поле ниже не прыгало
	 * при появлении/исчезновении состояния. Используется на формах входа:
	 * стартовый экран Android, Настольный, «Войти на сервер» (/join).
	 *
	 * Паттерн: server-slot (position: relative) + server-reserve (visibility: hidden)
	 * + server-state (position: absolute, inset: 0). Резерв занимает столько же,
	 * сколько самая длинная карточка, состояние накладывается сверху.
	 */

	type ServerPlateState = 'empty' | 'checking' | 'ready' | 'unavailable' | 'outdated';

	let {
		state = 'empty',
		name = 'Сервер',
		subtitle = '',
		detail,
		gdpr,
		top = 0,
		children
	}: {
		/** Состояние связи: empty — пусто, checking — проверяем, ready — доступен,
		 *  unavailable — не отвечает, outdated — устарел. */
		state?: ServerPlateState;
		/** Имя сервера (показывается в карточке). */
		name?: string;
		/** Адрес сервера (вторая строка карточки). */
		subtitle?: string;
		/** Третья строка: сведения или состояние (передаётся в ServerRow detail). */
		detail?: string;
		/** Значок GDPR у имени. */
		gdpr?: boolean;
		/** Верхний отступ карточки, px (0 — сразу под подписью поля). */
		top?: number;
		/** Слот для ошибок формы под плашкой (не для состояния сервера). */
		children?: Snippet;
	} = $props();

	// Маппинг состояния ServerPlate в connection ServerRow (план 56).
	const connection = $derived(
		state === 'checking'
			? 'checking'
			: state === 'unavailable'
				? 'unavailable'
				: state === 'outdated'
					? 'outdated'
					: undefined
	);

	// Показываем карточку только когда есть состояние или имя.
	const showCard = $derived(state !== 'empty');
</script>

<div class="server-slot" aria-live="polite" aria-busy={state === 'checking'}>
	<!-- Резерв высоты: невидимая карточка с самым длинным текстом.
	     Занимает место, чтобы поле ниже не сдвигалось. -->
	<div class="server-reserve" aria-hidden="true">
		<ServerRow
			name="Семейный сервер на даче"
			subtitle="family-photos-and-stories.example.org:8443"
			detail="Сервер доступен"
			card
			{top}
		/>
	</div>
	<!-- Настоящее состояние накладывается поверх резерва. -->
	<div class="server-state">
		{#if showCard}
			<ServerRow {name} {subtitle} {detail} {connection} card {top} {gdpr} />
		{:else if children}
			{@render children()}
		{/if}
	</div>
</div>

<style>
	.server-slot {
		position: relative;
	}
	.server-reserve {
		visibility: hidden;
		overflow: hidden;
	}
	.server-state {
		position: absolute;
		inset: 0;
		overflow: auto;
	}
</style>
