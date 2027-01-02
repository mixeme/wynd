<script lang="ts">
	import '$lib/styles/tokens.css';
	import '$lib/styles/ui.css';
	import { initQueueDrain } from '$lib/queue/queue';
	import { initConnection } from '$lib/session/connection.svelte';
	import { initPush } from '$lib/push/push';
	import {
		hasUaVisualTransition,
		isCirclePanelTransition,
		shouldAnimateScreenTransition,
		skipAuthorScreenTransition
	} from '$lib/navigation/transitions';
	import {
		beginCircleFirstPaint,
		noteCircleFirstPaint,
		waitCircleFirstPaint
	} from '$lib/navigation/circleSwitchPaint';
	import { navigateBack } from '$lib/navigation/up';
	import { searchScopeChanges, noteArrival, trackSearchScope } from '$lib/journal/search-scope';
	import { getAvatarShape, initSession, initTheme, isDark } from '$lib/session/session.svelte';
	import { initSyncResume, startSyncForAllSessions } from '$lib/sync/sync';
	import { initViewportHeight } from '$lib/session/viewport';
	import { initLayoutMode } from '$lib/session/layout.svelte';
	import { interfaceWidth, initInterfaceWidth } from '$lib/session/interfaceWidth.svelte';
	import { clearWideSource } from '$lib/navigation/wideSource.svelte';
	import { page } from '$app/state';
	import { onMount, tick } from 'svelte';
	import { initAppUpdate } from '$lib/session/appUpdate.svelte';
	import { statusColorOverride } from '$lib/session/statusColor.svelte';
	import { afterNavigate, beforeNavigate, goto, onNavigate } from '$app/navigation';
	import {
		armBackGuard,
		consumeBackMark,
		handleAndroidBack,
		interceptHistoryBack,
		recordArrival
	} from '$lib/navigation/up';
	import AudioBar from '$ui/chrome/AudioBar.svelte';
	import Icon from '$ui/Icon.svelte';
	import StatusCard from '$ui/data/StatusCard.svelte';
	import { useAudioBar } from '$lib/media/audioBar.svelte';
	import { desktopBridge } from '$lib/desktop/bridge';
	import { installDesktopContextMenu } from '$lib/desktop/contextmenu';
	import {
		acceptDesktopDrop,
		beginDesktopDrop,
		desktopDropActive,
		desktopDropEnabled,
		endDesktopDrop
	} from '$lib/desktop/drop.svelte';
	import { pwaInfo } from 'virtual:pwa-info';
	import { initAndroidUpdates } from '$lib/android/update.svelte';
	import { applyAppearance } from '$lib/android/appearance';
	import { incomingShareAvailable, peekIncomingShare } from '$lib/android/shares';
	import { androidPort } from '$lib/android/bridge';
	import { captureInstallPrompt } from '$lib/pwa/install';
	import { loadSessions } from '$lib/session/session.svelte';

	// Полоса плеера (4.9): звук играет и вне своего экрана (план 47, 5.4).
	const audioBar = useAudioBar();

	onMount(() => {
		if (!androidPort()) return;
		// Системная «Назад»: шаг делает страница (navigateBack), улица закрывает
		// приложение (C158), экран входа разбирает событие сам (план 50). Оболочка
		// не шагает по своей истории — так «Назад» не закрывает приложение, когда
		// нативная история пуста (C223).
		const back = (event: Event) => {
			handleAndroidBack(event);
		};
		window.addEventListener('wynd:android-back', back);
		return () => window.removeEventListener('wynd:android-back', back);
	});

	let { children } = $props();

	// Правый щелчок в окне Настольного — меню браузера только в полях ввода
	// (план 80, шаг 1а): строки, кнопки и пустое место меню не показывают.
	// В браузере, PWA и Android обработчик ничего не подавляет.
	onMount(() => installDesktopContextMenu());

	// Alt+Left → «Назад» (план 80, решение 6): в окне Настольного
	// browser accelerator keys отключены Wails, поэтому шагаем сами через
	// модель «Назад». В браузере/PWA не перехватываем — там Alt+Left
	// делает сам браузер.
	onMount(() => {
		if (!desktopBridge()) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.altKey && e.key === 'ArrowLeft') {
				e.preventDefault();
				void navigateBack();
			}
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	});

	// Адрес, на который SvelteKit откатит историю (`history.go(-delta)`) после
	// нашего `nav.cancel()` отменённого шага назад. Откат — служебный возврат на
	// место, а не переход человека: его переход мы не анимируем (C263).
	let cancelledBackTarget: string | null = null;

	// «Назад» на уровень вверх и системной кнопкой (план 46, C13).
	beforeNavigate((nav) => {
		// Как мы попали на следующий экран: обычным переходом или шагом по
		// истории. Поиск по возврату не поднимает клавиатуру заново (C160).
		noteArrival(nav.type);
		if (nav.type !== 'popstate') cancelledBackTarget = null;
		if (
			nav.type === 'popstate' &&
			interceptHistoryBack(nav.delta, nav.from?.url, nav.to?.url, {
				hasUAVisualTransition: hasUaVisualTransition(nav.type, (nav as { event?: unknown }).event)
			})
		) {
			cancelledBackTarget = nav.from ? nav.from.url.pathname + nav.from.url.search : null;
			nav.cancel();
			return;
		}
		trackSearchScope(nav.from?.url, nav.to?.url);
	});
	let searchTransition: ViewTransition | undefined;
	let screenTransition: ViewTransition | undefined;
	let panelTransition: ViewTransition | undefined;
	/** Цвет строки состояния и панели навигации текущего экрана. */
	function statusAppearance(): { status: string; navigation: string } {
		const navigation = isDark() ? '#211E1C' : '#F4F0E9';
		return { status: statusColorOverride() ?? navigation, navigation };
	}
	onNavigate((nav) => {
		// Отметка «назад» живёт до следующего перехода: снимаем её здесь,
		// даже если переход окажется мгновенным, — иначе она пережила бы
		// до следующего экрана и перевернула бы его сдвиг.
		const backMark = consumeBackMark();
		// Системная настройка «уменьшить движение»: переход мгновенный.
		const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		const from = nav.from?.url;
		const to = nav.to?.url;
		const toKey = to ? to.pathname + to.search : '';
		const rollback =
			nav.type === 'popstate' && cancelledBackTarget !== null && toKey === cancelledBackTarget;
		if (nav.type === 'popstate') cancelledBackTarget = null;
		// C263: у жеста «назад» iOS своя системная анимация — поверх неё свой
		// слайд не запускаем; служебный откат отменённого шага тоже без анимации.
		if (
			skipAuthorScreenTransition({
				type: nav.type,
				event: (nav as { event?: unknown }).event,
				rollback
			})
		) {
			return;
		}
		const search = searchScopeChanges(from, to);

		// Не анимируем «виды одного экрана»: вкладки круга и поиск по кругу
		// handled отдельным классом; изменения только в запросе (фильтры,
		// ?post=) остаются мгновенными, чтобы не дёргать открытый экран.
		const panelSwitch = !search && isCirclePanelTransition(from, to);
		if (!panelSwitch && !search && !shouldAnimateScreenTransition(from, to)) return;

		const isSearch = search;
		const className = panelSwitch
			? 'circle-panel-transition'
			: isSearch
				? 'search-scope-transition'
				: 'screen-transition';
		// План 82 (16.12): на узкой раскладке экраны сдвигаются по горизонтали.
		// Вперёд — новый экран въезжает справа, «Назад» — слева. «Назад» — это
		// и шаг по истории (popstate), и подъём с заменой записи (gotoUp):
		// первый виден в nav.type, второй — в отметке navigateBack.
		const slideBack = !isSearch && (nav.type === 'popstate' || backMark);
		const slideClass = slideBack ? 'screen-back' : 'screen-forward';
		const narrowSlide =
			!isSearch &&
			!panelSwitch &&
			!reducedMotion &&
			typeof window.matchMedia === 'function' &&
			window.matchMedia('(max-width: 1059.98px)').matches;
		if (panelSwitch && (!document.startViewTransition || reducedMotion)) return;
		if (!document.startViewTransition) {
			// Без View Transitions API (Android 14 и ниже): смена экрана
			// мгновенная, нет vt-finished, в cleanup не попасть. Переливаем
			// цвет строки состояния сразу, в такт приезду экрана, иначе будет
			// резкий скачок цвета (дефект мигания 17.12).
			const appearance = statusAppearance();
			applyAppearance(appearance.status, appearance.navigation, narrowSlide ? 240 : 0);
			return;
		}
		if (reducedMotion) return;
		return new Promise<void>((commit) => {
			const root = document.documentElement;
			root.classList.add(className);
			// Сторону ставим всегда (кроме поиска): без класса сдвига узкая
			// раскладка осталась бы на кросс-фейде из базового правила.
			if (!isSearch && !panelSwitch) root.classList.add(slideClass);
			try {
				// Узкая раскладка: новый экран въезжает сдвигом за
				// --anim-slide-dur (240 мс). Цвет строки состояния
				// переливаем в такт этому слайду — стартует, когда новый
				// кадр уже встал, и длительностью в слайд. Иначе цвет
				// скачит отдельным щелчком после приезда экрана — дефект
				// мигания (видео 17.12). На широкой кросс-фейд без сдвига:
				// цвет ставит cleanup, как раньше (13.12).
				if (panelSwitch && to) beginCircleFirstPaint(to.pathname);
				const transition = document.startViewTransition(async () => {
					commit();
					await nav.complete;
					await tick();
					// Ждём снимок нового круга из кэша (не дольше 200 мс): новый кадр
					// cross-fade'ится сразу готовым, а не пустым листом со знаком.
					if (panelSwitch && to) await waitCircleFirstPaint(to.pathname, 200);
					if (narrowSlide) {
						const appearance = statusAppearance();
						applyAppearance(appearance.status, appearance.navigation, 240);
					}
				});
				if (isSearch) searchTransition = transition;
				else if (panelSwitch) panelTransition = transition;
				else screenTransition = transition;
				void transition.updateCallbackDone.catch(() => {
					if (panelSwitch && to) noteCircleFirstPaint(to.pathname);
					commit();
				});
				const cleanup = () => {
					if (panelSwitch) {
						if (panelTransition === transition) {
							panelTransition = undefined;
							root.classList.remove(className, slideClass);
						}
						return;
					}
					const current = isSearch ? searchTransition : screenTransition;
					if (current === transition) {
						root.classList.remove(className, slideClass);
						// Новый кадр уже на экране: отдаём его цвет
						// строке состояния. Иначе цвет уходил в момент
						// подмены DOM, когда виден был старый кадр
						// (12.12).
						if (isSearch) searchTransition = undefined;
						else screenTransition = undefined;
						if (!screenTransition && !searchTransition) {
							const appearance = statusAppearance();
							// У узкой раскладки цвет уже перелит в колбэке
							// перехода в такт слайду — повторно не шлём,
							// иначе duration=0 отменит анимацию. Для широких
							// (кросс-фейд) и без перехода — мгновенно (dur=0),
							// как в 13.12.
							if (!narrowSlide) {
								applyAppearance(appearance.status, appearance.navigation, 0);
							}
						}
					}
				};
				void transition.finished.then(cleanup, cleanup);
			} catch {
				root.classList.remove(className, slideClass);
				if (panelSwitch) {
					panelTransition = undefined;
					if (to) noteCircleFirstPaint(to.pathname);
				}
				commit();
			}
		});
	});
	afterNavigate((nav) => {
		if (!nav.to) return;
		// Прибытие с памятью источника: новая запись помнит, с какого экрана
		// открыта, — «Назад» ведёт туда, а не на любую запись истории (05.12).
		recordArrival(nav.to.url, nav.type, {
			openingInvite: nav.type === 'enter' && nav.to.route.id === '/invite/[token]',
			previousPath: nav.from?.url.pathname
		});
		const url = nav.to.url;
		setTimeout(() => armBackGuard(url));
	});

	// План 76: поиск остаётся слева, только пока открыт круг из поиска.
	// Ушли на улицу, в настройки или другой раздел — источник поиска больше
	// не нужен. На /search его забирает сама левая колонка.
	$effect(() => {
		const pathname = page.url.pathname.replace(/\/+$/, '') || '/';
		const circleDetail =
			pathname.startsWith('/circles/') &&
			!pathname.startsWith('/circles/new') &&
			!pathname.endsWith('/join');
		if (pathname !== '/search' && !circleDetail) clearWideSource();
	});

	$effect(() => {
		if (typeof document === 'undefined') return;
		document.body.classList.toggle('dark', isDark());
		// Холст (html) красится вместе с body: место, которое оболочка видит
		// вне холста страницы, не должно быть светлым (C144).
		document.documentElement.classList.toggle('dark', isDark());
		// Форма аватаров (A16): стили в ui.css по body[data-avatars].
		document.body.dataset.avatars = getAvatarShape();
		// Строка состояния установленного приложения — в цвет текущего экрана
		// (SW-4). Метка стоит в app.html: так её видит и Vivaldi при запуске.
		const appearance = statusAppearance();
		// Пока идёт вью-переход, на экране ещё старый кадр: применять цвет
		// сейчас — значит перекрасить строку состояния раньше страницы
		// (12.12, видео владельца). Цвет применит cleanup перехода, когда
		// новый кадр уже на месте; здесь только подписка на стек экранов.
		if (screenTransition || searchTransition) return;
		applyAppearance(appearance.status, appearance.navigation);
	});

	// Ширина интерфейса на широком экране (C213, план 82): по умолчанию
	// каркас и правая панель тянутся на всё окно, в настройках — принятый вид
	// плана 76 (каркас 1060 по центру, панель 720). Действует во всех
	// клиентах; на телефонной ширине правил нет. app.html ставит класс сразу
	// по зеркалу localStorage, поэтому первый кадр не мигает.
	$effect(() => {
		if (typeof document === 'undefined') return;
		const readable = interfaceWidth() === 'readable';
		const root = document.documentElement;
		root.classList.toggle('wide-readable', readable);
		root.classList.toggle('wide-stretch', !readable);
	});

	onMount(() => {
		window.__wyndBoot?.('mounted');
		const stopAndroidUpdates = initAndroidUpdates();
		const stopTheme = initTheme();
		// Настройка ширины читается параллельно теме; до ответа работает
		// умолчание `stretch`, уже стоящее в app.html.
		void initInterfaceWidth();
		const stopQueue = initQueueDrain();
		const stopLayout = initLayoutMode();
		const stopViewport = initViewportHeight();
		const stopSyncResume = initSyncResume();
		const stopConnection = initConnection();
		// Установка веб-приложения (план 74): событие Chromium приходит, когда
		// сайт можно поставить; баннер на улочке зовёт его из себя.
		const stopInstallPrompt = captureInstallPrompt();
		// В настольном окне служебный воркер не нужен: оболочка приносит
		// клиент вместе с сервером, а кэш PWA в окне отдавал старый интерфейс.
		const isLocal =
			location.hostname === '127.0.0.1' ||
			location.hostname === 'localhost' ||
			Boolean(desktopBridge());
		// Новая версия не перезагружает открытый экран: она встаёт при
		// следующем запуске или из «Настроек» (C19).
		if (pwaInfo && !isLocal) initAppUpdate();
		void initSession().then(() => {
			window.__wyndBoot?.('session');
			startSyncForAllSessions();
			void initPush();
		});
		return () => {
			stopAndroidUpdates();
			stopTheme();
			stopSyncResume();
			stopConnection();
			stopInstallPrompt();
			stopQueue();
			stopLayout();
			stopViewport();
		};
	});

	// SEND не уводит из открытого редактора и не публикует материал.
	onMount(() => {
		if (!incomingShareAvailable()) return;
		let stopped = false,
			checking = false;
		const check = async () => {
			if (
				stopped ||
				checking ||
				document.visibilityState !== 'visible' ||
				location.pathname === '/share' ||
				/\/compose\/?$/.test(location.pathname)
			)
				return;
			checking = true;
			try {
				await initSession();
				const share = await peekIncomingShare();
				if (
					!stopped &&
					share &&
					(await loadSessions()).length &&
					location.pathname !== '/share' &&
					!/\/compose\/?$/.test(location.pathname)
				)
					await gotoShare();
			} catch {
				/* Более ранний интерфейс/мост остаётся обычным приложением. */
			} finally {
				checking = false;
			}
		};
		const gotoShare = async () => {
			if (!stopped) await goto('/share');
		};
		const timer = setInterval(() => void check(), 1500);
		void check();
		return () => {
			stopped = true;
			clearInterval(timer);
		};
	});

	// Файлы из Проводника (ПК6/ПК6а): только в окне для компьютера.
	onMount(() => {
		if (!desktopDropEnabled()) return;
		let depth = 0;
		const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
		const enter = (e: DragEvent) => {
			if (!hasFiles(e)) return;
			e.preventDefault();
			depth += 1;
			beginDesktopDrop(location.pathname);
		};
		const over = (e: DragEvent) => {
			if (!hasFiles(e)) return;
			e.preventDefault();
			if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
		};
		const leave = (e: DragEvent) => {
			if (!hasFiles(e)) return;
			depth = Math.max(0, depth - 1);
			if (depth === 0) endDesktopDrop();
		};
		const drop = (e: DragEvent) => {
			if (!hasFiles(e)) return;
			e.preventDefault();
			depth = 0;
			void acceptDesktopDrop(location.pathname, Array.from(e.dataTransfer?.files ?? []));
		};
		const stop = () => {
			depth = 0;
			endDesktopDrop();
		};
		window.addEventListener('dragenter', enter);
		window.addEventListener('dragover', over);
		window.addEventListener('dragleave', leave);
		window.addEventListener('drop', drop);
		window.addEventListener('dragend', stop);
		return () => {
			window.removeEventListener('dragenter', enter);
			window.removeEventListener('dragover', over);
			window.removeEventListener('dragleave', leave);
			window.removeEventListener('drop', drop);
			window.removeEventListener('dragend', stop);
		};
	});
</script>

<svelte:head>
	<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />
	<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
	<link rel="apple-touch-icon" href="/icon-192.png" />
</svelte:head>

<div class="app" class:dev={page.url.pathname.startsWith('/dev')}>
	{@render children()}
	{#if audioBar.view}
		<AudioBar
			{...audioBar.view}
			onopen={audioBar.open}
			ontoggle={audioBar.toggle}
			onstop={audioBar.stop}
		/>
	{/if}
	{#if desktopDropActive()}
		<div class="drop-zone" aria-hidden="true">
			<div class="drop-zone-frame">
				<span class="drop-zone-icon"><Icon name="file" /></span>
				<StatusCard
					class="drop-card"
					title="Отпустите файлы"
					text="Они станут вложениями новой записи. Можно фото, видео, аудио и любые файлы."
				/>
			</div>
		</div>
	{/if}
</div>

<style>
	:global(*) {
		box-sizing: border-box;
	}

	:global(html) {
		overflow-x: clip;
		max-width: 100%;
		-webkit-text-size-adjust: 100%;
		text-size-adjust: 100%;
		/* Холст страницы — тоже бумага: место, которое оболочка закрашивает
		   вне холста (уезжающая клавиатура, перерисовка окна), не должно быть
		   белым (C144). */
		background: var(--paper);
	}

	/* Тёмный холст: --paper тёмной темы живёт на .ph.dark, а html — снаружи
	   (tokens.css). */
	:global(html.dark) {
		background: #211e1c;
	}

	:global(body) {
		margin: 0;
		overflow-x: clip;
		max-width: 100%;
		background: var(--paper);
		color: var(--ink);
		font-family: var(--ui);
	}

	/* Тёмная тема красит окно (.ph.dark), а страница под ним оставалась
	   светлой. Её видно, пока клавиатура уезжает, а окно ещё не выросло:
	   белая полоса над клавиатурой на пару кадров (Firefox). Цвет — --paper
	   тёмной темы из tokens.css. */
	:global(body.dark) {
		background: #211e1c;
	}

	/* C144, остаток в Firefox на планшете: пока клавиатура уезжает (~0,33 с),
	   визуальная область сдвинута относительно layout viewport, и полоса между
	   нижним краем окна (бумага) и верхом клавиатуры лежит вне слоя холста —
	   фон html/body туда не попадает, Firefox закрашивает её композиторным
	   белым #FFFFFF (прогоны 30.11, 2 из 2). Фиксированная подложка за пределами
	   layout viewport рисует в этой зоне настоящие пиксели бумаги (и тёмной
	   темы), а не прозрачность; за body и контентом она не видна и касаний
	   не принимает. Формула --app-h и геометрия диалогов не меняются. */
	:global(body::before) {
		content: '';
		position: fixed;
		top: -50vh;
		left: -10vw;
		right: -10vw;
		height: 200vh;
		z-index: -1;
		pointer-events: none;
		background: var(--paper);
	}

	:global(body.dark::before) {
		background: #211e1c;
	}

	/* Safari на iPhone увеличивает страницу, если в поле кегль меньше 16.
	   После этого экран шире окна: его листают вбок или щипают обратно. */
	@media (pointer: coarse) {
		:global(input:not([type='file']):not([type='checkbox']):not([type='radio'])),
		:global(textarea),
		:global(select) {
			font-size: 16px;
		}
	}

	@media (min-width: 481px) {
		:global(body) {
			background: var(--app-gutter);
		}

		:global(body.dark) {
			background: var(--app-gutter-dark);
			color: #efe9e0;
		}
	}

	/* Окно Настольного — один бумажный лист: своих полей по бокам колонки
	   там нет (C143). План 76 расширил iframe окна до 1060, и на экранах с
	   одной колонкой тело снова красило подложку внутри окна. Класс ставит
	   app.html по мосту окна; в браузере и PWA его нет — поля остаются. */
	:global(html.desktop-window body) {
		background: var(--paper);
	}
	:global(html.desktop-window body.dark) {
		background: #211e1c;
	}

	.app.dev {
		min-height: 100vh;
		display: flex;
		align-items: flex-start;
		justify-content: center;
		padding: 32px 16px 64px;
	}

	/* ПК6а: зона приёма, пока файлы несут над открытым кругом. */
	.drop-zone {
		position: fixed;
		inset: 0;
		z-index: 80;
		display: grid;
		place-items: center;
		background: rgba(244, 240, 233, 0.86);
	}
	.drop-zone-frame {
		width: 360px;
		max-width: calc(100% - 48px);
		padding: 26px 26px 24px;
		border: 2px dashed var(--terracotta);
		border-radius: 16px;
		text-align: center;
		background: var(--paper);
	}
	.drop-zone-icon {
		display: block;
		width: 32px;
		height: 32px;
		margin: 0 auto 10px;
		color: var(--terracotta);
	}
	.drop-zone-icon :global(.ic) {
		width: 32px;
		height: 32px;
	}
	:global(.drop-card) {
		margin: 0;
		border: 0;
		padding: 0;
		background: transparent;
	}
	:global(.drop-card .status-card-title) {
		font-size: 18px;
	}
	:global(body.dark) .drop-zone {
		background: rgba(33, 30, 28, 0.86);
	}
</style>
