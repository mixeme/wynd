<script lang="ts">
	import { ADD_SERVER_IN_APP } from '$lib/session/addServer';
	import { closePanel } from '$lib/navigation/up';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { WORD, plural } from '$lib/format/plural';
	import Hint from '$ui/forms/Hint.svelte';
	import Loading from '$ui/Loading.svelte';
	import ServerRow from '$ui/data/ServerRow.svelte';
	import SettingsRow from '$ui/data/SettingsRow.svelte';
	import FormLayout from '$lib/layouts/FormLayout.svelte';
	import Button from '$ui/forms/Button.svelte';
	import { logoutSession } from '$lib/auth/auth';
	import { displayHost } from '$lib/auth/origin';
	import { loadSessions, removeSession } from '$lib/session/session.svelte';
	import { serverBlockExpandedDefault } from '$lib/session/serversCollapse';
	import type { SessionRecord } from '$lib/idb/db';
	import { formatSessionDay } from '$lib/format/time';
	import { stopSync } from '$lib/sync/sync';
	import { savePendingEmailChange } from '$lib/auth/emailChange';
	import { savePendingLeave } from '$lib/auth/leaveServer';
	import {
		loadServerCard,
		loadServerCardCached,
		type ServerCardState
	} from '$lib/instance/serverCard';
	import { fetchCircles, loadCirclesSnapshot } from '$lib/circles/circles';
	import { desktopBridge } from '$lib/desktop/bridge';

	interface ServerRowState {
		session: SessionRecord;
		host: string;
		circles?: number;
		card: ServerCardState;
		/** Значок «GDPR» у имени сервера (1.2). */
		gdpr?: boolean;
	}

	const desktop = desktopBridge();
	let rows = $state<ServerRowState[]>([]);
	let loading = $state(true);
	let interfaceName = $state(desktop ? displayHost(desktop.origin) : '');
	// Сворачивание блока под карточкой сервера (план 46): по умолчанию
	// свёрнуто, если серверов больше одного.
	let expanded = $state<Record<string, boolean>>({});
	function isExpanded(origin: string): boolean {
		return expanded[origin] ?? (rows.length === 1);
	}
	function toggleExpanded(origin: string) {
		expanded[origin] = !isExpanded(origin);
	}
	// Вшитый интерфейс окна (план 66, функция 9): страницы из exe, сервер —
	// источник данных. В серверном режиме подсказка по-прежнему называет его.
	const embeddedUI = desktop?.embedded === true;

	function pluralCircles(n: number): string {
		return plural(n, WORD.circle);
	}

	function accountSubtitle(session: SessionRecord, circles: number | undefined): string {
		const base = circles === undefined ? 'Число кругов неизвестно' : pluralCircles(circles);
		if (!session.signed_in_at) return base;
		const day = formatSessionDay(session.signed_in_at);
		return day ? `${base} · вошли ${day}` : base;
	}

	async function refresh() {
		const sessions = await loadSessions();
		if (!sessions.length && desktop) {
			const cached = await loadServerCardCached(desktop.origin);
			if (cached.info?.name) interfaceName = cached.info.name;
			loading = false;
			void loadServerCard(desktop.origin).then((card) => {
				if (card.info?.name) interfaceName = card.info.name;
			});
			return;
		}
		// Первый кадр из локального (C100): сессии и снимки уже на устройстве,
		// ждать сеть нечего — строки рисуются сразу, ответы сети уточняют их.
		rows = await Promise.all(
			sessions.map(async (session) => {
				const [snapshot, cachedCard] = await Promise.all([
					loadCirclesSnapshot(session.origin).catch(() => undefined),
					loadServerCardCached(session.origin)
				]);
				return {
					session,
					host: displayHost(session.origin),
					circles: snapshot?.circles?.filter((c) => c.status === 'active').length,
					gdpr: cachedCard.info?.allow_name_erasure,
					card: cachedCard
				};
			})
		);
		loading = false;
		await Promise.all(
			sessions.map(async (session, index) => {
				const [list, card] = await Promise.all([
					fetchCircles(session.origin).catch(() => undefined),
					loadServerCard(session.origin)
				]);
				const row = rows[index];
				// Выход с сервера во время уточнения не рисует чужой ответ.
				if (!row || row.session.origin !== session.origin) return;
				if (list) row.circles = list.filter((c) => c.status === 'active').length;
				row.card = card;
				row.gdpr = card.info?.allow_name_erasure;
			})
		);
	}

	async function logout(origin: string) {
		stopSync(origin);
		await logoutSession(origin);
		await removeSession(origin);
		// Другие серверы остаются — список по-прежнему про них. Вышел
		// последний — экран входа, как ждёт владелец, а не пустые «Серверы»
		// (план 46, C80).
		if (!(await loadSessions()).length) {
			await goto('/');
			return;
		}
		await refresh();
	}

	function changeEmail(row: ServerRowState) {
		savePendingEmailChange({
			origin: row.session.origin,
			serverName: row.session.name,
			host: row.host,
			currentEmail: row.session.email,
			email: ''
		});
		void goto('/settings/servers/email');
	}

	function leave(row: ServerRowState) {
		savePendingLeave({
			origin: row.session.origin,
			serverName: row.session.name,
			host: row.host,
			email: row.session.email
		});
		void goto('/settings/servers/leave');
	}

	function addServer() {
		void goto('/join?from=servers');
	}

	onMount(() => {
		void refresh();
	});
</script>

<FormLayout shell app title="Серверы" onback={closePanel}>
	{#if loading}
		<Loading />
	{:else if rows.length === 0}
		<!-- Спокойная констатация, не заголовок: обычный кегль, цвет подсказки. -->
		{#if ADD_SERVER_IN_APP}
			<Hint centered class="mt-16 sz-15">Вы ни на одном сервере не вошли</Hint>
			<Hint centered class="mt-16"
				>{embeddedUI
					? 'Интерфейс открывается из приложения.'
					: `Интерфейс продолжит открываться с сервера «${interfaceName}».`}</Hint
			>
			<Button onclick={addServer}>Войти на другой сервер</Button>
		{:else}
			<Hint centered class="mt-16 sz-15">На этом устройстве вы ни на одном сервере</Hint>
			<!-- C69: в браузере другой сервер не добавить — входят на этот;
			     в приложениях кнопка «Войти на другой сервер». -->
			<Button onclick={() => goto('/')}>Войти</Button>
		{/if}
	{:else}
		{#each rows as row, i (row.session.origin + row.session.email)}
			<ServerRow
				name={row.card.info?.name || row.session.name || row.host}
				subtitle={row.host}
				card
				gdpr={row.gdpr}
				connection={row.card.connection}
				top={i === 0 ? 10 : 26}
				expanded={isExpanded(row.session.origin)}
				onclick={() => toggleExpanded(row.session.origin)}
			/>
			{#if isExpanded(row.session.origin)}
				<SettingsRow
					icon="mail"
					title={row.session.email}
					subtitle={accountSubtitle(row.session, row.circles)}
					chevron={false}
				/>
				<SettingsRow icon="edit" title="Сменить почту" onclick={() => changeEmail(row)} />
				<!-- 7.18: круг приезжает на тот сервер, под которым стоит строка. -->
				<SettingsRow
					icon="download"
					title="Принять круг"
					onclick={() =>
						goto(`/settings/servers/accept?origin=${encodeURIComponent(row.session.origin)}`)}
				/>
				<!-- Быстрое подключение нового устройства: QR с адресом и почтой (план 72). -->
				<SettingsRow
					icon="qr"
					title="Подключить устройство"
					onclick={() =>
						goto(`/settings/servers/connect?origin=${encodeURIComponent(row.session.origin)}`)}
				/>
				<!-- Сессии учётной записи на этом сервере (план 72). -->
				<SettingsRow
					icon="key"
					title="Активные сессии"
					onclick={() =>
						goto(`/settings/servers/sessions?origin=${encodeURIComponent(row.session.origin)}`)}
				/>
				<SettingsRow
					icon="out"
					title="Выйти на этом устройстве"
					chevron={false}
					onclick={() => void logout(row.session.origin)}
				/>
				<!-- Уходят с одного сервера: строка под каждым (7.13). -->
				<SettingsRow icon="trash" title="Уйти с сервера насовсем" onclick={() => leave(row)} />
			{/if}
		{/each}
		<Hint class="mt-16">
			Общего профиля на все серверы нет: каждый сервер — отдельное место, даже с той же почтой.
		</Hint>
		{#if ADD_SERVER_IN_APP}
			<Button onclick={addServer}>Войти на другой сервер</Button>
		{/if}
	{/if}
</FormLayout>
