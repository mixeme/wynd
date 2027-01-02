<script lang="ts">
	import PullRefreshBand from '$ui/data/PullRefresh.svelte';

	// План 76: на широком окне улица стоит левой колонкой рядом с открытым
	// кругом — этот круг отмечается в списке. Телефонный экран не меняется.
	let {
		selectedId = null,
		hideSearch = false,
		onemptychange,
		compactEmpty = false
	}: {
		selectedId?: string | null;
		/** В раскладке поиск — в шапке правой панели; слева лупы нет. */
		hideSearch?: boolean;
		/** C267: сообщает каркасу, пуста ли улица, и отдаёт данные приветствия. */
		onemptychange?: (
			empty: boolean,
			welcome?: {
				facts: { title: string; text: string }[];
				session?: { email: string; name: string; host: string } | null;
			}
		) => void;
		/** C267: пустая улица на рейле 76 px — только иконки и «+», полное приветствие справа. */
		compactEmpty?: boolean;
	} = $props();
	import { PullRefresh } from '$lib/gestures/pullRefresh.svelte';
	import EmptyState from '$ui/data/EmptyState.svelte';
	import { uuid } from '$lib/uuid';
	import { onDestroy, onMount } from 'svelte';
	import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
	import { rememberScroll, restoreScroll, scrollKey } from '$lib/navigation/scrollSpot';
	import { detailEntryOptions } from '$lib/navigation/detailEntry';
	import CircleRow from '$ui/data/CircleRow.svelte';
	import Chip from '$ui/forms/Chip.svelte';
	import ChipGroup from '$ui/forms/ChipGroup.svelte';
	import FoldHeader from '$ui/data/FoldHeader.svelte';
	import GroupFoldCard from '$ui/data/GroupFoldCard.svelte';
	import Button from '$ui/forms/Button.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import Loading from '$ui/Loading.svelte';
	import Icon from '$ui/Icon.svelte';
	import PayStreetBanner from '$ui/data/PayStreetBanner.svelte';
	import NewsBanner from '$ui/data/NewsBanner.svelte';
	import PushBanner from '$ui/data/PushBanner.svelte';
	import { androidPushAvailable } from '$lib/android/push';
	import {
		androidPushAttention,
		androidPushBannerDismissed,
		dismissAndroidPushBanner,
		openAndroidPushSettings,
		setAndroidPushEnabled,
		type AndroidPushAttention
	} from '$lib/push/push';
	import { syncFailureHint } from '$lib/push/feedback';
	import { PUSH_RELEASES_PAGE } from '$lib/push/install';
	import { androidUpdate } from '$lib/android/update.svelte';
	import HintBanner from '$ui/data/HintBanner.svelte';
	import Dialog from '$ui/overlays/Dialog.svelte';
	import Scrim from '$ui/overlays/Scrim.svelte';
	import { closeBrowserHint, showBrowserHint } from '$lib/session/browserHint';
	import { closeAndroidAppHint, showAndroidAppHint } from '$lib/session/appHint';
	import { closePwaHint, pwaInstallSteps, showPwaHint } from '$lib/session/pwaHint';
	import { promptPwaInstall } from '$lib/pwa/install';
	import { hasUnseenNews, latestNewsVersion, markNewsSeen } from '$lib/news/seen';
	import IconButton from '$ui/forms/IconButton.svelte';
	import Input from '$ui/forms/Input.svelte';
	import SectionLabel from '$ui/data/SectionLabel.svelte';
	import SettingsRow from '$ui/data/SettingsRow.svelte';
	import TextButton from '$ui/forms/TextButton.svelte';
	import ShellLayout from '$lib/layouts/ShellLayout.svelte';
	import {
		byFreshness,
		loadStreet,
		loadStreetCached,
		sortStreetCircles,
		type StreetCircle
	} from '$lib/circles/circles';
	import { peekStreetMemory } from '$lib/circles/street-memory';
	import { rememberCircleSeed } from '$lib/circles/seed';
	import { normalizeOrigin } from '$lib/api/client';
	import {
		applyStreetOpToView,
		groupOrigins,
		queueStreetOp,
		type StreetGroupView
	} from '$lib/circles/street';
	import type { StreetOpRecord } from '$lib/idb/db';
	import { rememberCircleOrigin } from '$lib/circles/origin';
	import {
		LONG_PRESS_MS,
		markLongPress,
		swallowsClick,
		type PressMark
	} from '$lib/gestures/longpress';
	import { rightClickMenusEnabled } from '$lib/desktop/contextmenu';
	import { displayHost } from '$lib/auth/origin';
	import { isServerDown } from '$lib/session/connection.svelte';
	import { isServerClosed, serverParam } from '$lib/pay/closed.svelte';
	import { deleteGroup, listGroups, putGroup } from '$lib/idb/db';
	import { registerRefetch } from '$lib/sync/sync';
	import { LiveRead } from '$lib/sync/live-read';
	import { initSession, isDark, loadSessions } from '$lib/session/session.svelte';
	import {
		dismissPayBanner,
		fetchPayStatus,
		formatPayDate,
		registerPayRefetch,
		type PayStatus
	} from '$lib/pay/pay';
	import type { SessionRecord } from '$lib/idb/db';

	// Возврат из круга (C97): строки прошлого захода — в первый кадр, без
	// чтения базы и без заставки.
	const remembered = peekStreetMemory();
	let paintedFromMemory = Boolean(remembered);
	let circles = $state<StreetCircle[]>(remembered?.circles ?? []);
	// Группы со всех серверов, сложенные по названию (A2): название — ключ.
	let groups = $state<StreetGroupView[]>(remembered?.groups ?? []);
	let sessions = $state<SessionRecord[]>([]);
	let payStatus = $state<PayStatus | undefined>();
	let loading = $state(!remembered);
	// «Что нового?» — пока свежую запись не открыли и не закрыли (7.7).
	let newsUnseen = $state(hasUnseenNews());
	// Подсказка про браузер (7.7а) — на Android, кроме Chrome и Vivaldi.
	let browserHint = $state(showBrowserHint());
	// Баннер про приложение Wynd для Android (C139) — в любом вебе на Android.
	let appHint = $state(showAndroidAppHint());
	// Баннер про веб-приложение на главный экран (план 74) — в браузере.
	let pwaHint = $state(showPwaHint());
	// Причина, по которой уведомления не работают (шаг 9 плана 76).
	let pushAttention = $state<AndroidPushAttention>(null);
	let pushBusy = $state(false);
	let pushHint = $state('');
	// Системного окна установки нет (Firefox, Safari) — показываем шаги меню.
	let installHelp = $state(false);
	// Отметка последнего длинного нажатия: клик в её хвосте — часть того же
	// жеста (GUI-6). Прежний общий флаг гасили в каждом обработчике, и
	// порядок pointerup/click решал исход.
	let pressMark = $state<PressMark>(null);
	let pinMenuKey = $state<string | null>(null);
	let creatingGroup = $state(false);
	let newGroupName = $state('');
	let groupMenuName = $state<string | null>(null);
	let editingGroupName = $state<string | null>(null);
	let editGroupName = $state('');
	let groupAddOpenName = $state<string | null>(null);
	let fabMenuOpen = $state(false);
	let groupLongPressTimer: ReturnType<typeof setTimeout> | undefined;
	let longPressTimer: ReturnType<typeof setTimeout> | undefined;
	let fabLongPressTimer: ReturnType<typeof setTimeout> | undefined;

	// Обновление жестом (3.5) — и здесь, не только в ленте круга: тянешь список
	// от верха, знак дорисовывается, отпустил — круги перечитываются.
	let listEl: HTMLDivElement | undefined = $state();

	function shellBody(): HTMLElement | null {
		return (listEl?.closest('.shell-body') as HTMLElement | null) ?? null;
	}

	function listScrollTop(): number {
		return shellBody()?.scrollTop ?? 0;
	}

	// Прокрутка улицы (C261, возврат принятого в C154/C157): StreetLayout
	// всегда рисует .shell-body, даже в браузере — SvelteKit восстанавливает
	// только прокрутку окна, внутренний контейнер помним сами, как в FormLayout.
	// Ставим её сразу в afterNavigate (restoreScroll шагает синхронно), к первому
	// кадру с содержимым из памяти улицы (C97). На Android системная «Назад»
	// приходит событием wynd:android-back → navigateBack(), и шаг с подъёмом
	// идёт через goto(..., { replaceState: true }) (type === 'goto', без popstate);
	// restoreScroll срабатывает только при наличии сохранённого места, поэтому
	// прямой переход по ссылке (type === 'link') старую прокрутку не поднимает.
	let stopScrollRestore = () => {};
	beforeNavigate(({ from }) => {
		const body = shellBody();
		if (body && from?.url) rememberScroll(scrollKey(from.url), body.scrollTop);
	});
	afterNavigate(({ type, to }) => {
		stopScrollRestore();
		if ((type === 'popstate' || type === 'goto') && to?.url && to.url.pathname === '/circles') {
			const body = shellBody();
			if (body) stopScrollRestore = restoreScroll(body, scrollKey(to.url));
		}
	});

	const ptr = new PullRefresh(listScrollTop, () => live.request());
	onDestroy(() => {
		stopScrollRestore();
		ptr.destroy();
		live.stop();
		clearTimeout(railBannersTimer);
	});

	// Обновления идут вперемешку (жест, поток, действие на улочке). LiveRead
	// держит один запрос за раз: событие во время чтения даёт ровно один
	// догоняющий, а параллельных чтений и поздних старых ответов нет.
	const live = new LiveRead(refresh);
	// Статус оплаты — фоном (C95-3): он может ответить после следующего
	// обновления, поэтому показывается только ответ своего поколения.
	let refreshSeq = 0;
	// Свежий ответ уже на экране: снимок его не перетирает.
	let freshApplied = false;

	/**
	 * Первый кадр улочки из снимков на устройстве (C97): возврат из круга не
	 * ждёт сети. Свежие ряды и статус оплаты приносит refresh следом.
	 */
	async function paintCachedStreet() {
		// Память захода свежее снимка в базе — её и оставляем до ответа сети.
		if (paintedFromMemory) return;
		const street = await loadStreetCached();
		if (!street || freshApplied) return;
		circles = street.circles;
		groups = street.groups;
		loading = false;
	}

	async function refresh() {
		const seq = ++refreshSeq;
		const street = await loadStreet();
		if (seq !== refreshSeq) return;
		freshApplied = true;
		circles = street.circles;
		groups = street.groups;
		// Статус оплаты — фоном (C95-3): круги нажимаются, как только готовы
		// строки; полосы оплаты дорисовываются, когда статус дошёл.
		loading = false;
		// Все входы отозваны (C99): с улицы — на «Войти», а не в пустую улочку.
		const left = await loadSessions();
		if (seq !== refreshSeq) return;
		if (!left.length) {
			goto('/');
			return;
		}
		sessions = left;
		if (streetSession) {
			void fetchPayStatus(streetSession.origin)
				.then((status) => {
					if (seq === refreshSeq) payStatus = status;
				})
				.catch(() => {
					if (seq === refreshSeq) payStatus = undefined;
				});
		}
	}

	/** Перечитать состояние уведомлений Android для баннера на улице. */
	async function refreshPushBanner() {
		if (!androidPushAvailable() || androidPushBannerDismissed()) {
			pushAttention = null;
			return;
		}
		try {
			pushAttention = await androidPushAttention();
		} catch {
			pushAttention = null;
		}
	}

	/** Действие кнопки баннера: ведёт к включению или настройке. */
	async function handlePushAction() {
		const reason = pushAttention;
		if (!reason) return;
		if (reason === 'disabled') {
			if (pushBusy) return;
			pushBusy = true;
			pushHint = '';
			try {
				const result = await setAndroidPushEnabled(true);
				if (result.reason === 'distributor') {
					// Мост не нашёл дистрибьютор — на экран «Уведомления», где видна причина и путь дальше.
					goto('/settings/app/notify');
					return;
				}
				if (result.enabled && result.sync?.anyRegistered) {
					pushAttention = null;
					return;
				}
				if (result.sync?.failures?.length) {
					pushHint = syncFailureHint(result.sync.failures, result.sync.anyRegistered, 'Wynd Push');
				}
			} catch {
				/* Ниже перечитаем состояние — баннер объяснит, что осталось. */
			} finally {
				pushBusy = false;
			}
			await refreshPushBanner();
			return;
		}
		if (reason === 'permission') {
			await openAndroidPushSettings();
			return;
		}
		if (reason === 'distributor') {
			location.href = PUSH_RELEASES_PAGE;
			return;
		}
		if (reason === 'server') goto('/settings/app');
	}

	onMount(() => {
		let unsubs: Array<() => void> = [];
		void initSession()
			.then(() => loadSessions())
			.then((loaded) => {
				sessions = loaded;
				if (!loaded.length) {
					goto('/');
					return;
				}
				// Состояние уведомлений — после входов: без них баннеру нечего
				// включать, а доставщик ещё может быть не установлен.
				void refreshPushBanner();
				// Снимок — сразу (C97), сеть — следом.
				void paintCachedStreet();
				void live.request();
				unsubs = loaded.map((session) =>
					registerRefetch({ origin: session.origin, refetch: () => live.request() })
				);
				// Решение по подписке (C165): полосы оплаты улицы перечитывают
				// статус сами — только своей уличной сессии, как и refresh().
				for (const session of loaded) {
					unsubs.push(
						registerPayRefetch(session.origin, () => {
							if (!streetSession || session.origin !== streetSession.origin) return;
							const seq = ++refreshSeq;
							void fetchPayStatus(session.origin)
								.then((status) => {
									if (seq === refreshSeq) payStatus = status;
								})
								.catch(() => {
									if (seq === refreshSeq) payStatus = undefined;
								});
						})
					);
				}
			});
		return () => unsubs.forEach((u) => u());
	});

	// Возврат в приложение — доставщик мог появиться или разрешение выдали
	// в системных настройках. Перечитываем, чтобы баннер не устарел.
	onMount(() => {
		const visible = () => {
			if (document.visibilityState === 'visible') void refreshPushBanner();
		};
		document.addEventListener('visibilitychange', visible);
		return () => document.removeEventListener('visibilitychange', visible);
	});

	// Молчит один сервер из нескольких — общей полосы нет, сказано у его кругов (7.40).
	function silentHost(circle: StreetCircle): string | undefined {
		return isServerDown(circle.origin) ? displayHost(circle.origin) : undefined;
	}

	// Подписка кончилась на сервере круга (10.16) — так же, у его кругов.
	function closedHost(circle: StreetCircle): string | undefined {
		return isServerClosed(circle.origin) ? displayHost(circle.origin) : undefined;
	}

	const circleMap = $derived(new Map(circles.map((c) => [circleKey(c), c])));
	const groupedKeys = $derived(new Set(groups.flatMap((g) => g.keys)));
	const pinned = $derived(circles.filter((c) => c.pinned));
	const rest = $derived(circles.filter((c) => !c.pinned && !groupedKeys.has(circleKey(c))));
	const empty = $derived(!loading && circles.length === 0);
	$effect(() =>
		onemptychange?.(empty, {
			facts: streetFacts,
			session: streetSession
				? {
						email: streetSession.email,
						name: streetSession.name,
						host: displayHost(streetSession.origin)
					}
				: null
		})
	);
	const streetSession = $derived(sessions[0]);

	// Рассказ пустой улочки (2.6): что такое Wynd и чем он не соцсеть.
	const streetFacts = $derived([
		{
			title: 'Круги вместо ленты',
			text: 'У каждого круга свой журнал и свои люди: семья, друзья, коллеги. Общей ленты нет — записи читают только внутри круга.'
		},
		{
			title: 'В каждом круге — своё имя',
			text: 'Как вас зовут в семье и как среди друзей, решаете вы. Имя из одного круга в другой не переходит.'
		},
		{
			title: 'Видно то, что вы застали',
			text: 'Кто пришёл позже, не видит того, что было до него. Кто ушёл — того, что стало после.'
		},
		{
			title: 'Посторонних нет',
			text: 'Ни подписчиков, ни рекомендаций, ни рекламы. В круг попадают только по ссылке от того, кто уже в нём.'
		},
		{
			title: `Всё хранится на ${streetSession ? displayHost(streetSession.origin) : 'этом сервере'}`,
			text: 'Сервер держит его администратор, данные на нём не зашифрованы. Пользуясь им, вы доверяете этому человеку.'
		}
	]);
	const showDonateBanner = $derived(
		payStatus?.banner && !payStatus.dismissed && payStatus.has_requisites
	);
	const showReminder = $derived(
		Boolean(
			payStatus?.reminder && payStatus.expires_at && payStatus.has_requisites && !payStatus.pending
		)
	);
	const showPendingNotice = $derived(
		payStatus?.pending && !payStatus.expired && payStatus.pending_at
	);

	function circleKey(circle: StreetCircle): string {
		return `${circle.origin}:${circle.id}`;
	}

	function isSelected(circle: StreetCircle): boolean {
		return selectedId !== null && circle.id === selectedId;
	}

	// Закрепление — переезд, как «Отмеченные» в Slack (владелец, 2026-10-22:
	// «С переездом»): закреплённый круг стоит только сверху, группа его помнит
	// и покажет снова, когда открепят. Счётчик группы — по тому, что в ней
	// видно: раньше он считал и уехавшие, и группа с числом была пустой.
	function circlesInGroup(group: StreetGroupView): StreetCircle[] {
		return group.keys
			.map((key) => circleMap.get(key))
			.filter((c): c is StreetCircle => c !== undefined && !c.pinned)
			.sort(byFreshness);
	}

	function groupMemberCount(group: StreetGroupView): number {
		return circlesInGroup(group).length;
	}

	function circleGroupName(circle: StreetCircle): string | undefined {
		const key = circleKey(circle);
		return groups.find((g) => g.keys.includes(key))?.name;
	}

	// План 89: лестница списка кругов на широком окне. Нижняя ступень
	// (1060–1199.98 px, рейл 76 px) не раскрывается наведением: карточка круга
	// и полные баннеры всплывают рядом с рейлом и порталятся в body.
	const RAIL_LADDER_QUERY = '(min-width: 1060px) and (max-width: 1199.98px)';
	let railStep = $state(false);

	function railLadderMatches(): boolean {
		return (
			typeof window !== 'undefined' &&
			typeof window.matchMedia === 'function' &&
			window.matchMedia(RAIL_LADDER_QUERY).matches
		);
	}

	let railHover = $state<{
		circle: StreetCircle;
		group: string | undefined;
		top: number;
		left: number;
	} | null>(null);
	// Меню строки/группы на компактных ступенях (76 и 200) рисуется плавающим меню
	// рядом с колонкой, а не сжатой карточкой внутри неё (railMenu = null — в потоке).
	const COMPACT_MENU_QUERY = '(min-width: 1060px) and (max-width: 1439.98px)';
	let menuPopStep = $state(false);
	let railMenuView = $state<'main' | 'groups'>('main');
	let railMenu = $state<{ top: number; left: number; circle: StreetCircle | null } | null>(null);

	function ladderMenuMatches(): boolean {
		return (
			typeof window !== 'undefined' &&
			typeof window.matchMedia === 'function' &&
			window.matchMedia(COMPACT_MENU_QUERY).matches
		);
	}

	// Денежные/подписка (приоритет важности) отдельно от информационных подсказок.
	const hasMoneyBanners = $derived(
		Boolean(
			(showDonateBanner && payStatus?.banner) ||
			(showReminder && payStatus?.expires_at) ||
			(showPendingNotice && payStatus?.pending_at)
		)
	);
	const lightBannerCount = $derived(
		(androidUpdate.available && !androidUpdate.hidden ? 1 : 0) +
			(browserHint && !empty ? 1 : 0) +
			(pwaHint && !empty ? 1 : 0) +
			(appHint && !empty ? 1 : 0) +
			(pushAttention ? 1 : 0) +
			(newsUnseen && !empty ? 1 : 0)
	);

	let railBannersOpen = $state<'money' | 'light' | null>(null);
	let railBannersPinned = $state(false);
	let railBannersPos = $state({ top: 8, left: 84 });
	let railBannersTimer: ReturnType<typeof setTimeout> | undefined;

	function keepRailBanners() {
		if (railBannersTimer) {
			clearTimeout(railBannersTimer);
			railBannersTimer = undefined;
		}
	}

	function closeRailBannersNow() {
		keepRailBanners();
		railBannersOpen = null;
		railBannersPinned = false;
	}

	function showRailHover(circle: StreetCircle, row: HTMLElement | null) {
		closeRailBannersNow();
		if (!row || !railLadderMatches() || pinMenuKey !== null || groupMenuName !== null) {
			railHover = null;
			return;
		}
		const rect = row.getBoundingClientRect();
		const panelRight = row.closest('.split-side')?.getBoundingClientRect().right ?? rect.right;
		const reservedH = 150;
		const top = Math.max(8, Math.min(rect.top, window.innerHeight - reservedH - 8));
		railHover = { circle, group: circleGroupName(circle), top, left: Math.round(panelRight) + 8 };
	}

	function onCircleHoverEnter(circle: StreetCircle, e: MouseEvent) {
		showRailHover(circle, e.currentTarget as HTMLElement);
	}

	function onCircleFocus(circle: StreetCircle, e: FocusEvent) {
		const row = e.currentTarget as HTMLElement | null;
		if (!row || !railLadderMatches()) return;
		// По клавиатурному фокусу — да, по фокусу после клика мышью — нет.
		try {
			if (!row.matches(':focus-visible')) return;
		} catch {
			// Движок без :focus-visible — показываем по любому фокусу.
		}
		showRailHover(circle, row);
	}

	function onCircleRowLeave() {
		cancelLongPress();
		railHover = null;
	}

	function openRailMenuForRow(rowEl: HTMLElement | null, circle: StreetCircle | null = null) {
		railHover = null;
		closeRailBannersNow();
		railMenuView = 'main';
		if (!rowEl || !ladderMenuMatches()) {
			railMenu = null;
			return;
		}
		const rect = rowEl.getBoundingClientRect();
		const panelRight = rowEl.closest('.split-side')?.getBoundingClientRect().right ?? rect.right;
		const reservedH = circle ? 230 : 170;
		const top = Math.max(8, Math.min(rect.top - 8, window.innerHeight - reservedH - 8));
		railMenu = { top, left: Math.round(panelRight) + 8, circle };
	}

	// Кладёт круг в выбранную группу штатной функцией улочки (круг живёт в одной
	// группе; из закреплённых переезжает в группу — A13) и закрывает меню.
	async function pickMenuGroup(circle: StreetCircle, name: string) {
		pinMenuKey = null;
		railMenu = null;
		railMenuView = 'main';
		await addCircleToGroup(circle, name);
	}

	// Портал в body: всплывающая карточка не обрезается overflow прокручиваемого списка.
	function portal(node: HTMLElement) {
		if (typeof document === 'undefined') return;
		document.body.appendChild(node);
		return {
			destroy() {
				node.remove();
			}
		};
	}

	$effect(() => {
		if (typeof window === 'undefined') return;
		const mq = window.matchMedia(RAIL_LADDER_QUERY);
		const cmq = window.matchMedia(COMPACT_MENU_QUERY);
		const hideFloaters = () => {
			railStep = mq.matches;
			menuPopStep = cmq.matches;
			railHover = null;
			closeRailBannersNow();
			if (!cmq.matches) railMenu = null;
		};
		hideFloaters();
		mq.addEventListener?.('change', hideFloaters);
		cmq.addEventListener?.('change', hideFloaters);
		window.addEventListener('scroll', hideFloaters, true);
		window.addEventListener('resize', hideFloaters);
		return () => {
			mq.removeEventListener?.('change', hideFloaters);
			cmq.removeEventListener?.('change', hideFloaters);
			window.removeEventListener('scroll', hideFloaters, true);
			window.removeEventListener('resize', hideFloaters);
		};
	});

	$effect(() => {
		if (!menuPopStep || (pinMenuKey === null && groupMenuName === null)) railMenu = null;
		if (pinMenuKey !== null || groupMenuName !== null) railHover = null;
		if (railBannersOpen === 'light' && lightBannerCount === 0) closeRailBannersNow();
		if (railBannersOpen === 'money' && !hasMoneyBanners) closeRailBannersNow();
	});

	function openRailBanners(kind: 'money' | 'light', e: MouseEvent) {
		keepRailBanners();
		if (!railLadderMatches()) {
			closeRailBannersNow();
			return;
		}
		railHover = null;
		const el = e.currentTarget as HTMLElement;
		const r = el.getBoundingClientRect();
		const panelRight = el.closest('.split-side')?.getBoundingClientRect().right ?? r.right;
		const reservedH = kind === 'money' ? 120 : 235;
		// Панель всплывает напротив своей плашки; верх не режет буквы заголовка/вкладок.
		const wantedTop = Math.max(8, Math.min(r.top - 4, window.innerHeight - reservedH - 8));
		const textBoxes = [
			...document.querySelectorAll('.split-main .cbar .top .t, .split-main .tabs [role="tab"]')
		]
			.map((node) => {
				const b = node.getBoundingClientRect();
				return { top: b.top, bottom: b.bottom };
			})
			.filter((b) => b.bottom > 0 && b.top < window.innerHeight);
		let top = wantedTop;
		for (const box of textBoxes) {
			if (top > box.top - 3 && top < box.bottom + 3) {
				const toUp = box.top - 6 - top;
				const toDown = box.bottom + 6 - top;
				top += Math.abs(toUp) <= Math.abs(toDown) ? toUp : toDown;
			}
		}
		railBannersPos = { top: Math.max(8, top), left: Math.round(panelRight) + 8 };
		railBannersOpen = kind;
	}

	function onBannerFlagEnter(kind: 'money' | 'light', e: MouseEvent) {
		railBannersPinned = false;
		openRailBanners(kind, e);
	}

	function scheduleCloseRailBanners() {
		keepRailBanners();
		railBannersTimer = setTimeout(() => {
			if (!railBannersPinned) railBannersOpen = null;
		}, 240);
	}

	function toggleRailBannersPin(kind: 'money' | 'light', e: MouseEvent) {
		keepRailBanners();
		if (!railLadderMatches()) {
			closeRailBannersNow();
			return;
		}
		if (railBannersOpen === kind && railBannersPinned) {
			closeRailBannersNow();
			return;
		}
		openRailBanners(kind, e);
		railBannersPinned = true;
	}

	// Круг, где ещё не выбрано имя, в группу не кладётся: участия пока нет.
	// Вышедший с правом читать — кладётся (A2): круг на его улочке.
	function addableCirclesForGroup(group: StreetGroupView): StreetCircle[] {
		// Закреплённый тоже предлагается (A13, владелец 2026-10-23: «Как в Slack»):
		// кладём — он переезжает в группу и открепляется. Даже если группа его
		// помнит: сейчас он виден только среди закреплённых.
		return circles.filter(
			(c) => !c.pendingJoin && (c.pinned || !group.keys.includes(circleKey(c)))
		);
	}

	function showGroupChips(group: StreetGroupView): boolean {
		if (!addableCirclesForGroup(group).length) return false;
		return groupMemberCount(group) === 0 || groupAddOpenName === group.name;
	}

	function openCircle(circle: StreetCircle) {
		// Нажатие при открытом меню закрывает его и на этом останавливается —
		// иначе тем же тапом человек проваливался бы в круг.
		const menuOpen = pinMenuKey !== null || groupMenuName !== null || fabMenuOpen;
		pinMenuKey = null;
		groupMenuName = null;
		fabMenuOpen = false;
		railHover = null;
		closeRailBannersNow();
		if (menuOpen || swallowsClick(pressMark)) return;
		// Закрытый подпиской сервер — его «Доступ закрыт» (10.17), а не круг.
		if (isServerClosed(circle.origin)) {
			goto(`/circles?closed=${serverParam(circle.origin)}`, {
				state: { closedTitle: circle.name }
			});
			return;
		}
		rememberCircleOrigin(circle.id, circle.origin);
		// Снимок строки улочки — шапке круга на первый кадр (C97).
		rememberCircleSeed({
			origin: normalizeOrigin(circle.origin),
			id: circle.id,
			name: circle.name,
			color: circle.colorToken ?? 'olive',
			lastReadSeq: circle.lastReadSeq ?? 0,
			canWrite: !circle.readOnly,
			identityName: circle.identityName,
			hasOthers: circle.hasOthers
		});
		// Смена круга в левой колонке заменяет запись истории: «Назад» из
		// круга возвращает к списку, а не мотает открытые круги.
		goto(
			circle.pendingJoin ? `/circles/${circle.id}/join` : `/circles/${circle.id}`,
			detailEntryOptions(selectedId !== null)
		);
	}

	// Тап мимо открытого меню закрывает его. Отметка «жест поглощён» — как
	// после удержания: иначе тот же тап по строке ещё и открывал бы круг.
	function onWindowPointerDown(e: PointerEvent) {
		const target = e.target instanceof Element ? e.target : null;
		if (!target) return;
		let closed = false;
		if (fabMenuOpen && !target.closest('.fab-wrap')) {
			fabMenuOpen = false;
			closed = true;
		}
		if (
			(pinMenuKey !== null || groupMenuName !== null) &&
			!target.closest('.circle-row-card, .rail-menu-pop')
		) {
			pinMenuKey = null;
			groupMenuName = null;
			closed = true;
		}
		// Закреплённая (тапом) панель баннеров на рейле закрывается касанием вне её и плашек.
		if (
			railBannersPinned &&
			railBannersOpen &&
			!target.closest('.rail-banners-pop') &&
			!target.closest('.rail-banner-dock')
		) {
			closeRailBannersNow();
		}
		if (closed) pressMark = markLongPress();
	}

	function onWindowKeyDown(e: KeyboardEvent) {
		if (e.key !== 'Escape') return;
		if (railBannersOpen) closeRailBannersNow();
		if (railHover) railHover = null;
		if (railMenu && (pinMenuKey !== null || groupMenuName !== null)) {
			pinMenuKey = null;
			groupMenuName = null;
			railMenu = null;
		}
	}

	// Один круг может стоять и в «Закреплённых», и в группе: меню открывается
	// у той строки, которую держали, — ключ несёт раздел.
	function menuKey(section: string, circle: StreetCircle): string {
		return `${section}|${circleKey(circle)}`;
	}

	function startLongPress(circle: StreetCircle, section: string, e?: MouseEvent) {
		if (circle.pendingJoin) return;
		const rowEl = e?.currentTarget instanceof HTMLElement ? e.currentTarget : null;
		clearTimeout(longPressTimer);
		longPressTimer = setTimeout(() => {
			pressMark = markLongPress();
			pinMenuKey = menuKey(section, circle);
			if (ladderMenuMatches()) openRailMenuForRow(rowEl, circle);
		}, LONG_PRESS_MS);
	}

	function cancelLongPress() {
		clearTimeout(longPressTimer);
	}

	// Закрепление и группы — изменения раскладки на сервере круга (A2): уходят
	// при обновлении списка, молчащий сервер получит их, когда ответит.
	// Изменение — сразу на экране, серверам — в фоне: молчащий отвечал бы
	// секундами, а раскладка до A2 менялась мгновенно.
	async function changeStreet(ops: StreetOpRecord[]) {
		for (const op of ops) {
			await queueStreetOp(op);
			groups = applyStreetOpToView(groups, op);
		}
		void live.request();
	}

	async function confirmPin(circle: StreetCircle) {
		const pinnedAt = circle.pinned ? 0 : Date.now();
		pinMenuKey = null;
		circles = sortStreetCircles(
			circles.map((c) => (c === circle ? { ...c, pinned: pinnedAt > 0, pinnedAt } : c))
		);
		await changeStreet([
			pinnedAt
				? { origin: circle.origin, op: 'pin', circle_id: circle.id, pinned_at: pinnedAt }
				: { origin: circle.origin, op: 'unpin', circle_id: circle.id }
		]);
	}

	let groupDownAt = 0;
	let groupMenuOpenedAt = 0;

	function onGroupPointerDown(name: string, e: PointerEvent) {
		if (e.pointerType === 'mouse' && e.button !== 0) return;
		groupDownAt = Date.now();
		startGroupLongPress(name, e);
	}

	function onGroupPointerUp(group: StreetGroupView) {
		const short = Date.now() - groupDownAt < LONG_PRESS_MS;
		const openedByThisHold = groupMenuOpenedAt >= groupDownAt && groupMenuName === group.name;
		cancelGroupLongPress();
		if (!short || openedByThisHold || swallowsClick(pressMark)) return;
		groupMenuName = null;
		void setGroupCollapsed(group, !group.collapsed);
	}

	// Свёрнута ли группа — только на этом устройстве: запись по названию.
	// Записи нет — группа пришла с сервера, значит, в ней бывали круги.
	async function setGroupCollapsed(group: StreetGroupView, collapsed: boolean) {
		groups = groups.map((item) => (item.name === group.name ? { ...item, collapsed } : item));
		const record = (await listGroups()).find((g) => g.name === group.name);
		await putGroup({
			id: record?.id ?? uuid(),
			name: group.name,
			circleIds: [],
			collapsed,
			filled: record ? record.filled : true
		});
	}

	async function addCircleToGroup(circle: StreetCircle, name: string) {
		const ops: StreetOpRecord[] = [];
		if (circle.pinned) {
			circles = sortStreetCircles(
				circles.map((c) => (c === circle ? { ...c, pinned: false, pinnedAt: 0 } : c))
			);
			ops.push({ origin: circle.origin, op: 'unpin', circle_id: circle.id });
		}
		ops.push({ origin: circle.origin, op: 'group', circle_id: circle.id, name });
		await changeStreet(ops);
		const group = groups.find((g) => g.name === name);
		if (group && addableCirclesForGroup(group).length === 0) {
			groupAddOpenName = null;
		}
	}

	async function removeFromGroup(circle: StreetCircle) {
		if (!circleGroupName(circle)) return;
		pinMenuKey = null;
		await changeStreet([{ origin: circle.origin, op: 'ungroup', circle_id: circle.id }]);
	}

	// Новая группа пуста — серверам она не нужна, живёт на устройстве, пока
	// в неё не положили круг.
	async function createGroup() {
		const name = newGroupName.trim();
		creatingGroup = false;
		newGroupName = '';
		fabMenuOpen = false;
		if (!name || groups.some((g) => g.name === name)) return;
		await putGroup({ id: uuid(), name, circleIds: [], collapsed: false });
		groups = [...groups, { name, keys: [], collapsed: false }].sort((a, b) =>
			a.name.localeCompare(b.name, 'ru')
		);
	}

	function startGroupLongPress(name: string, e?: PointerEvent) {
		const headEl = e?.currentTarget instanceof HTMLElement ? e.currentTarget : null;
		clearTimeout(groupLongPressTimer);
		groupLongPressTimer = setTimeout(() => {
			pressMark = markLongPress();
			groupMenuName = name;
			groupMenuOpenedAt = Date.now();
			editingGroupName = null;
			if (ladderMenuMatches()) openRailMenuForRow(headEl);
		}, LONG_PRESS_MS);
	}

	function cancelGroupLongPress() {
		clearTimeout(groupLongPressTimer);
	}

	// Правый щелчок в окне (план 80, шаг 1б): открывает то же меню,
	// что и длинное нажатие. Вне окна — обычный обработчик (long-press).
	function onCircleContextMenu(circle: StreetCircle, section: string, e: MouseEvent) {
		if (!rightClickMenusEnabled()) return;
		e.preventDefault();
		if (circle.pendingJoin) return;
		pressMark = markLongPress();
		pinMenuKey = menuKey(section, circle);
		groupMenuName = null;
		fabMenuOpen = false;
		if (ladderMenuMatches()) openRailMenuForRow(e.currentTarget as HTMLElement, circle);
	}

	function onGroupContextMenu(group: StreetGroupView, e: MouseEvent) {
		if (!rightClickMenusEnabled()) return;
		e.preventDefault();
		pressMark = markLongPress();
		groupMenuName = group.name;
		groupMenuOpenedAt = Date.now();
		editingGroupName = null;
		if (ladderMenuMatches()) openRailMenuForRow(e.currentTarget as HTMLElement);
	}

	function onFabContextMenu(e: MouseEvent) {
		if (!rightClickMenusEnabled()) return;
		e.preventDefault();
		pressMark = markLongPress();
		fabMenuOpen = true;
		pinMenuKey = null;
		groupMenuName = null;
	}

	function startRenameGroup(group: StreetGroupView) {
		editingGroupName = group.name;
		editGroupName = group.name;
		groupMenuName = null;
	}

	// Переименование — одна запись на каждом сервере, где есть круги группы.
	async function saveRenameGroup() {
		const from = editingGroupName;
		const name = editGroupName.trim();
		editingGroupName = null;
		editGroupName = '';
		if (from === null || !name || name === from) return;
		const group = groups.find((g) => g.name === from);
		if (!group) return;
		const records = await listGroups();
		const record = records.find((g) => g.name === from);
		if (record) {
			if (records.some((g) => g.name === name)) await deleteGroup(record.id);
			else await putGroup({ ...record, circleIds: [...record.circleIds], name });
		}
		// Пустая новая группа серверам неизвестна — переименовать её на экране.
		const rename = { origin: '', op: 'rename', name: from, new_name: name } as const;
		groups = applyStreetOpToView(groups, rename);
		await changeStreet(groupOrigins(group).map((origin) => ({ ...rename, origin })));
	}

	async function deleteGroupByName(name: string) {
		groupMenuName = null;
		editingGroupName = null;
		const group = groups.find((g) => g.name === name);
		for (const record of await listGroups()) {
			if (record.name === name) await deleteGroup(record.id);
		}
		groups = groups.filter((g) => g.name !== name);
		await changeStreet(
			(group ? groupOrigins(group) : []).map((origin) => ({ origin, op: 'drop', name }) as const)
		);
	}

	function startCreateGroup() {
		fabMenuOpen = false;
		creatingGroup = true;
		newGroupName = '';
	}

	function startFabLongPress() {
		clearTimeout(fabLongPressTimer);
		fabLongPressTimer = setTimeout(() => {
			pressMark = markLongPress();
			fabMenuOpen = true;
			pinMenuKey = null;
			groupMenuName = null;
		}, LONG_PRESS_MS);
	}

	function endFabLongPress() {
		clearTimeout(fabLongPressTimer);
	}

	function openNew() {
		const menuOpen = fabMenuOpen;
		fabMenuOpen = false;
		if (menuOpen || swallowsClick(pressMark)) return;
		goto('/circles/new');
	}

	// Пункт меню плюса. Он нажимается как раз при открытом меню, а openNew
	// при открытом меню только закрывает его (тап по плюсу поверх меню) —
	// поэтому «Новый круг» из меню никуда не вёл.
	function openNewFromMenu() {
		fabMenuOpen = false;
		goto('/circles/new');
	}

	function doorRowActions(circle: StreetCircle) {
		const inGroup = Boolean(circleGroupName(circle));
		return {
			actionLabel: circle.pinned ? 'Открепить' : 'Закрепить',
			actionLabel2: inGroup ? 'Убрать из группы' : undefined,
			onaction2: inGroup ? () => void removeFromGroup(circle) : undefined
		};
	}

	// «У меня есть приглашение» — экран, куда вставить присланную ссылку (2.7).
	// Раньше вёл на «Без приглашения» (/join) — подпись и экран спорили.
	function openInvite() {
		goto('/invite');
	}

	function openSearch() {
		goto('/search');
	}

	function openSettings() {
		goto('/settings');
	}

	function hideNews() {
		markNewsSeen();
		newsUnseen = false;
	}

	function hideBrowserHint() {
		closeBrowserHint();
		browserHint = false;
	}

	function hideAppHint() {
		closeAndroidAppHint();
		appHint = false;
	}

	function hidePwaHint() {
		closePwaHint();
		pwaHint = false;
	}

	async function installPwa() {
		const outcome = await promptPwaInstall();
		// Поставили — баннер больше не нужен; нет окна — показываем шаги меню.
		if (outcome === 'accepted') hidePwaHint();
		if (outcome === 'unavailable') installHelp = true;
	}

	async function hideDonateBanner() {
		if (!streetSession) return;
		await dismissPayBanner(streetSession.origin);
		payStatus = await fetchPayStatus(streetSession.origin);
	}
</script>

{#snippet streetBanners(scope: 'all' | 'money' | 'light')}
	{#if scope !== 'light'}
		{#if showDonateBanner && payStatus?.banner}
			<PayStreetBanner
				variant="donate"
				text={payStatus.banner.text}
				dismissible={payStatus.banner.dismissible}
				onclick={() => {
					closeRailBannersNow();
					void goto('/pay/help');
				}}
				ondismiss={() => void hideDonateBanner()}
			/>
		{/if}
		{#if showReminder && payStatus?.expires_at}
			<PayStreetBanner
				variant="reminder"
				expiresAtLabel={formatPayDate(payStatus.expires_at)}
				reminderDaysLeft={payStatus.reminder_days_left}
				onclick={() => {
					closeRailBannersNow();
					void goto('/pay/extend');
				}}
			/>
		{/if}
		{#if showPendingNotice && payStatus?.pending_at}
			<PayStreetBanner
				variant="pending"
				pendingAtLabel={formatPayDate(payStatus.pending_at)}
				expiresAtLabel={payStatus.expires_at ? formatPayDate(payStatus.expires_at) : null}
			/>
		{/if}
	{/if}
	{#if scope !== 'money'}
		{#if androidUpdate.available && !androidUpdate.hidden}
			<NewsBanner
				version={androidUpdate.nextVersion}
				title={`Вышла версия ${androidUpdate.nextVersion}`}
				text="Обновить приложение"
				onclick={() => {
					closeRailBannersNow();
					void goto('/settings');
				}}
				ondismiss={() => (androidUpdate.hidden = true)}
			/>
		{/if}
		{#if browserHint && !empty}
			<HintBanner
				title="Рекомендуем Chrome или Vivaldi"
				text="В них Wynd на Android работает стабильнее."
				ondismiss={hideBrowserHint}
			/>
		{/if}
		{#if pwaHint && !empty}
			<NewsBanner
				title="Wynd на главный экран"
				text="Уведомления и запуск без адресной строки."
				onclick={() => {
					closeRailBannersNow();
					void installPwa();
				}}
				ondismiss={hidePwaHint}
			/>
		{/if}
		{#if appHint && !empty}
			<NewsBanner
				title="Приложение Wynd для Android"
				text="Умеет больше и работает стабильнее."
				onclick={() => {
					closeRailBannersNow();
					void goto('/app');
				}}
				ondismiss={hideAppHint}
			/>
		{/if}
		{#if pushAttention}
			<PushBanner
				reason={pushAttention}
				busy={pushBusy}
				hint={pushHint}
				onAction={() => void handlePushAction()}
				onLater={() => {
					dismissAndroidPushBanner();
					pushAttention = null;
					pushHint = '';
				}}
			/>
		{/if}
		{#if newsUnseen && !empty}
			<NewsBanner
				version={latestNewsVersion()}
				onclick={() => {
					closeRailBannersNow();
					void goto('/settings/news?from=circles');
				}}
				ondismiss={hideNews}
			/>
		{/if}
	{/if}
{/snippet}

{#snippet plusFab()}
	<IconButton
		class="wh-full"
		name="plus"
		label="Новый круг"
		onclick={openNew}
		onpointerdown={startFabLongPress}
		onpointerup={endFabLongPress}
		onpointerleave={endFabLongPress}
		onpointercancel={endFabLongPress}
		oncontextmenu={onFabContextMenu}
	/>
{/snippet}

<svelte:window onpointerdown={onWindowPointerDown} onkeydown={onWindowKeyDown} />

<ShellLayout
	app
	searchDisabled={hideSearch ? false : empty}
	onsearch={hideSearch || empty ? undefined : openSearch}
	onsettings={openSettings}
	fab={empty && !compactEmpty ? undefined : plusFab}
	{fabMenuOpen}
	onfabmenuclose={() => (fabMenuOpen = false)}
	fabMenuItems={[
		{ label: 'Новый круг', onclick: openNewFromMenu },
		{ label: 'Новая группа', onclick: startCreateGroup },
		// Круги уже есть, а ссылка пришла в мессенджер и открылась в браузере —
		// вставить её можно здесь, как с пустой улочки (2.7).
		{ label: 'Присоединиться', onclick: () => ((fabMenuOpen = false), goto('/invite')) }
	]}
>
	<div
		class="minh-full"
		role="presentation"
		bind:this={listEl}
		ontouchstart={ptr.start}
		ontouchmove={ptr.move}
		ontouchend={ptr.end}
	>
		<PullRefreshBand pull={ptr.state} />

		{#if loading}
			<Loading />
		{:else}
			<div class="rail-banner-dock">
				{#if hasMoneyBanners}
					<button
						type="button"
						class="rail-banner-flag money"
						aria-expanded={railBannersOpen === 'money'}
						onclick={(e) => toggleRailBannersPin('money', e)}
						onmouseenter={(e) => onBannerFlagEnter('money', e)}
						onmouseleave={scheduleCloseRailBanners}
					>
						<Icon name="bell" size="sm" />
						<span>Оплата</span>
					</button>
				{/if}
				{#if lightBannerCount > 0}
					<button
						type="button"
						class="rail-banner-flag light"
						aria-expanded={railBannersOpen === 'light'}
						onclick={(e) => toggleRailBannersPin('light', e)}
						onmouseenter={(e) => onBannerFlagEnter('light', e)}
						onmouseleave={scheduleCloseRailBanners}
					>
						<Icon name="dots" size="sm" />
						<span>Ещё {lightBannerCount}</span>
					</button>
				{/if}
			</div>
			<div class="street-banners-flow">
				{@render streetBanners('all')}
			</div>
			{#if empty && compactEmpty}
				<div class="rail-empty-actions">
					<IconButton name="gear" label="Настройки" onclick={openSettings} />
					<IconButton name="mail" label="У меня есть приглашение" onclick={openInvite} />
				</div>
			{:else if empty}
				<EmptyState title="Ни одного круга" place="list">
					Круг — это место, куда сворачивают. Заведите свой или откройте присланную ссылку.
					{#snippet actions()}
						<Button onclick={openNew}>Новый круг</Button>
						<Button variant="ghost" onclick={openInvite}>У меня есть приглашение</Button>
					{/snippet}
				</EmptyState>
				<!-- Пока кругов нет, объяснить некому: людей, чьим примером всё понятно,
		     ещё нет. Тогда оболочка коротко рассказывает обстановку. С первым
		     кругом этот рассказ уходит — дальше объясняют люди. -->
				<SectionLabel class="mt-16">Как устроен Wynd</SectionLabel>
				{#each streetFacts as fact (fact.title)}
					<SettingsRow title={fact.title} subtitle={fact.text} chevron={false} />
				{/each}
				{#if streetSession}
					<Hint class="mt-16" centered>
						Вы вошли как {streetSession.email}<br />в «{streetSession.name}» · {displayHost(
							streetSession.origin
						)}
					</Hint>
				{/if}
			{:else}
				{#if pinned.length}
					<SectionLabel>Закреплённые</SectionLabel>
					{#each pinned as circle (circleKey(circle))}
						{@const door = doorRowActions(circle)}
						<CircleRow
							initial={circle.initial}
							avatarSrc={circle.avatarUrl}
							name={circle.name}
							preview={circle.preview}
							silent={silentHost(circle)}
							closed={closedHost(circle)}
							time={circle.time}
							badge={circle.unread || undefined}
							dot={circle.responses}
							color={circle.color}
							card={pinMenuKey === menuKey('pin', circle) && !menuPopStep}
							selected={isSelected(circle)}
							actionLabel={door.actionLabel}
							actionLabel2={door.actionLabel2}
							onaction={() => void confirmPin(circle)}
							onaction2={door.onaction2}
							onclick={() => openCircle(circle)}
							onmouseenter={(e) => onCircleHoverEnter(circle, e)}
							onfocus={(e) => onCircleFocus(circle, e)}
							onblur={() => (railHover = null)}
							onmousedown={(e) => startLongPress(circle, 'pin', e)}
							onmouseup={cancelLongPress}
							onmouseleave={onCircleRowLeave}
							ontouchstart={() => startLongPress(circle, 'pin')}
							ontouchend={cancelLongPress}
							ontouchcancel={cancelLongPress}
							oncontextmenu={(e) => onCircleContextMenu(circle, 'pin', e)}
						/>
					{/each}
					{#if groups.length || rest.length}
						<div class="sep"></div>
					{/if}
				{/if}
				{#each groups as group (group.name)}
					{#if editingGroupName === group.name}
						<Input
							class="m-8-16-0"
							bind:value={editGroupName}
							active
							placeholder="Название"
							onkeydown={(e) => {
								if (e.key === 'Enter') void saveRenameGroup();
								if (e.key === 'Escape') {
									editingGroupName = null;
									editGroupName = '';
								}
							}}
							onblur={() => void saveRenameGroup()}
						/>
					{:else if groupMenuName === group.name && !menuPopStep}
						<GroupFoldCard
							label={group.name}
							count={groupMemberCount(group)}
							expanded={!group.collapsed}
							foldStyle="padding-top:12px"
							onpointerdown={(e) => onGroupPointerDown(group.name, e)}
							onpointerup={() => onGroupPointerUp(group)}
							onpointercancel={cancelGroupLongPress}
							oncontextmenu={(e) => onGroupContextMenu(group, e)}
							actionLabel="Переименовать"
							onaction={() => startRenameGroup(group)}
							actionLabel2="Удалить группу"
							onaction2={() => void deleteGroupByName(group.name)}
						/>
					{:else}
						<FoldHeader
							label={group.name}
							count={groupMemberCount(group)}
							expanded={!group.collapsed}
							onpointerdown={(e) => onGroupPointerDown(group.name, e)}
							onpointerup={() => onGroupPointerUp(group)}
							onpointercancel={cancelGroupLongPress}
							oncontextmenu={(e) => onGroupContextMenu(group, e)}
						/>
					{/if}
					{#if !group.collapsed && (groupMenuName !== group.name || menuPopStep)}
						{#each circlesInGroup(group) as circle (circleKey(circle))}
							{@const door = doorRowActions(circle)}
							<CircleRow
								initial={circle.initial}
								avatarSrc={circle.avatarUrl}
								name={circle.name}
								preview={circle.preview}
								silent={silentHost(circle)}
								closed={closedHost(circle)}
								time={circle.time}
								badge={circle.unread || undefined}
								dot={circle.responses}
								color={circle.color}
								card={pinMenuKey === menuKey(`g:${group.name}`, circle) && !menuPopStep}
								selected={isSelected(circle)}
								actionLabel={door.actionLabel}
								actionLabel2={door.actionLabel2}
								onaction={() => void confirmPin(circle)}
								onaction2={door.onaction2}
								onclick={() => openCircle(circle)}
								onmouseenter={(e) => onCircleHoverEnter(circle, e)}
								onfocus={(e) => onCircleFocus(circle, e)}
								onblur={() => (railHover = null)}
								onmousedown={(e) => startLongPress(circle, `g:${group.name}`, e)}
								onmouseup={cancelLongPress}
								onmouseleave={onCircleRowLeave}
								ontouchstart={() => startLongPress(circle, `g:${group.name}`)}
								ontouchend={cancelLongPress}
								ontouchcancel={cancelLongPress}
								oncontextmenu={(e) => onCircleContextMenu(circle, `g:${group.name}`, e)}
							/>
						{/each}
						{#if showGroupChips(group)}
							<ChipGroup class="m-8-16-0 p-0">
								{#each addableCirclesForGroup(group) as circle (circleKey(circle))}
									<Chip
										color={circle.color}
										onclick={() => void addCircleToGroup(circle, group.name)}>{circle.name}</Chip
									>
								{/each}
							</ChipGroup>
						{:else if groupMemberCount(group) > 0 && addableCirclesForGroup(group).length}
							<TextButton
								class="m-8-16-0"
								variant="link"
								onclick={() => {
									groupAddOpenName = group.name;
								}}
							>
								положить ещё
							</TextButton>
						{/if}
					{/if}
				{/each}
				{#if creatingGroup}
					<Input
						class="m-8-16-0"
						bind:value={newGroupName}
						active
						placeholder="Название"
						onkeydown={(e) => {
							if (e.key === 'Enter') void createGroup();
							if (e.key === 'Escape') {
								creatingGroup = false;
								newGroupName = '';
							}
						}}
						onblur={() => void createGroup()}
					/>
				{/if}
				{#if rest.length}
					{#if pinned.length || groups.length}
						<SectionLabel>Остальные</SectionLabel>
					{/if}
					{#each rest as circle (circleKey(circle))}
						{@const door = doorRowActions(circle)}
						<CircleRow
							initial={circle.initial}
							avatarSrc={circle.avatarUrl}
							name={circle.name}
							preview={circle.preview}
							silent={silentHost(circle)}
							closed={closedHost(circle)}
							time={circle.time}
							badge={circle.unread || undefined}
							dot={circle.responses}
							color={circle.color}
							card={pinMenuKey === menuKey('rest', circle) && !menuPopStep}
							selected={isSelected(circle)}
							actionLabel={door.actionLabel}
							actionLabel2={door.actionLabel2}
							onaction={() => void confirmPin(circle)}
							onaction2={door.onaction2}
							onclick={() => openCircle(circle)}
							onmouseenter={(e) => onCircleHoverEnter(circle, e)}
							onfocus={(e) => onCircleFocus(circle, e)}
							onblur={() => (railHover = null)}
							onmousedown={(e) => startLongPress(circle, 'rest', e)}
							onmouseup={cancelLongPress}
							onmouseleave={onCircleRowLeave}
							ontouchstart={() => startLongPress(circle, 'rest')}
							ontouchend={cancelLongPress}
							ontouchcancel={cancelLongPress}
							oncontextmenu={(e) => onCircleContextMenu(circle, 'rest', e)}
						/>
					{/each}
				{/if}
			{/if}
		{/if}
	</div>
</ShellLayout>

{#if railStep && railHover}
	{@const hover = railHover}
	<div
		class="rail-circle-pop"
		class:dark={isDark()}
		style:left="{hover.left}px"
		style:top="{hover.top}px"
		use:portal
	>
		{#if hover.circle.pinned || hover.group}
			<div class="rail-circle-pop-g">
				{hover.circle.pinned
					? hover.group
						? `Закреплён · ${hover.group}`
						: 'Закреплён'
					: hover.group}
			</div>
		{/if}
		<CircleRow
			initial={hover.circle.initial}
			avatarSrc={hover.circle.avatarUrl}
			name={hover.circle.name}
			preview={hover.circle.preview}
			silent={silentHost(hover.circle)}
			closed={closedHost(hover.circle)}
			time={hover.circle.time}
			badge={hover.circle.unread || undefined}
			dot={hover.circle.responses}
			color={hover.circle.color}
			card={true}
			selected={isSelected(hover.circle)}
		/>
	</div>
{/if}

{#if menuPopStep && railMenu && (pinMenuKey !== null || groupMenuName !== null)}
	{@const menu = railMenu}
	<div
		class="rail-menu-pop"
		class:dark={isDark()}
		style:left="{menu.left}px"
		style:top="{menu.top}px"
		use:portal
	>
		{#if pinMenuKey !== null && menu.circle}
			{@const mCircle = menu.circle}
			{@const door = doorRowActions(mCircle)}
			{#if railMenuView === 'main'}
				<div class="rail-menu-title">{mCircle.name}</div>
				<button type="button" class="fab-menu-item" onclick={() => void confirmPin(mCircle)}>
					{door.actionLabel}
				</button>
				<button type="button" class="fab-menu-item" onclick={() => (railMenuView = 'groups')}>
					В группу…
				</button>
				{#if door.actionLabel2 && door.onaction2}
					<button type="button" class="fab-menu-item" onclick={() => door.onaction2?.()}>
						{door.actionLabel2}
					</button>
				{/if}
			{:else}
				<div class="rail-menu-title">{mCircle.name} — в группу</div>
				{#if groups.length}
					<div class="rail-menu-groups">
						{#each groups as g (g.name)}
							<button
								type="button"
								class="fab-menu-item"
								onclick={() => void pickMenuGroup(mCircle, g.name)}
							>
								{g.name}
							</button>
						{/each}
					</div>
				{:else}
					<div class="rail-menu-empty">Нет групп — создайте через «+»</div>
				{/if}
			{/if}
		{:else if groupMenuName !== null}
			{@const mGroup = groups.find((g) => g.name === groupMenuName)}
			{#if mGroup}
				<div class="rail-menu-title">{mGroup.name}</div>
				<button type="button" class="fab-menu-item" onclick={() => startRenameGroup(mGroup)}>
					Переименовать
				</button>
				<button
					type="button"
					class="fab-menu-item"
					onclick={() => void deleteGroupByName(mGroup.name)}
				>
					Удалить группу
				</button>
			{/if}
		{/if}
	</div>
{/if}

{#if railStep && railBannersOpen}
	{@const bScope = railBannersOpen}
	<div
		class="rail-banners-pop"
		class:dark={isDark()}
		style:left="{railBannersPos.left}px"
		style:top="{railBannersPos.top}px"
		role="region"
		aria-label="Баннеры улочки"
		onmouseenter={keepRailBanners}
		onmouseleave={scheduleCloseRailBanners}
		use:portal
	>
		{@render streetBanners(bScope)}
	</div>
{/if}

{#if installHelp}
	<Scrim onclick={() => (installHelp = false)} />
	<Dialog label="Добавить на главный экран" ondismiss={() => (installHelp = false)}>
		<div class="dlgq">Добавить на главный экран</div>
		<Hint>{pwaInstallSteps()}</Hint>
		<div class="rowin ask">
			<Button onclick={() => (installHelp = false)}>Понятно</Button>
		</div>
	</Dialog>
{/if}
