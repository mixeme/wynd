<script lang="ts">
	// Шлюз оплаты (9.x) вокруг экранов участника: улочка и поиск. Был
	// побайтно скопирован в два +layout (план 47, 2.1) — теперь один.
	// Спрашивает каждый сервер (C67): закрытый закрывает только свои круги
	// (10.16), «Доступ закрыт» одного сервера — по `?closed=` (10.17).
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { goToLogin } from '$lib/navigation/afterLogin';
	import { onMount } from 'svelte';
	import Button from '$ui/forms/Button.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import Loading from '$ui/Loading.svelte';
	import Icon from '$ui/Icon.svelte';
	import ScreenTitle from '$ui/forms/ScreenTitle.svelte';
	import SectionLabel from '$ui/data/SectionLabel.svelte';
	import RequisitesCard from '$ui/forms/RequisitesCard.svelte';
	import SettingsRow from '$ui/data/SettingsRow.svelte';
	import ShellLayout from '$lib/layouts/ShellLayout.svelte';
	import FormLayout from '$lib/layouts/FormLayout.svelte';
	import { displayHost } from '$lib/auth/origin';
	import {
		cachedPayStatus,
		fetchPayStatus,
		isPayGatewayBlocked,
		isPayGatewayPending,
		PAY_GATEWAY_I_PAID,
		PAY_GATEWAY_WAIT,
		payGatewayExpiredHint,
		payGatewayPendingHint,
		payGatewayPendingSubtitle,
		registerPayRefetch,
		type PayStatus
	} from '$lib/pay/pay';
	import { serverParam, sessionForParam, setClosedServers } from '$lib/pay/closed.svelte';
	import { initSession, loadSessions } from '$lib/session/session.svelte';
	import type { SessionRecord } from '$lib/idb/db';
	import type { Snippet } from 'svelte';

	let { children }: { children: Snippet } = $props();

	let sessions = $state<SessionRecord[]>([]);
	// Ответ каждого сервера; не ответил — undefined, его круги не закрываем.
	let statuses = $state<Array<PayStatus | undefined>>([]);
	let loading = $state(true);
	let refreshing = false;

	const closedIdx = $derived(
		sessions.map((_, i) => i).filter((i) => isPayGatewayBlocked(statuses[i]))
	);
	// Сервер один — шлюз вместо улочки (10.1). Несколько — шлюз сервера из
	// `?closed=`, если он закрыт (10.17); иначе улочка с приглушёнными кругами.
	const single = $derived(sessions.length === 1);
	const gateIdx = $derived.by(() => {
		if (single) return closedIdx.includes(0) ? 0 : -1;
		const wanted = page.url.searchParams.get('closed');
		if (wanted === null) return -1;
		const s = sessionForParam(sessions, wanted);
		const i = s ? sessions.indexOf(s) : -1;
		return closedIdx.includes(i) ? i : -1;
	});
	const session = $derived(gateIdx >= 0 ? sessions[gateIdx] : undefined);
	const status = $derived(gateIdx >= 0 ? statuses[gateIdx] : undefined);
	const pending = $derived(isPayGatewayPending(status, gateIdx >= 0));
	const gateTitle = $derived(page.state.closedTitle ?? session?.name ?? 'Доступ закрыт');

	// Сервер не ответил — не тупик (C63): его круги на улочке скажут, что он
	// не отвечает (7.38, 7.40). Закрытый подпиской круг сервер всё равно не
	// отдаст; вход, отозванный сервером, уберёт фоновая сверка (C99), а
	// запросы к нему всё равно ответят 401.
	async function refreshStatuses(): Promise<void> {
		if (refreshing) return;
		refreshing = true;
		try {
			const loaded = sessions;
			const got = await Promise.all(
				loaded.map((s) => fetchPayStatus(s.origin).catch(() => undefined))
			);
			// Неудачный опрос не должен открывать круги закрытого сервера:
			// оставляем последний известный статус, пока не ответит следующий.
			const merged = got.map((value, i) => value ?? statuses[i]);
			statuses = merged;
			setClosedServers(
				loaded.filter((_, i) => isPayGatewayBlocked(merged[i])).map((s) => s.origin)
			);
		} finally {
			refreshing = false;
		}
	}

	// Пока шлюз открыт, поток /sync у запертой учётки рвётся — живого сигнала
	// об отказе по заявке нет. Спрашиваем /pay/status сами: решение админа
	// доходит без перезагрузки, а неудача опроса шлюз не снимает (C165).
	const gateOpen = $derived(gateIdx >= 0);
	$effect(() => {
		if (!gateOpen || typeof document === 'undefined') return;
		const timer = setInterval(() => void refreshStatuses(), 10_000);
		const onVisible = () => {
			if (document.visibilityState === 'visible') void refreshStatuses();
		};
		document.addEventListener('visibilitychange', onVisible);
		return () => {
			clearInterval(timer);
			document.removeEventListener('visibilitychange', onVisible);
		};
	});

	onMount(() => {
		const unsubs: Array<() => void> = [];
		void initSession()
			.then(() => loadSessions())
			.then(async (loaded) => {
				if (!loaded.length) {
					goToLogin();
					return;
				}
				sessions = loaded;
				// Последний известный статус — шлюз сразу, без ожидания ответа:
				// возврат с «Я оплатил» (и из настроек, и из поиска) не показывает
				// круги закрытого сервера второй раз. Холодный старт без кеша живёт
				// как было (C109): улочка — первый кадр, шлюз появится сам, как
				// только закрытый сервер ответит (`closedIdx` пересчитается).
				statuses = loaded.map((s) => cachedPayStatus(s.origin));
				setClosedServers(
					loaded.filter((_, i) => isPayGatewayBlocked(statuses[i])).map((s) => s.origin)
				);
				loading = false;
				void refreshStatuses();
				// Решение по подписке доходит живым кадром notify или первым
				// открытием потока после отказа (C165): ворота поднимаются сами,
				// без перезагрузки.
				for (const s of loaded) {
					unsubs.push(registerPayRefetch(s.origin, () => void refreshStatuses()));
				}
			})
			.finally(() => {
				loading = false;
			});
		return () => unsubs.forEach((u) => u());
	});
</script>

{#snippet gate(s: SessionRecord, st: PayStatus, centered: boolean)}
	<ScreenTitle class={centered ? 'gate-title' : ''} {centered}>Доступ закрыт</ScreenTitle>
	{#if pending}
		<Hint class={centered ? 'hint-inset' : undefined} {centered}>{payGatewayPendingHint(st)}</Hint>
		<SectionLabel style="margin-top:22px">Заявка</SectionLabel>
		<SettingsRow
			class="pt-2"
			title="На проверке"
			subtitle={payGatewayPendingSubtitle(st)}
			chevron={false}
		>
			{#snippet control()}
				<Icon name="photo" size="sm" />
			{/snippet}
		</SettingsRow>
		<Button class="mt-0" disabled onclick={() => {}}>{PAY_GATEWAY_WAIT}</Button>
	{:else}
		<Hint class={centered ? 'hint-inset' : undefined} {centered}>{payGatewayExpiredHint(st)}</Hint>
		<SectionLabel style="margin-top:22px">Куда платить</SectionLabel>
		<RequisitesCard text={st.requisites} />
		<Button onclick={() => goto(`/pay?server=${serverParam(s.origin)}`)}
			>{PAY_GATEWAY_I_PAID}</Button
		>
	{/if}
	<Hint class="mt-16" centered>
		Вы вошли как {s.email}<br />в «{s.name}» · {displayHost(s.origin)}
	</Hint>
{/snippet}

{#if loading}
	<ShellLayout app>
		<Loading />
	</ShellLayout>
{:else if session && status && single}
	<ShellLayout app>
		{@render gate(session, status, true)}
	</ShellLayout>
{:else if session && status}
	<FormLayout app title={gateTitle} onback={() => goto('/circles')}>
		{@render gate(session, status, false)}
	</FormLayout>
{:else}
	{@render children()}
{/if}

<style>
	/* Пустое состояние ворот оплаты: крупный отступ — центровка экрана,
	   не межблочный зазор (C120, исключение как у .empty-state). */
	:global(.gate-title) {
		margin-top: 48px;
	}
</style>
