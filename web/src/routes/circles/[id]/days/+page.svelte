<script lang="ts">
	import { navigateBack } from '$lib/navigation/up';
	import PullRefreshBand from '$ui/data/PullRefresh.svelte';
	import { PullRefresh } from '$lib/gestures/pullRefresh.svelte';
	import { goto } from '$app/navigation';
	import { getContext, onDestroy, onMount } from 'svelte';
	import DayCard from '$ui/data/DayCard.svelte';
	import DayGrid from '$ui/data/DayGrid.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import Loading from '$ui/Loading.svelte';
	import MonthLabel from '$ui/data/MonthLabel.svelte';
	import CircleLayout from '$lib/layouts/CircleLayout.svelte';
	import { isAccessError } from '$lib/api/client';
	import { formatDayCardSubtitle, formatEntryDate, pluralPosts } from '$lib/format/time';
	import { daysSummary } from '$lib/journal/summary-badge';
	import { CIRCLE_CTX, type CircleContext } from '$lib/journal/context';
	import { loadDays, loadDaysCached } from '$lib/journal/days';
	import { paintFromSnapshots } from '$lib/journal/snapshot-first';
	import { groupByMonth } from '$lib/journal/group';
	import { dayCoverTileId } from '$lib/journal/present';
	import type { DaySummary } from '$lib/journal/types';
	import { MEDIA_BATCH, resolveMediaUrls } from '$lib/media/batch';
	import { markDayPromptSeen } from '$lib/idb/db';
	import { registerRefetch } from '$lib/sync/sync';
	import { LiveRead } from '$lib/sync/live-read';

	const circle = getContext<CircleContext>(CIRCLE_CTX);

	interface DayView {
		entryDate: string;
		title: string;
		subtitle: string;
		coverBlobId?: string;
		photoCount?: number;
	}

	let days = $state<DayView[]>([]);
	let totalPosts = $state(0);
	let loading = $state(true);
	let error = $state('');
	let coverUrls = $state<Record<string, string>>({});
	// Свежий ответ сети уже на экране — поздний снимок его не перетирает (C100).
	let freshApplied = false;
	let cachedRequested = false;

	// Загружаем только обложки, подошедшие к экрану. Сотни адресов сразу
	// вытесняют друг друга из кэша object URL ещё до декодирования изображения.
	const coverQueue = new Set<string>();
	const viewedCovers = new Set<string>();
	const pendingCovers = new Set<string>();
	let drainingCovers = false;
	let disposed = false;

	function requestCover(id: string, failedUrl?: string) {
		viewedCovers.add(id);
		if (disposed || pendingCovers.has(id) || (coverUrls[id] && coverUrls[id] !== failedUrl)) {
			return;
		}
		pendingCovers.add(id);
		coverQueue.add(id);
		if (!drainingCovers) {
			drainingCovers = true;
			queueMicrotask(() => void drainCovers());
		}
	}

	async function drainCovers() {
		try {
			while (!disposed && coverQueue.size) {
				const ids = [...coverQueue].slice(0, MEDIA_BATCH);
				for (const id of ids) coverQueue.delete(id);
				try {
					await resolveMediaUrls(circle.origin, ids, (id, url) => {
						if (!disposed) coverUrls[id] = url;
					});
				} finally {
					for (const id of ids) pendingCovers.delete(id);
				}
			}
		} finally {
			drainingCovers = false;
		}
	}

	// Запасную обложку и число фото считает сервер по всем записям дня (C17):
	// снимок «Сетки» ограничен по числу записей и знает только фото.
	function buildDayViews(summaries: DaySummary[]): DayView[] {
		return summaries.map((day) => {
			const coverBlobId = dayCoverTileId(day);
			const photoCount = day.photo_count;
			return {
				entryDate: day.entry_date,
				title: day.title || formatEntryDate(day.entry_date),
				// Безымянный день уже назван датой — второй раз её не пишем (5.1).
				subtitle: day.title
					? formatDayCardSubtitle(day.entry_date, day.post_count)
					: pluralPosts(day.post_count),
				coverBlobId,
				photoCount: photoCount && photoCount > 1 ? photoCount : undefined
			};
		});
	}

	// Снимок дней — первый кадр вкладки (C100-2): «Дни» не ждут сети,
	// свежесть приходит ответом следом.
	async function loadCached() {
		if (cachedRequested) return;
		cachedRequested = true;
		const painted = await paintFromSnapshots(
			() => freshApplied,
			async () => {
				const snap = await loadDaysCached(circle.origin, circle.circleId);
				if (!snap) return undefined;
				return () => {
					totalPosts = snap.days.reduce((sum, d) => sum + d.post_count, 0);
					days = buildDayViews(snap.days);
				};
			}
		);
		if (!painted) return;
		loading = false;
	}

	async function loadData() {
		error = '';
		try {
			const daysSnap = await loadDays(circle.origin, circle.circleId);
			freshApplied = true;
			totalPosts = daysSnap.days.reduce((sum, d) => sum + d.post_count, 0);
			const views = buildDayViews(daysSnap.days);
			days = views;
			loading = false;
			// При обновлении повторяем неудачные попытки только для обложек,
			// которые уже подошли к экрану, не запускаем всю сетку заново.
			for (const { coverBlobId } of views) {
				if (coverBlobId && viewedCovers.has(coverBlobId) && !coverUrls[coverBlobId]) {
					requestCover(coverBlobId);
				}
			}
		} catch (err) {
			error = isAccessError(err) ? 'Нет доступа' : 'Не удалось загрузить дни';
		} finally {
			loading = false;
		}
	}

	const monthGroups = $derived(groupByMonth(days));

	// Событие во время чтения даёт догоняющий запрос, а не второй параллельный:
	// поздний старый ответ не перезапишет новый (ревью 02.12, № 3).
	const live = new LiveRead(loadData);

	// Обновление жестом (3.5), как в ленте: тянешь экран от верха.
	let listEl: HTMLDivElement | undefined = $state();
	const ptr = new PullRefresh(
		() => listEl?.scrollTop ?? 0,
		() => live.request()
	);
	onDestroy(() => {
		disposed = true;
		coverQueue.clear();
		ptr.destroy();
		live.stop();
	});

	onMount(() => {
		void markDayPromptSeen(circle.origin, circle.circleId);
		void (async () => {
			await loadCached();
			await live.request();
		})();
		const unsub = registerRefetch({
			origin: circle.origin,
			circleId: circle.circleId,
			refetch: () => live.request()
		});
		return unsub;
	});

	function goBack() {
		void navigateBack();
	}

	function openDay(entryDate: string) {
		goto(`/circles/${circle.circleId}/days/${entryDate}`);
	}
</script>

<CircleLayout
	app
	color={circle.color}
	title={circle.name}
	identity={circle.identityName}
	avatar={circle.identityInitial}
	avatarSrc={circle.avatarUrl}
	circleId={circle.circleId}
	identitySettingsLink={circle.canWrite}
	active="Дни"
	commentBar={false}
	onback={goBack}
>
	<PullRefreshBand pull={ptr.state} />
	<div
		class="feed"
		role="feed"
		aria-label="Дни"
		bind:this={listEl}
		ontouchstart={ptr.start}
		ontouchmove={ptr.move}
		ontouchend={ptr.end}
	>
		{#if loading}
			<Loading />
		{:else if error && !days.length}
			<Hint class="gutter">{error}</Hint>
		{:else}
			{#if days.length}
				<Hint class="mt-8">
					{daysSummary(days.length, totalPosts)}
				</Hint>
			{/if}
			{#each monthGroups as group (group.month)}
				<MonthLabel>{group.label}</MonthLabel>
				<DayGrid>
					{#each group.items as day (day.entryDate)}
						{@const coverId = day.coverBlobId}
						{#key coverId}
							<DayCard
								title={day.title}
								subtitle={day.subtitle}
								coverUrl={coverId ? coverUrls[coverId] : undefined}
								hasCover={Boolean(coverId)}
								photoCount={day.photoCount}
								onclick={() => openDay(day.entryDate)}
								oncoverview={coverId ? () => requestCover(coverId) : undefined}
								oncovererror={coverId ? (url) => requestCover(coverId, url) : undefined}
							/>
						{/key}
					{/each}
				</DayGrid>
			{/each}
			{#if !days.length}
				<Hint class="gutter">Пока нет дней с записями</Hint>
			{/if}
		{/if}
	</div>
</CircleLayout>
