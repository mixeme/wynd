<script lang="ts">
	import EmptyState from '$ui/data/EmptyState.svelte';
	import { beforeNavigate, goto } from '$app/navigation';
	import { rememberWantedPath } from '$lib/navigation/afterLogin';
	import type { CircleDetail } from '$lib/journal/types';
	import { page } from '$app/state';
	import { page as pageState } from '$app/state';
	import { onDestroy, setContext, untrack } from 'svelte';
	import {
		resolveCircleOrigin,
		rememberCircleOrigin,
		rememberLastCircle,
		peekCircleOrigin
	} from '$lib/circles/origin';
	import { noteCircleFirstPaint } from '$lib/navigation/circleSwitchPaint';
	import {
		fetchCircles,
		fetchPendingCircleJoins,
		loadCirclesCached,
		ownerNameFromSession
	} from '$lib/circles/circles';
	import { takeCircleSeed } from '$lib/circles/seed';
	import { readHasOthers, writeHasOthers } from '$lib/circles/others-cache';
	import {
		rememberSearchCircle,
		searchCircleSeed,
		searchScopeChanges
	} from '$lib/journal/search-scope';
	import type { CircleListItem } from '$lib/circles/circles';
	import {
		getCircleColor,
		getCircleIdentity,
		setCircleColor,
		setCircleIdentity,
		circleInitial
	} from '$lib/circles/meta';
	import { getSession, listSessions } from '$lib/idb/db';
	import { normalizeOrigin } from '$lib/api/client';
	import Button from '$ui/forms/Button.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import ScreenTitle from '$ui/forms/ScreenTitle.svelte';
	import { CIRCLE_COLORS, type CircleColor } from '$lib/theme/colors';
	import { CIRCLE_CTX, type CircleContext } from '$lib/journal/context';
	import { fetchCircleDetail } from '$lib/journal/read-cursor';
	import { fetchInvitePeek, isCircleInvitePeek, loadInviteJoinToken } from '$lib/auth/invites';
	import { fetchJoinPreview } from '$lib/circles/settings';
	import { getMediaUrl } from '$lib/media/objectUrl';
	import { circleReading, dropCircleReading } from '$lib/journal/reading.svelte';
	import PlainLayout from '$lib/layouts/PlainLayout.svelte';
	import Loading from '$ui/Loading.svelte';
	import type { Snippet } from 'svelte';

	let { children }: { children: Snippet } = $props();

	const circleId = $derived(page.params.id ?? '');
	const onJoinPage = $derived(
		page.url.pathname === `/circles/${circleId}/join` ||
			page.url.pathname.endsWith(`/${circleId}/join`)
	);

	// Строка улочки, с которой открыли круг (C97): шапка и лента — в первом
	// кадре, без чтения базы и сети. Дальше их уточняет loadMeta.
	const seedId = pageState.params.id ?? '';
	const seed = searchCircleSeed(pageState.url.pathname, seedId) ?? takeCircleSeed(seedId);

	let ready = $state(Boolean(seed));
	let denied = $state(false);
	// 1.11: на сервере из ссылки вход есть, а круга среди ваших нет.
	let notMember = $state<{ server: string; email: string } | null>(null);
	let pendingJoinOnly = $state(false);

	function membershipReadable(status: string | undefined): boolean {
		return status === 'active' || status === 'left_with_access';
	}

	const ctx = $state<CircleContext>({
		origin: seed?.origin ?? '',
		circleId: seed?.id ?? '',
		name: seed?.name ?? '',
		color: seed?.color ?? 'olive',
		colorHex: CIRCLE_COLORS[seed?.color ?? 'olive'].cssVar,
		// Имя в круге из кэша строки улочки (C138): «кто мы» — в первом кадре.
		identityName: seed?.identityName ?? '',
		identityId: '',
		identityInitial: circleInitial(seed?.identityName ?? ''),
		avatarBlobId: '',
		avatarUrl: '',
		circlePhotoBlobId: '',
		circlePhotoUrl: '',
		editWindowSec: undefined,
		lastReadSeq: seed?.lastReadSeq ?? 0,
		archiveCycle: undefined,
		canWrite: seed?.canWrite ?? true,
		spaceFull: '',
		ownerName: '',
		youOwn: false,
		frozenAt: '',
		serverName: '',
		sharePlace: false,
		responsesUnread: 0,
		hasOthers: seed?.hasOthers ?? false,
		refresh: async () => {}
	});

	// Синхронный первый кадр при смене круга (C255): все поля прошлого круга
	// сбрасываются разом, чтобы в шапке/полосах не осталось чужих признаков.
	function applySeedToCtx(
		s:
			| {
					name?: string;
					color?: string;
					identityName?: string;
					lastReadSeq?: number;
					canWrite?: boolean;
					hasOthers?: boolean;
			  }
			| undefined,
		id: string,
		origin: string
	) {
		const color = (s?.color && s.color in CIRCLE_COLORS ? s.color : 'olive') as CircleColor;
		ctx.origin = origin;
		ctx.circleId = id;
		ctx.name = s?.name ?? '';
		ctx.color = color;
		ctx.colorHex = CIRCLE_COLORS[color].cssVar;
		ctx.identityName = s?.identityName ?? '';
		ctx.identityId = '';
		ctx.identityInitial = circleInitial(s?.identityName ?? '');
		ctx.avatarBlobId = '';
		ctx.avatarUrl = '';
		ctx.circlePhotoBlobId = '';
		ctx.circlePhotoUrl = '';
		ctx.editWindowSec = undefined;
		ctx.lastReadSeq = s?.lastReadSeq ?? 0;
		ctx.archiveCycle = undefined;
		ctx.canWrite = s?.canWrite ?? true;
		ctx.spaceFull = '';
		ctx.ownerName = '';
		ctx.youOwn = false;
		ctx.frozenAt = '';
		ctx.move = undefined;
		ctx.arrival = undefined;
		ctx.serverName = '';
		ctx.sharePlace = false;
		ctx.responsesUnread = 0;
		ctx.hasOthers = s?.hasOthers ?? false;
		ctx.refresh = loadMeta;
	}

	setContext(CIRCLE_CTX, ctx);

	beforeNavigate(({ from, to }) => {
		if (!ctx.circleId || to?.url.pathname !== '/search' || !searchScopeChanges(from?.url, to.url))
			return;
		rememberSearchCircle({
			origin: ctx.origin,
			id: ctx.circleId,
			name: ctx.name,
			color: ctx.color,
			canWrite: ctx.canWrite,
			lastReadSeq: ctx.lastReadSeq,
			identityName: ctx.identityName
		});
	});

	// Места нет (C42): полоса вместо строки ввода называет, кто поможет.
	function applySpace(item: CircleListItem) {
		ctx.spaceFull = item.space_full ?? '';
		ctx.ownerName = item.owner_name ?? '';
		ctx.youOwn = item.you_own ?? false;
		// Замерший круг (3.16): писать нельзя никому — как «читает, не пишет».
		ctx.frozenAt = item.frozen_at ?? '';
		ctx.move = item.move;
		if (ctx.frozenAt) ctx.canWrite = false;
		if (ctx.spaceFull === 'server' && !ctx.serverName) {
			void getSession(ctx.origin).then((s) => (ctx.serverName = s?.name ?? ''));
		}
	}

	async function loadAvatarUrl(origin: string, blobId?: string) {
		if (blobId) {
			ctx.avatarBlobId = blobId;
			ctx.avatarUrl = await getMediaUrl(origin, blobId);
		} else {
			ctx.avatarBlobId = '';
			ctx.avatarUrl = '';
		}
	}

	async function loadCirclePhotoUrl(origin: string, blobId?: string) {
		if (blobId) {
			ctx.circlePhotoBlobId = blobId;
			ctx.circlePhotoUrl = await getMediaUrl(origin, blobId);
		} else {
			ctx.circlePhotoBlobId = '';
			ctx.circlePhotoUrl = '';
		}
	}

	async function refreshMeta() {
		if (!ctx.circleId) return;
		const { origin, circleId: id } = ctx;
		const seq = loadSeq;
		try {
			const list = await fetchCircles(origin);
			if (seq !== loadSeq || id !== circleId) return;
			const item = list.find((c) => c.id === id);
			if (item) {
				ctx.lastReadSeq = item.last_read_seq;
				if (item.archive_cycle?.active) ctx.archiveCycle = item.archive_cycle;
				ctx.canWrite = item.status === 'active';
				applySpace(item);
			}
			const detail = await fetchCircleDetail(origin, id);
			if (seq !== loadSeq || id !== circleId) return;
			if (detail.archive_cycle?.active) ctx.archiveCycle = detail.archive_cycle;
			if (detail.identity_id) ctx.identityId = detail.identity_id;
			ctx.editWindowSec = detail.edit_window_sec;
			ctx.sharePlace = detail.share_place ?? true;
			ctx.hasOthers = detail.has_others ?? true;
			void writeHasOthers(origin, id, ctx.hasOthers).catch(() => {});
			ctx.responsesUnread = detail.responses_unread ?? 0;
			const serverName = detail.identity_name?.trim() ?? '';
			if (serverName) {
				ctx.identityName = serverName;
				ctx.identityInitial = circleInitial(serverName);
				await setCircleIdentity(origin, id, serverName);
			}
			if (seq === loadSeq && id === circleId) await loadAvatarUrl(origin, detail.avatar_blob_id);
			if (seq === loadSeq && id === circleId)
				await loadCirclePhotoUrl(origin, detail.circle_avatar_blob_id);
		} catch {
			/* offline */
		}
	}

	function applyInviteContext(resolved: string, name: string, colorToken: string | undefined) {
		const color =
			colorToken && colorToken in CIRCLE_COLORS
				? (colorToken as CircleColor)
				: ('olive' as CircleColor);
		ctx.origin = resolved;
		ctx.circleId = circleId;
		ctx.name = name;
		ctx.color = color;
		ctx.colorHex = CIRCLE_COLORS[color].cssVar;
		ctx.identityName = '';
		ctx.identityId = '';
		ctx.identityInitial = '?';
		ctx.editWindowSec = undefined;
		ctx.lastReadSeq = 0;
		ctx.archiveCycle = undefined;
		ctx.canWrite = true;
		ctx.spaceFull = '';
		ctx.frozenAt = '';
		ctx.move = undefined;
		ctx.refresh = loadMeta;
		rememberLastCircle(circleId);
	}

	async function enterAsInvitee(resolved: string, seq: number): Promise<boolean> {
		const inviteToken = loadInviteJoinToken(circleId);
		if (inviteToken) {
			try {
				const peek = await fetchInvitePeek(resolved, inviteToken);
				if (seq !== loadSeq) return false;
				if (!isCircleInvitePeek(peek)) return false;
				applyInviteContext(resolved, peek.circle_name, peek.color);
				rememberCircleOrigin(circleId, resolved);
				pendingJoinOnly = true;
				ready = true;
				if (!onJoinPage) goto(`/circles/${circleId}/join`);
				return true;
			} catch {
				/* нет живой ссылки — смотрим отложенное вступление */
			}
		}
		try {
			const preview = await fetchJoinPreview(resolved, circleId);
			if (seq !== loadSeq) return false;
			applyInviteContext(resolved, preview.circle_name, preview.color);
			rememberCircleOrigin(circleId, resolved);
			pendingJoinOnly = true;
			ready = true;
			if (!onJoinPage) goto(`/circles/${circleId}/join`);
			return true;
		} catch {
			return false;
		}
	}

	// Номер чтения: снимок, сведения и отказ приходят вразнобой, а показать
	// должен последний запрошенный круг, а не последний ответивший.
	let loadSeq = 0;

	/** Шапка и права круга по списку; сведения с сервера дополняют их. */
	async function applyListMeta(
		resolved: string,
		listItem: CircleListItem,
		detail?: CircleDetail,
		seq = loadSeq
	): Promise<boolean> {
		const storedColor = await getCircleColor(resolved, circleId);
		let color: CircleColor;
		const serverColor = (detail?.color ?? listItem.color) as CircleColor | undefined;
		if (serverColor && serverColor in CIRCLE_COLORS) {
			color = serverColor;
			await setCircleColor(resolved, circleId, color);
		} else {
			color = storedColor ?? 'olive';
		}
		const session = await getSession(resolved);
		const storedIdentity = await getCircleIdentity(resolved, circleId);

		let archiveCycle = listItem.archive_cycle?.active ? listItem.archive_cycle : undefined;
		let identityId = '';
		let editWindowSec: number | null | undefined;
		// Пока настройки круга не загружены, не запрашиваем оригинал с координатами.
		let sharePlace = false;
		let hasOthers = true;
		let responsesUnread = 0;
		let avatarBlobId: string | undefined;
		let circlePhotoBlobId: string | undefined;
		let serverIdentityName = '';
		if (detail) {
			if (detail.archive_cycle?.active) archiveCycle = detail.archive_cycle;
			identityId = detail.identity_id ?? '';
			editWindowSec = detail.edit_window_sec;
			sharePlace = detail.share_place ?? true;
			hasOthers = detail.has_others ?? true;
			responsesUnread = detail.responses_unread ?? 0;
			avatarBlobId = detail.avatar_blob_id;
			circlePhotoBlobId = detail.circle_avatar_blob_id;
			serverIdentityName = detail.identity_name?.trim() ?? '';
		}

		const identityName =
			serverIdentityName || storedIdentity || (session ? ownerNameFromSession(session) : '');
		if (serverIdentityName) {
			await setCircleIdentity(resolved, circleId, serverIdentityName);
		}

		// Пока читали снимок и имена, мог начаться другой круг.
		if (seq !== loadSeq) return false;

		ctx.origin = resolved;
		ctx.circleId = circleId;
		ctx.name = listItem.name;
		ctx.color = color;
		ctx.colorHex = CIRCLE_COLORS[color].cssVar;
		ctx.identityName = identityName;
		ctx.identityId = identityId;
		ctx.identityInitial = circleInitial(identityName);
		ctx.editWindowSec = editWindowSec;
		ctx.sharePlace = sharePlace;
		ctx.hasOthers = hasOthers;
		// Запомнили при обычном открытии: следующая улочка покажет вкладку
		// «Отклики» в первом кадре, без захода в настройки (3.17).
		if (detail) void writeHasOthers(resolved, circleId, hasOthers).catch(() => {});
		ctx.responsesUnread = responsesUnread;
		ctx.arrival = detail?.arrival;
		ctx.lastReadSeq = listItem.last_read_seq;
		ctx.archiveCycle = archiveCycle;
		ctx.canWrite = listItem.status === 'active';
		applySpace(listItem);
		ctx.refresh = refreshMeta;

		rememberLastCircle(circleId);
		ready = true;
		// Аватар шапки — отдельно (C95-2): экран уже открыт, с инициалом лица.
		if (avatarBlobId) {
			loadAvatarUrl(resolved, avatarBlobId).catch(() => {
				ctx.avatarBlobId = '';
				ctx.avatarUrl = '';
			});
		}
		// Фото круга (C239) — так же, после первого кадра.
		if (circlePhotoBlobId) {
			loadCirclePhotoUrl(resolved, circlePhotoBlobId).catch(() => {
				ctx.circlePhotoBlobId = '';
				ctx.circlePhotoUrl = '';
			});
		}
		return true;
	}

	/**
	 * Первый кадр из снимка улочки (C97): экран открывается без сети, а
	 * членство и сведения проверяются следом. «Читает, не пишет» сюда не
	 * входит: там нужен ответ про повторное приглашение.
	 */
	async function paintCachedMeta(resolved: string, seq: number): Promise<void> {
		const [cached, cachedHasOthers] = await Promise.all([
			loadCirclesCached(resolved),
			readHasOthers(resolved, circleId)
		]);
		if (seq !== loadSeq) return;
		const item = cached.find((c) => c.id === circleId);
		if (!item || item.status !== 'active') return;
		const applied = await applyListMeta(resolved, item, undefined, seq);
		// Без detail applyListMeta ставит «есть» оптимистично; снимок признака
		// точнее: в круге из одного вкладка не должна мигнуть (3.17).
		if (applied && cachedHasOthers !== undefined) ctx.hasOthers = cachedHasOthers;
	}

	async function loadMeta() {
		const seq = ++loadSeq;
		const paintKey = pageState.url.pathname;
		let paintedNoted = false;
		let cachePending = false;
		const signalFirstPaint = () => {
			if (!paintedNoted) {
				paintedNoted = true;
				noteCircleFirstPaint(paintKey);
			}
		};
		try {
			pendingJoinOnly = false;
			const resolved = await resolveCircleOrigin(circleId);
			// '' is the same-origin base, not "not found": only null means unknown circle.
			if (resolved === null) {
				// На этом сервере вход есть, и он ответил, что такого круга у вас
				// нет, — так и говорим (1.11), а не молча открываем список: ссылка
				// из письма открылась там, где вошли другой почтой (2026-10-25).
				const here = (await listSessions()).find((s) => normalizeOrigin(s.origin) === '');
				if (seq !== loadSeq) return;
				if (here) {
					const mine = await fetchCircles(here.origin).catch(() => undefined);
					if (seq !== loadSeq) return;
					if (mine && !mine.some((c) => c.id === circleId)) {
						notMember = { server: window.location.host, email: here.email };
						ready = true;
						return;
					}
				}
				// Входа нет вовсе (или сервер не ответил): список кругов уведёт на
				// «Войти», а после кода вернём сюда.
				rememberWantedPath(window.location.pathname + window.location.search);
				goto('/circles');
				return;
			}

			// Лента стартует вместе с проверкой доступа (C95-2): сетевой ход дешевле
			// начать сразу, чем ждать после шапки. Тем, кто не читатель круга,
			// запись снимается ниже. Снимок ленты — первый кадр (C97), сеть следом.
			const reading = circleReading(resolved, circleId, () => ctx.lastReadSeq);
			const cachedFeedFlight = reading.feed.loadCached();
			void reading.feed.load();

			// Снимок улочки — шапка и лента без ожидания сети (C97). Ответ сервера
			// ниже поправит права, имя и сведения; ошибка снимка ничего не решает.
			cachePending = true;
			const metaCacheFlight = paintCachedMeta(resolved, seq);
			void Promise.allSettled([metaCacheFlight, cachedFeedFlight]).then(() => {
				cachePending = false;
				if (seq === loadSeq) signalFirstPaint();
			});
			await metaCacheFlight;
			if (seq !== loadSeq) return;

			// Список и сведения о круге — параллельно (C95-2): отказ списка гасит
			// экраны круга, отказ сведений — «баннера по списку достаточно».
			const [list, detail] = await Promise.all([
				fetchCircles(resolved).catch(() => undefined),
				fetchCircleDetail(resolved, circleId).catch(() => undefined)
			]);
			if (seq !== loadSeq) return;
			let listItem: CircleListItem | undefined = list?.find((c) => c.id === circleId);
			if (!list) {
				// Сервер молчит — показываем, что уже в кэше.
				const cached = await loadCirclesCached(resolved);
				listItem = cached.find((c) => c.id === circleId);
			}

			// Нет читаемого членства — в том числе «gone» после ухода и повторного
			// приглашения. Раньше такой ряд сразу давал «Нет доступа» и не доходил
			// до экрана имени и фото. «Читает, не пишет» тоже проверяем: повторное
			// приглашение иначе открывало хронику и звать было некуда.
			if (listItem?.status === 'left_with_access') {
				const pending = await fetchPendingCircleJoins(resolved).catch(() => [] as string[]);
				if (seq !== loadSeq) return;
				if (pending.includes(circleId) && (await enterAsInvitee(resolved, seq))) {
					dropCircleReading(resolved, circleId);
					return;
				}
			}
			if (!listItem || !membershipReadable(listItem.status)) {
				dropCircleReading(resolved, circleId);
				if (await enterAsInvitee(resolved, seq)) return;
				if (seq !== loadSeq) return;
				denied = true;
				ready = true;
				return;
			}

			await applyListMeta(resolved, listItem, detail, seq);
			// Приехал с кругом (1.10): в ленту — через встречу.
			if (detail?.arrival && seq === loadSeq && page.url.pathname === `/circles/${circleId}`) {
				goto(`/circles/${circleId}/arrived`, { replaceState: true });
			}
		} finally {
			if (!cachePending) signalFirstPaint();
		}
	}

	// Мета круга перечитывается при смене круга, а не только при монтировании:
	// SvelteKit не пересоздаёт макет при смене одного параметра. Делаем это в
	// $effect.pre (C255) до перерисовки и монтирования новой страницы по {#key}:
	// ctx уже принадлежит новому кругу и не сбрасывается в пустой лист Loading.
	let loadedCircle = '';
	$effect.pre(() => {
		const id = circleId;
		if (!id || id === loadedCircle) return;
		const prevId = loadedCircle;
		const prevOrigin = ctx.origin;
		loadedCircle = id;
		// Загруженная лента живёт, пока открыт круг (C95-1): при смене круга
		// запись прошлого круга больше не нужна. Снимаем по старому origin.
		if (prevId) dropCircleReading(prevOrigin, prevId);
		ctx.sharePlace = false;
		denied = false;
		notMember = null;
		pendingJoinOnly = false;
		const nextSeed = searchCircleSeed(pageState.url.pathname, id) ?? takeCircleSeed(id);
		const knownOrigin = nextSeed?.origin ?? peekCircleOrigin(id);
		if (nextSeed) {
			rememberCircleOrigin(id, nextSeed.origin);
			applySeedToCtx(nextSeed, id, nextSeed.origin);
			// Кадр остаётся рисованным: сид + снимок кэша лягут сразу, сеть поправит.
			ready = true;
		} else {
			// Без свежего сида (например, «Назад» из истории) имени и цвета синхронно
			// нет — не затираем шапку пустой строкой. Мету из снимка поставит
			// paintCachedMeta и сам выставит ready = true; промежуточная заставка
			// под слоем View Transition на экран не попадает, а снимок нового кадра
			// ждёт noteCircleFirstPaint после снимка меты и ленты.
			ready = false;
			if (knownOrigin !== null) rememberCircleOrigin(id, knownOrigin);
		}
		untrack(() => void loadMeta());
	});

	// Круг закрыт — загруженная лента (C95-1) больше не нужна.
	onDestroy(() => {
		if (loadedCircle) dropCircleReading(ctx.origin, loadedCircle);
	});
</script>

{#if notMember}
	<!-- Кадр 1.11. Названия круга не знаем: сервер не скажет его тому, кто не в круге. -->
	<PlainLayout app>
		<ScreenTitle class="mt-16">Вас нет в этом круге</ScreenTitle>
		<Hint class="ink">
			Ссылка ведёт в круг на сервере {notMember.server}. Здесь вы вошли как {notMember.email} — с этой
			почтой вас в нём нет.
		</Hint>
		<Hint>Если в круг вы входили другой почтой, откройте ссылку там, где вошли с ней.</Hint>
		<Button variant="colored" onclick={() => goto('/circles')}>К кругам</Button>
	</PlainLayout>
{:else if denied}
	<PlainLayout app>
		<EmptyState title="Нет доступа">
			<a class="under" href="/circles">К кругам</a>
		</EmptyState>
	</PlainLayout>
{:else if ready && !(pendingJoinOnly && !onJoinPage)}
	<!-- Экраны круга грузят данные при монтировании; смена одного параметра
	     (другая запись, другой день) их не пересоздаёт — пересоздаём по пути.
	     Путь — из $app/state: он меняется в том же такте, что и сам экран.
	     Стор $app/stores отставал, и новый экран монтировался дважды — второй
	     экземпляр терял то, что первый уже забрал (фото из строки ввода). -->
	{#key pageState.url.pathname}
		{@render children()}
	{/key}
{:else}
	<!-- Круг ещё не прочитан (или идёт переход на вступление): раньше здесь
	     был пустой экран. -->
	<PlainLayout app>
		<Loading />
	</PlainLayout>
{/if}
