<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import Button from '$ui/forms/Button.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import EmptyState from '$ui/data/EmptyState.svelte';
	import SectionLabel from '$ui/data/SectionLabel.svelte';
	import SettingsRow from '$ui/data/SettingsRow.svelte';
	import CircleSettingsNav from '$lib/layouts/CircleSettingsNav.svelte';
	import CirclesSplitLayout from '$lib/layouts/CirclesSplitLayout.svelte';
	import PayGateLayout from '$lib/layouts/PayGateLayout.svelte';
	import SearchPane from '$lib/layouts/SearchPane.svelte';
	import StreetLayout from '$lib/layouts/StreetLayout.svelte';
	import { isCircleSettingsPath } from '$lib/navigation/wideDetail';
	import { wideSource } from '$lib/navigation/wideSource.svelte';
	import { splitLayout } from '$lib/session/layout.svelte';
	import { untrack, type Snippet } from 'svelte';

	let { children }: { children: Snippet } = $props();

	const path = $derived(page.url.pathname);
	const id = $derived(page.params.id ?? '');
	// Улочка без выбора и сам круг — две колонки. Создание круга и вступление
	// по ссылке остаются одноколоночными: это переходы, а не чтение круга.
	const street = $derived(path === '/circles');
	const circle = $derived(Boolean(id) && !path.endsWith('/join'));
	const split = $derived(splitLayout() && (street || circle));
	// Настройки круга и их разделы получают слева пункты настроек, остальные
	// экраны круга — улицу.
	const settings = $derived(Boolean(id) && isCircleSettingsPath(path, id));
	// Круг открыт из поиска: слева остаются результаты, а не улица. Источник
	// читаем при смене круга, а не на каждую правку запроса: иначе левая
	// колонка пересоздавала бы правую и поиск с кругом не догружались.
	const searchSource = $derived.by(() => {
		void id;
		return untrack(() => wideSource());
	});
	// План 89: лестница ширины — только для списка кругов слева, а не для
	// настроек круга и результатов поиска в той же колонке.
	const ladder = $derived(!settings && !(circle && Boolean(searchSource)));
	// C267 (кандидат Б2): на рейле 76 px слева — только иконки, полное приветствие
	// с блоком «Как устроен Wynd» и подписью входа — в правой панели.
	let streetEmpty = $state(false);
	let streetWelcome = $state<{
		facts: { title: string; text: string }[];
		session?: { email: string; name: string; host: string } | null;
	}>({ facts: [] });
	let railStep = $state(false);
	$effect(() => {
		const mq = window.matchMedia('(min-width: 1060px) and (max-width: 1199.98px)');
		const update = () => (railStep = mq.matches);
		update();
		mq.addEventListener('change', update);
		return () => mq.removeEventListener('change', update);
	});
	const railWelcome = $derived(street && streetEmpty && railStep);
</script>

<PayGateLayout>
	{#if split}
		<CirclesSplitLayout
			empty={street}
			{ladder}
			emptyContent={railWelcome ? fullWelcome : undefined}
		>
			{#snippet sidebar()}
				{#if settings}
					<CircleSettingsNav />
				{:else if circle && searchSource}
					<SearchPane sourceUrl={searchSource.url} />
				{:else}
					<StreetLayout
						selectedId={circle ? id : null}
						hideSearch
						compactEmpty={railWelcome}
						onemptychange={(v, info) => {
							streetEmpty = v;
							if (info) streetWelcome = info;
						}}
					/>
				{/if}
			{/snippet}
			{@render children()}
		</CirclesSplitLayout>
	{:else}
		{@render children()}
	{/if}
</PayGateLayout>

{#snippet fullWelcome()}
	<EmptyState title="Ни одного круга" place="screen">
		Круг — это место, куда сворачивают. Заведите свой или откройте присланную ссылку.
		{#snippet actions()}
			<Button onclick={() => goto('/circles/new')}>Новый круг</Button>
			<Button variant="ghost" onclick={() => goto('/invite')}>У меня есть приглашение</Button>
		{/snippet}
	</EmptyState>
	<div class="street-welcome-facts">
		<SectionLabel>Как устроен Wynd</SectionLabel>
		{#each streetWelcome.facts as fact (fact.title)}
			<SettingsRow title={fact.title} subtitle={fact.text} chevron={false} />
		{/each}
		{#if streetWelcome.session}
			<Hint class="mt-16" centered>
				Вы вошли как {streetWelcome.session.email}<br />в «{streetWelcome.session.name}» · {streetWelcome
					.session.host}
			</Hint>
		{/if}
	</div>
{/snippet}
