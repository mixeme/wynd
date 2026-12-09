<script lang="ts">
	import { closePanel } from '$lib/navigation/up';
	import { goto } from '$app/navigation';
	import {
		androidInterfacesAvailable,
		loadInterfaces,
		type InterfaceSource
	} from '$lib/android/interfaces';
	import {
		activateAndroidPushServer,
		androidBuiltinStatus,
		androidPushAvailable,
		androidPushServers,
		androidPushStatus,
		androidPushInstallApply,
		androidPushInstallStart,
		androidPushInstallState,
		ensureAndroidPushServer,
		setAndroidBuiltinMode,
		type AndroidBuiltinStatus,
		type AndroidPushInstall,
		type AndroidPushServers
	} from '$lib/android/push';
	import { type InstanceInfo } from '$lib/auth/auth';
	import { androidSecretsAvailable } from '$lib/android/secrets';
	import { PUSH_RELEASES_PAGE, installView, type PushInstallView } from '$lib/push/install';
	import { isPushServerUnset, pushServerToActivate } from '$lib/push/select';
	import {
		androidPushCurrentServer,
		androidPushHasRegistration,
		setAndroidPushEnabled,
		waitForAndroidRegistration,
		type AndroidSyncFailure
	} from '$lib/push/push';
	import NumberField from '$ui/forms/NumberField.svelte';
	import OverlayLayout from '$lib/layouts/OverlayLayout.svelte';
	import { onDestroy, onMount } from 'svelte';
	import { androidUpdate, setAndroidImmediate } from '$lib/android/update.svelte';
	import Chip from '$ui/forms/Chip.svelte';
	import ChipGroup from '$ui/forms/ChipGroup.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import Meter from '$ui/forms/Meter.svelte';
	import SectionLabel from '$ui/data/SectionLabel.svelte';
	import ServerRow from '$ui/data/ServerRow.svelte';
	import SettingsRow from '$ui/data/SettingsRow.svelte';
	import Switch from '$ui/forms/Switch.svelte';
	import TextButton from '$ui/forms/TextButton.svelte';
	import PushInstallBlock from '$ui/data/PushInstallBlock.svelte';
	import FormLayout from '$lib/layouts/FormLayout.svelte';
	import Loading from '$ui/Loading.svelte';
	import { authErrorHint } from '$lib/auth/auth';
	import { formatBytes } from '$lib/format/bytes';
	import {
		clearMediaStore,
		getAppSettings,
		getSnapshot,
		mediaStoreBytes,
		snapshotKey,
		snapshotStoreBytes,
		type Theme
	} from '$lib/idb/db';
	import { getMediaCacheLimit, setMediaCacheLimit } from '$lib/media/objectUrl';
	import { autostartBridge } from '$lib/desktop/autostart';
	import { openDesktopBackups } from '$lib/desktop/servers';
	import { desktopBridge } from '$lib/desktop/bridge';
	import { desktopWidth, setDesktopWidth } from '$lib/session/desktopWidth.svelte';
	import { displayHost } from '$lib/auth/origin';
	import { loadServerCard, loadServerCardCached } from '$lib/instance/serverCard';
	import {
		getAvatarShape,
		loadSessions,
		setAvatarShape,
		setTheme
	} from '$lib/session/session.svelte';
	import {
		accountNotifyPrefsFromAppDefaults,
		appNotifyDefaultsEqual,
		fetchAccountNotifyPrefs,
		persistNotifyDefaults,
		saveAccountNotifyPrefs,
		type AppNotifyDefaults
	} from '$lib/settings/notify';

	let posts = $state(true);
	let commentsMine = $state(true);
	let reactions = $state(false);
	let theme = $state<Theme>('system');
	let cacheBytes = $state(0);
	// Тексты для чтения без сети — снимки экранов (C46): отдельно, чтобы видеть рост.
	let textBytes = $state(0);
	// Сколько браузер отводит сайту (storage.estimate().quota). Это не свободное
	// место на диске — его браузер странице не сообщает; Firefox, например,
	// даёт около 10 ГБ при любом телефоне. Раньше здесь было «свободно на
	// устройстве», и цифра вводила в заблуждение.
	let quotaBytes = $state(0);
	// Всё, что Wynd держит на устройстве (storage.estimate().usage): кроме фото
	// и видео — снимки журнала, очередь отправки, само приложение (план 46, C16).
	let usageBytes = $state(0);
	// Потолок кэша: 1 / 2 / 5 ГБ или своё число гигабайт (1–100).
	const GB = 1024 * 1024 * 1024;
	const CACHE_PRESETS = [1, 2, 5] as const;
	let cacheLimit = $state(2 * GB);
	let customCacheGb = $state(10);
	let customCache = $state(false);
	let ready = $state(false);
	// Первый кадр = конечный экран по высоте (правило `.cursor/rules/wynd-ui-screens.mdc`):
	// пока не прочитаны данные, от которых зависит число строк, тело не рисуем.
	let firstFrame = $state(false);
	let baseline = $state<AppNotifyDefaults | null>(null);
	let error = $state('');
	let cleared = $state(false);
	// Тот же принятый раздел интерфейса в обеих нативных оболочках (планы 62 и 50).
	const desktop = desktopBridge();
	// C213: ширина интерфейса в окне Настольного. Умолчание — растянуть на
	// всё окно; выключенный переключатель оставляет читаемую колонку 720 px.
	const stretch = $derived(desktopWidth() === 'stretch');
	// В Android (план 50, решение владельца 28.11) режим приходит из каталога
	// источников; настольное окно всегда вшитый (план 66, ф9).
	const androidInterfaces = androidInterfacesAvailable();
	const sharedEntries = androidSecretsAvailable();
	let androidSource = $state<InterfaceSource>('server');
	const embeddedUI = $derived(desktop?.embedded === true || androidSource === 'embedded');
	// Вшитый интерфейс окна (план 66, функция 9): страницы из exe, а выбранный
	// сервер — источник данных. На страницах сервера признака нет.
	const interfaceOrigin = desktop?.origin ?? (androidInterfaces ? window.location.origin : '');
	let interfaceName = $state(interfaceOrigin ? displayHost(interfaceOrigin) : '');
	// Автозапуск — только в окне для компьютера; в браузере моста нет.
	const auto = autostartBridge();
	let autostart = $state(false);
	let autostartBusy = $state(false);
	let autostartStale = $state(false);
	let autostartError = $state('');
	const nativePush = androidPushAvailable();
	// Встроенный канал уведомлений (план 76): журнал сервера без доставщика.
	// Режим по умолчанию — pull (экономно), мгновенный — осознанный выбор.
	let builtin = $state<AndroidBuiltinStatus | null>(null);
	let builtinBusy = $state(false);
	let builtinError = $state('');
	async function setBuiltinMode(mode: 'off' | 'pull' | 'fgs') {
		if (builtinBusy) return;
		builtinBusy = true;
		builtinError = '';
		try {
			builtin = await setAndroidBuiltinMode(mode);
		} catch {
			builtinError = 'Не удалось изменить встроенные уведомления. Попробуйте ещё раз.';
		} finally {
			builtinBusy = false;
		}
	}
	let pushEnabled = $state(false);
	let pushBusy = $state(true);
	let pushError = $state('');
	let pushDistributorMissing = $state(false);
	// Включение прошло, но регистрацию входов настроить не удалось: без этой
	// подсказки провал синхронизации выглядит как успех (план 46).
	let pushSync = $state<{ failures: AndroidSyncFailure[]; anyRegistered: boolean } | null>(null);
	// Загрузка: доставщик включён, но подписки у него нет — переключатель
	// выключен, объясняем (слово владельца 03.12).
	let pushMissing = $state(false);
	// Подписка есть, но сервер уведомлений у выбранного Wynd Push не назначен:
	// доставка не работает, переключатель выключен, объясняем (C209).
	let pushServerUnsetNotice = $state(false);
	// Переключатель нажат, процесс включения идёт: ожидаем адрес темы у
	// доставщика. Сам переключатель остаётся выключенным до результата (C215).
	let pushRunning = $state(false);
	// При первом включении без активного сервера открыто подтверждение
	// адреса в доставщике; переключатель стоит включённым до возврата (C203).
	let pushAwaitingAddress = $state(false);
	// При любом сбое строки «Сервер уведомлений» нет: уведомления приложения не
	// настроены, а канал доставки не отвечает на вопрос «почему» (слово владельца).
	const pushServerRowHidden = $derived(pushSync !== null && pushSync.failures.length > 0);
	// Сервер уведомлений установки (шаг 7 плана 76): адрес приходит с сервера,
	// известные адреса и активный читаются у доставщика.
	let pushServer = $state('');
	let pushServerState = $state<AndroidPushServers | null>(null);
	let pushCurrentServer = $state<string | null>(null);
	let pushServerBusy = $state(false);
	let pushServerError = $state('');
	const pushServerInstalled = $derived(pushServerState?.installed === true);
	// Куда идут уведомления этого приложения: сервер подписки, а без неё —
	// адрес доставщика по умолчанию (он же для новых подключений).
	const pushCurrent = $derived(pushCurrentServer || pushServerState?.active || '');
	// Имя выбранного доставщика для подсказок: он может быть не Wynd Push.
	const delivererName = $derived(pushServerState?.label || pushServerState?.package || 'доставщик');
	// Текст состояния «подписки нет»: имя доставщика, иначе общее слово.
	const missingHint = $derived(
		pushServerState?.label || pushServerState?.package
			? `В ${pushServerState?.label || pushServerState?.package} нет подписки на уведомления для этого телефона. Включите переключатель, чтобы создать её.`
			: 'У доставщика нет подписки на уведомления для этого телефона. Включите переключатель, чтобы создать её.'
	);
	const pushSyncHint = $derived(
		pushSync ? syncFailedHint(pushSync.failures, pushSync.anyRegistered, delivererName) : ''
	);
	// Процесс включения: переключатель ещё выключен, подписка создаётся (C215).
	const pushRunningHint = $derived('Создаём подписку на уведомления···');
	// Первое включение без активного сервера: ждём подтверждение адреса в
	// доставщике (C203).
	const pushAwaitingAddressHint = $derived(
		`Подтвердите адрес сервера в ${delivererName}. После подтверждения уведомления включатся сами.`
	);
	// Подписка есть, а сервер не назначен: уведомления не доставляются (C209).
	const pushServerUnsetHint = $derived(
		'Сервер уведомлений не выбран: уведомления не доставляются. Включите переключатель, чтобы выбрать сервер.'
	);
	// Текущий сервер уведомлений — активный у доставщика, а не адрес одного
	// сервера Wynd: входов может быть несколько, у каждого свой push_server.
	let pushOptions = $state<string[]>([]);
	let choosePushOpen = $state(false);

	// Установка Wynd Push из приложения (план 76, этап B): состояние приходит
	// от нативного контроллера, страница опрашивает его, пока идёт проверка,
	// скачивание или установка. «Установить» из блока запускает проверку
	// выпуска и скачивание; готовый файл сразу уходит системному установщику.
	// Вид блока выбирает installView(): там же §63 «Установка не завершилась».
	let installState = $state<AndroidPushInstall | null>(null);
	let installPoll: ReturnType<typeof setInterval> | null = null;
	let installApplying = false;
	const installUiState: PushInstallView = $derived(installView(installState));
	const installPercent = $derived(
		installState && installState.total > 0
			? Math.min(100, Math.round((installState.done / installState.total) * 100))
			: 0
	);

	function stopInstallPolling() {
		if (installPoll) {
			clearInterval(installPoll);
			installPoll = null;
		}
	}

	function watchInstall(delay = 600) {
		if (!installPoll) installPoll = setInterval(() => void pollInstall(), delay);
	}

	async function pollInstall() {
		try {
			let next = await androidPushInstallState();
			// Готовый файл сразу уходит системному установщику: отдельного
			// нажатия между проверкой и Android нет (тексты согласованы 06.12).
			if (next.state === 'ready' && !installApplying) {
				installApplying = true;
				next = await androidPushInstallApply();
			}
			installState = next;
			if (next.state === 'success') {
				stopInstallPolling();
				installApplying = false;
				// Блок скрывается по installedRelease; затем включаем уведомления
				// тем же путём, что и переключатель (владелец 07.12: автовключение
				// после установки). Если уже включены — ничего не меняем.
				await refreshPushServers();
				await enableAfterInstall();
				return;
			}
			if (next.state === 'error') {
				installApplying = false;
				if (next.error === 'incomplete') {
					// §63: установка могла завершиться уже после ошибки
					// (ColorOS/Play Protect задержали пакет). Не прекращаем
					// спрашивать: поздний success включит уведомления сам.
					stopInstallPolling();
					watchInstall(2500);
					return;
				}
				stopInstallPolling();
				return;
			}
			if (['idle', 'latest'].includes(next.state)) {
				stopInstallPolling();
				installApplying = false;
			}
		} catch {
			/* Мост недоступен — состояние остаётся прежним. */
		}
	}

	/**
	 * После установки доставщика включаем уведомления, если человек их ещё не
	 * включал. Это тот же путь, что у переключателя: разрешение, выбор
	 * доставщика, привязка push_server и регистрация; при первом включении
	 * без активного сервера он открывает доверенную активацию (доставщик
	 * 0.1.7+ применяет её без экрана подтверждения).
	 *
	 * Ошибку не глотаем: togglePush сам показывает утверждённые подсказки
	 * о разрешении, отсутствии доставщика или подписки.
	 */
	async function enableAfterInstall() {
		if (pushEnabled || pushBusy) return;
		await togglePush(true);
	}

	async function refreshInstallState() {
		if (!nativePush) return;
		try {
			installState = await androidPushInstallState();
			if (
				['checking', 'downloading', 'verifying', 'installing', 'permission'].includes(
					installState.state
				)
			)
				watchInstall();
			else if (installState.state === 'error' && installState.error === 'incomplete')
				// Вернулись на экран после «Установка не завершилась»: пакет мог
				// появиться позже — продолжаем редкий опрос (§63).
				watchInstall(2500);
		} catch {
			installState = null;
		}
	}

	async function startInstall() {
		installApplying = false;
		try {
			installState = await androidPushInstallStart();
			watchInstall();
		} catch {
			installState = {
				state: 'error',
				error: 'network',
				version: '',
				available: false,
				installed: false,
				installedVersion: '',
				permission: false,
				done: 0,
				total: 0
			};
		}
	}

	async function applyInstall() {
		try {
			installState = await androidPushInstallApply();
			watchInstall();
		} catch {
			/* Состояние контроллера покажет причину. */
		}
	}

	const themes: { key: Theme; label: string }[] = [
		{ key: 'system', label: 'Как в системе' },
		{ key: 'light', label: 'Светлая' },
		{ key: 'dark', label: 'Тёмная' }
	];
	const avatarShapes = [
		{ key: 'circle', label: 'Круг' },
		{ key: 'square', label: 'Скруглённый квадрат' }
	] as const;

	function currentDefaults(): AppNotifyDefaults {
		return { posts, comments_mine: commentsMine, reactions };
	}

	async function loadPushServers() {
		if (!nativePush) return;
		try {
			pushServerState = await androidPushServers();
		} catch {
			pushServerState = null;
		}
		// Сервер подписки, а не адрес доставщика по умолчанию (многосерверность).
		try {
			pushCurrentServer = await androidPushCurrentServer(interfaceOrigin);
		} catch {
			pushCurrentServer = null;
		}
	}

	/** Перечитать состояние доставщика и заново собрать варианты адресов. */
	async function refreshPushServers() {
		if (!nativePush) return;
		await loadPushServers();
		await loadPushOptions();
	}

	/**
	 * Перечитать доставщика и пересобрать состояние тумблера. Подписка без
	 * назначенного сервера не действует: тумблер выключен, объяснение на месте
	 * (C209). Зовётся при смене сервера в доставщике (`wynd:android-push`).
	 */
	async function refreshPushState() {
		await refreshPushServers();
		if (pushBusy) return;
		const hasRegistration = await androidPushHasRegistration();
		const unset = isPushServerUnset(pushServerState);
		pushEnabled = hasRegistration && !unset;
		pushMissing = !hasRegistration;
		pushServerUnsetNotice = unset && hasRegistration;
	}

	/**
	 * Адреса, которые предлагают серверы Wynd: у каждого входа свой
	 * `push_server`. Текущий адрес доставщика добавляется отдельно.
	 */
	async function loadPushOptions() {
		const sessions = await loadSessions();
		const addresses = new Set<string>();
		if (pushServer) addresses.add(pushServer);
		// Доставщик помнит адреса прошлых переключений: их тоже предлагаем.
		for (const item of pushServerState?.servers ?? []) addresses.add(item.address);
		for (const session of sessions) {
			if (!session.origin) continue;
			try {
				const saved = (await getSnapshot(snapshotKey(session.origin, 'instance', '')))?.data as
					InstanceInfo | undefined;
				if (saved?.push_server) {
					addresses.add(saved.push_server);
					continue;
				}
			} catch {
				/* без снимка — пробуем спросить сервер */
			}
			if (session.origin === interfaceOrigin) continue;
			try {
				const card = await loadServerCard(session.origin);
				if (card.info?.push_server) addresses.add(card.info.push_server);
			} catch {
				/* сервер не отвечает — вариант появится позже */
			}
		}
		// Сервер, на котором стоит подписка приложения, должен быть в списке,
		// даже если доставщик его не помнит (например, добавлен вручную).
		if (pushCurrentServer) addresses.add(pushCurrentServer);
		pushOptions = [...addresses];
	}

	async function switchPushServer(address: string): Promise<boolean> {
		if (!address || pushServerBusy) return false;
		pushServerBusy = true;
		pushServerError = '';
		try {
			const result = await activateAndroidPushServer(address);
			if (!result.started) {
				pushServerError = 'Wynd Push не открылся. Установите приложение и попробуйте снова.';
				return false;
			}
			return true;
		} catch {
			pushServerError = 'Не удалось открыть подтверждение. Попробуйте ещё раз.';
			return false;
		} finally {
			pushServerBusy = false;
		}
	}

	/** Оставить адрес в списке доставщика без смены доставки (ENSURE). */
	async function ensurePushServer(address: string) {
		if (!address || pushServerBusy) return;
		choosePushOpen = false;
		pushServerBusy = true;
		pushServerError = '';
		try {
			const result = await ensureAndroidPushServer(address);
			if (!result.started) {
				pushServerError = 'Wynd Push не открылся. Установите приложение и попробуйте снова.';
			}
		} catch {
			pushServerError = 'Не удалось открыть подтверждение. Попробуйте ещё раз.';
		} finally {
			pushServerBusy = false;
		}
	}

	function choosePushServer(address: string) {
		choosePushOpen = false;
		void switchPushServer(address);
	}

	async function togglePush(enabled: boolean) {
		if (pushBusy) return;
		pushBusy = true;
		// Включение — процесс (слово владельца 04.12): переключатель остаётся
		// выключенным до результата, ход показывает подсказка ниже. Выключение
		// доводится до конца без хода — оно короткое и не обещает подписку.
		pushRunning = enabled;
		pushAwaitingAddress = false;
		pushError = '';
		pushDistributorMissing = false;
		pushSync = null;
		pushMissing = false;
		pushEnabled = false;
		pushServerUnsetNotice = false;
		try {
			const status = await setAndroidPushEnabled(enabled);
			pushEnabled = status.enabled && status.allowed;
			if (status.reason === 'permission') {
				pushError = 'Разрешите уведомления для Wynd в настройках телефона.';
			} else if (status.reason === 'distributor') {
				pushDistributorMissing = true;
			}
			if (pushEnabled) {
				if (status.sync) {
					pushSync = { failures: status.sync.failures, anyRegistered: status.sync.anyRegistered };
				}
				// Доставщик мог только что смениться: строка и варианты адресов
				// должны отражать его текущее состояние, а не прочитанное при входе.
				await refreshPushServers();
				const activation = await activatePushServerIfNeeded();
				// Подтверждение адреса открыто в доставщике (C203): переключатель
				// стоит включённым, а подписку доведём по возвращении.
				pushAwaitingAddress = activation;
				if (!activation && status.sync && !status.sync.anyRegistered) {
					// Итог процесса — не включено. Причину объясняет подсказка
					// сбоя или состояние «подписки нет» (оба текста утверждены 03.12).
					await setAndroidPushEnabled(false);
					pushEnabled = false;
					pushMissing = !status.sync.failures.length;
				}
			}
		} catch {
			pushEnabled = false;
			pushError = 'Не удалось изменить уведомления. Попробуйте ещё раз.';
		} finally {
			pushBusy = false;
			pushRunning = false;
		}
	}

	/**
	 * Текст подсказки о неудавшейся регистрации — по утверждённым владельцем
	 * формулировкам 03.12. Полный сбой: переключатель выключен, просим включить.
	 * Частичный: подписки есть, переключатель включён, просим выключить и
	 * включить. Доставщик называется его собственным именем.
	 */
	function syncFailedHint(
		failures: AndroidSyncFailure[],
		anyRegistered: boolean,
		deliverer: string
	): string {
		if (!failures.length) return '';
		const server = failures.filter((failure) => failure.kind === 'server');
		const bridge = failures.filter((failure) => failure.kind === 'bridge');
		const serverHosts = server.map((failure) => failure.host).join(', ');
		const bridgeHosts = bridge.map((failure) => failure.host).join(', ');
		if (!anyRegistered) {
			if (server.length && !bridge.length) {
				const reason =
					server.length === 1
						? `сервер ${serverHosts} не ответил`
						: `не ответили серверы ${serverHosts}`;
				return `Не удалось настроить уведомления: ${reason}. Проверьте связь и включите переключатель ещё раз.`;
			}
			if (bridge.length && !server.length) {
				return `Не удалось настроить уведомления: ${deliverer} не смог создать подписку. Проверьте приложение и включите переключатель ещё раз.`;
			}
			return `Не удалось настроить уведомления. Проверьте связь и приложение ${deliverer}, затем включите переключатель ещё раз.`;
		}
		const retry =
			'Остальные серверы настроены; чтобы повторить, выключите и включите переключатель ещё раз.';
		if (server.length && !bridge.length) {
			const reason =
				server.length === 1
					? `сервер ${serverHosts} не ответил`
					: `не ответили серверы ${serverHosts}`;
			return `Не удалось настроить уведомления: ${reason}. ${retry}`;
		}
		if (bridge.length && !server.length) {
			const reason =
				bridge.length === 1
					? `${deliverer} не смог создать подписку для сервера ${bridgeHosts}`
					: `${deliverer} не смог создать подписки для серверов ${bridgeHosts}`;
			return `Не удалось настроить уведомления: ${reason}. ${retry}`;
		}
		return `Не удалось настроить уведомления: не ответили серверы ${serverHosts}; ${deliverer} не смог создать подписку для сервера ${bridgeHosts}. ${retry}`;
	}

	/**
	 * Первое включение с Wynd Push: у доставщика ещё нет активного сервера, и
	 * тему UnifiedPush создать нельзя. Активируем адрес сервера из push_server
	 * через подтверждение доставщика — «умный выбор» плана 76. Чужой доставщик
	 * (например, ntfy) не трогаем: его тема живёт на его сервере.
	 */
	async function activatePushServerIfNeeded(): Promise<boolean> {
		const address = pushServerToActivate(pushServer, pushServerState);
		if (!address || pushServerBusy) return false;
		return switchPushServer(address);
	}

	async function toggleAutostart(next: boolean) {
		if (!auto || autostartBusy) return;
		const before = !next;
		autostartBusy = true;
		autostartError = '';
		try {
			const state = await auto.set(next);
			autostart = state.enabled;
			autostartStale = state.stale;
		} catch {
			autostart = before;
			autostartError = 'Не удалось изменить автозапуск. Попробуйте ещё раз.';
		} finally {
			autostartBusy = false;
		}
	}

	async function persistPrefs() {
		if (!ready || !baseline) return;
		const next = currentDefaults();
		if (appNotifyDefaultsEqual(next, baseline)) return;
		const accountPrefs = accountNotifyPrefsFromAppDefaults(next);
		try {
			await persistNotifyDefaults(next);
			const sessions = await loadSessions();
			for (const session of sessions) {
				await saveAccountNotifyPrefs(session.origin, accountPrefs);
			}
			baseline = next;
		} catch (err) {
			error = authErrorHint(err);
		}
	}

	$effect(() => {
		void posts;
		void commentsMine;
		void reactions;
		void persistPrefs();
	});

	async function refreshCache() {
		cacheLimit = await getMediaCacheLimit();
		const gb = Math.round(cacheLimit / GB);
		customCache = !(CACHE_PRESETS as readonly number[]).includes(gb);
		if (customCache) customCacheGb = gb;
		cacheBytes = await mediaStoreBytes();
		textBytes = await snapshotStoreBytes().catch(() => 0);
		if (navigator.storage?.estimate) {
			const est = await navigator.storage.estimate();
			quotaBytes = est.quota ?? 0;
			usageBytes = est.usage ?? 0;
		}
	}

	async function pickCacheLimit(gb: number, custom = false) {
		customCache = custom;
		const clamped = Math.max(1, Math.min(100, Math.round(Number(gb) || 1)));
		if (custom) customCacheGb = clamped;
		await setMediaCacheLimit(clamped * GB);
		await refreshCache();
	}

	async function clearCache() {
		await clearMediaStore();
		cleared = true;
		await refreshCache();
	}

	/**
	 * Состояние уведомлений телефона. Переключатель включается только при
	 * действующей подписке: доставщик мог её потерять — тогда не обещаем
	 * (слово владельца). Подписка без назначенного сервера у выбранного
	 * Wynd Push доставку не наладит — это тоже «не настроено» (C209).
	 * Ошибка чтения объясняется подсказкой в первом кадре.
	 */
	async function loadPushStatus() {
		if (!nativePush) return;
		try {
			const status = await androidPushStatus();
			if (!status.enabled || !status.allowed) return;
			// Состояние доставщика и подписка читаются вместе: сервер
			// уведомлений — часть ответа на вопрос «настроено ли».
			const [hasRegistration] = await Promise.all([
				androidPushHasRegistration(),
				loadPushServers()
			]);
			const unset = isPushServerUnset(pushServerState);
			pushEnabled = hasRegistration && !unset;
			pushMissing = !hasRegistration;
			pushServerUnsetNotice = unset && hasRegistration;
		} catch {
			pushError = 'Не удалось прочитать настройку уведомлений.';
		} finally {
			pushBusy = false;
		}
	}

	async function loadAutostart() {
		if (!auto) return;
		try {
			const state = await auto.get();
			autostart = state.enabled;
			autostartStale = state.stale;
		} catch {
			autostartError = 'Не удалось прочитать автозапуск. Попробуйте ещё раз.';
		}
	}

	/** Локальные умолчания: тема, положения переключателей, потолок кэша. */
	async function loadLocalSettings() {
		const settings = await getAppSettings();
		theme = settings?.theme ?? 'system';
		const defaults = settings?.notify_defaults;
		if (defaults) {
			posts = defaults.posts ?? true;
			commentsMine = defaults.comments_mine ?? defaults.comments ?? true;
			reactions = defaults.reactions ?? false;
		}
	}

	/** Источник страниц: от него зависит вторая строка карточки интерфейса. */
	async function loadInterfaceSource() {
		if (!androidInterfaces) return;
		try {
			androidSource = (await loadInterfaces()).source;
		} catch {
			/* старая оболочка без поля source — серверный режим */
		}
	}

	/**
	 * Снимок сервера — сразу и без сети: имя и адрес push-сервера нужны
	 * вариантам адресов. Свежий ответ придёт уже после первого кадра.
	 */
	async function loadInterfaceCard() {
		if (!interfaceOrigin) return;
		const cached = await loadServerCardCached(interfaceOrigin);
		if (cached.info) {
			interfaceName = cached.info.name || displayHost(interfaceOrigin);
			pushServer = cached.info.push_server || '';
		}
	}

	/** Свежая карточка: меняется только текст, число строк от сети не зависит. */
	async function refreshInterfaceCard() {
		if (!interfaceOrigin) return;
		const card = await loadServerCard(interfaceOrigin);
		interfaceName = card.info?.name || displayHost(interfaceOrigin);
		pushServer = card.info?.push_server || '';
	}

	/**
	 * Настройки уведомлений аккаунта — после первого кадра: они меняют только
	 * положения переключателей, не высоту. `ready` закрывает запись умолчаний,
	 * пока серверный ответ не прочитан.
	 */
	async function loadAccountPrefs() {
		try {
			const sessions = await loadSessions();
			if (sessions[0]) {
				try {
					const prefs = await fetchAccountNotifyPrefs(sessions[0].origin);
					posts = prefs.posts;
					commentsMine = prefs.comments_mine;
					reactions = prefs.reactions;
				} catch {
					/* local defaults */
				}
			}
		} finally {
			baseline = currentDefaults();
			ready = true;
		}
	}

	onMount(() => {
		if (nativePush) window.addEventListener('wynd:android-push', onPushChanged);
		void (async () => {
			// Снимок сервера нужен до вариантов адресов: без него в список не
			// попадёт адрес, который предлагает сам сервер.
			await loadInterfaceCard().catch(() => {});
			await Promise.allSettled([
				loadInterfaceSource(),
				refreshCache(),
				loadPushStatus(),
				loadPushServers(),
				loadAutostart(),
				loadLocalSettings(),
				// Встроенный канал: режим и разрешение читаются при входе.
				androidBuiltinStatus()
					.then((status) => (builtin = status))
					.catch(() => (builtin = null))
			]);
			// От числа вариантов зависит ссылка «Сменить сервер» — её место в
			// разметке тоже решается до первого кадра.
			if (nativePush) await loadPushOptions().catch(() => {});
			// Установка Wynd Push: показываем состояние «до установки» или
			// продолжение прерванного скачивания (план 76, этап B).
			if (nativePush) await refreshInstallState().catch(() => {});
			firstFrame = true;
			// Дальше — только текст и положения органов управления.
			void refreshInterfaceCard();
			void loadAccountPrefs();
		})();
	});

	/**
	 * Возврат из подтверждения адреса (C203): если подписка появилась —
	 * доводим регистрацию на серверах и включаем; если подтверждение
	 * отменили — не повторяем регистрацию (иначе доставщик открыл бы
	 * подтверждение снова), а показываем утверждённое состояние «подписки нет».
	 */
	async function resumePushEnable() {
		if (pushBusy) return;
		pushBusy = true;
		try {
			// Подтверждение адреса возвращается раньше, чем доставщик присылает
			// NEW_ENDPOINT: мгновенная проверка увидела бы «подписки нет» и
			// откатила только что включённые уведомления (живой прогон 08.12).
			const registered = await waitForAndroidRegistration();
			if (!registered) {
				await setAndroidPushEnabled(false);
				pushEnabled = false;
				pushAwaitingAddress = false;
				pushMissing = true;
				return;
			}
			const status = await setAndroidPushEnabled(true);
			pushEnabled = status.enabled && status.allowed;
			if (!pushEnabled) return;
			if (status.sync) {
				pushSync = { failures: status.sync.failures, anyRegistered: status.sync.anyRegistered };
			}
			await refreshPushServers();
			pushAwaitingAddress = false;
			if (status.sync && !status.sync.anyRegistered) {
				await setAndroidPushEnabled(false);
				pushEnabled = false;
				pushMissing = !status.sync.failures.length;
			}
		} catch {
			pushEnabled = false;
			pushAwaitingAddress = false;
			pushError = 'Не удалось изменить уведомления. Попробуйте ещё раз.';
		} finally {
			pushBusy = false;
		}
	}

	const onPushChanged = () => {
		void refreshPushState();
		// Вернулись из подтверждения адреса — доводим включение до исхода (C215).
		if (pushAwaitingAddress) void resumePushEnable();
	};
	onDestroy(() => {
		window.removeEventListener('wynd:android-push', onPushChanged);
		stopInstallPolling();
	});
</script>

<FormLayout shell app title="Приложение" onback={closePanel}>
	{#if !firstFrame}
		<!-- Пока не прочитано то, от чего зависит число строк, тело не рисуем:
		     иначе «0 Б» и адрес сменяются на месте и строки ниже уезжают. -->
		<Loading compact />
	{:else}
		{#if interfaceOrigin}
			<SectionLabel>Интерфейс</SectionLabel>
			<ServerRow
				name={embeddedUI ? 'Встроенный' : interfaceName}
				subtitle={embeddedUI ? 'Интерфейс приложения' : displayHost(interfaceOrigin)}
				detail="Сейчас открывает интерфейс"
				card
				top={0}
			/>
			{#if !desktop}
				<SettingsRow
					title="Сменить источник интерфейса"
					subtitle={sharedEntries
						? 'Входы и круги останутся доступны'
						: 'Входы и круги останутся на своих серверах'}
					onclick={() => {
						void goto('/settings/app/interface');
					}}
				/>
			{/if}
			{#if desktop}
				<SettingsRow
					title="Интерфейс на всю ширину"
					subtitle="Выключите — содержимое встанет читаемой колонкой по центру."
				>
					{#snippet control()}
						<Switch
							checked={stretch}
							label="Интерфейс на всю ширину"
							onchange={(value) => void setDesktopWidth(value ? 'stretch' : 'readable')}
						/>
					{/snippet}
				</SettingsRow>
			{/if}
		{/if}
		{#if auto}
			<SectionLabel>Запуск</SectionLabel>
			<Hint class="mt-8 mb-8">При входе в систему откроется Wynd.</Hint>
			<SettingsRow class="pt-2" title="Запускать при входе в систему">
				{#snippet control()}
					<Switch
						bind:checked={autostart}
						disabled={autostartBusy}
						label="Запускать при входе в систему"
						onchange={(v) => void toggleAutostart(v)}
					/>
				{/snippet}
			</SettingsRow>
			{#if autostartStale}
				<Hint class="mt-8"
					>Автозапуск указывает на прежний файл. Включите его заново, чтобы обновить команду.</Hint
				>
			{/if}
			{#if autostartError}
				<Hint class="mt-8">{autostartError}</Hint>
			{/if}
		{/if}

		{#if desktop}
			<SectionLabel>Копии</SectionLabel>
			<SettingsRow
				class="pt-2"
				title="Копии по расписанию"
				subtitle="Архивы кругов в папку на этом компьютере"
				onclick={openDesktopBackups}
			/>
		{/if}

		{#if nativePush}
			<SettingsRow title="Уведомления на этом телефоне">
				{#snippet control()}
					<Switch
						bind:checked={pushEnabled}
						disabled={pushBusy}
						label="Уведомления на этом телефоне"
						onchange={(value) => void togglePush(value)}
					/>
				{/snippet}
			</SettingsRow>
			{#if pushDistributorMissing}
				<Hint class="mt-8">
					В этой версии приложения нет пуш-уведомлений через сервисы Google — их доставляет
					отдельная программа. Подойдёт <a class="under" href={PUSH_RELEASES_PAGE}>Wynd Push</a> или
					любое приложение из
					<a class="under" href="https://unifiedpush.org/users/distributors/"
						>списка доставщиков UnifiedPush</a
					>: установите и включите переключатель ещё раз.
				</Hint>
			{:else if pushError}<Hint class="mt-8">{pushError}</Hint>{/if}
			{#if pushMissing}<Hint class="mt-8">{missingHint}</Hint>{/if}
			{#if pushRunning}<Hint class="mt-8">{pushRunningHint}</Hint>{/if}
			{#if pushAwaitingAddress}<Hint class="mt-8">{pushAwaitingAddressHint}</Hint>{/if}
			{#if pushSyncHint}<Hint class="mt-8">{pushSyncHint}</Hint>{/if}
			{#if (pushEnabled || pushServerUnsetNotice) && !pushServerRowHidden}
				{#if pushServerState === null}
					<Hint class="mt-8">Не удалось прочитать настройку доставщика.</Hint>
				{:else if pushServerInstalled}
					<SettingsRow
						title="Сервер уведомлений"
						subtitle={pushCurrent ? displayHost(pushCurrent) : 'Не выбран'}
						chevron={false}
						opacity={pushServerBusy ? 0.6 : 1}
					/>
					{#if pushCurrent}
						{#if pushOptions.length > 1}
							<Hint class="mt-8">
								<TextButton
									variant="link"
									disabled={pushServerBusy}
									onclick={() => (choosePushOpen = true)}>Сменить сервер</TextButton
								>
							</Hint>
						{/if}
					{:else if pushServerUnsetNotice}
						<Hint class="mt-8">{pushServerUnsetHint}</Hint>
					{:else}
						<Hint class="mt-8">
							{#if pushOptions.length}
								Уведомления не подключены. Можно выбрать сервер уведомлений.
								<div class="mt-8">
									<TextButton
										variant="link"
										disabled={pushServerBusy}
										onclick={() => (choosePushOpen = true)}>Сменить сервер</TextButton
									>
								</div>
							{:else}
								Сервер не назначает адрес доставки: уведомления идут через внешний доставщик.
							{/if}
						</Hint>
					{/if}
				{/if}
			{/if}
			<!-- Установка Wynd Push: блок про отсутствие боевого приложения, а не про
			     включение уведомлений — виден и при выключенном переключателе. -->
			{#if nativePush && pushServerState && pushServerState.installedRelease !== true}
				<div class="mt-8">
					<PushInstallBlock
						state={installUiState}
						version={installState?.version ?? ''}
						percent={installPercent}
						onInstall={() => void startInstall()}
						onRetry={() => void startInstall()}
						onSettings={() => void applyInstall()}
						githubHref={PUSH_RELEASES_PAGE}
					/>
					<Hint class="mt-8">
						Или выберите другого доставщика из
						<a class="under" href="https://unifiedpush.org/users/distributors/">списка</a>.
					</Hint>
				</div>
			{/if}
			{#if pushServerError}<Hint class="mt-8">{pushServerError}</Hint>{/if}
		{/if}
		{#if nativePush && builtin}
			<!-- Встроенный канал уведомлений (план 76): журнал сервера без
			     доставщика. По умолчанию pull — экономно; мгновенный FGS —
			     осознанный выбор, постоянное уведомление в шторке. -->
			<SectionLabel>Встроенные уведомления</SectionLabel>
			<SettingsRow title="Без доставщика">
				{#snippet control()}
					<Switch
						checked={builtin?.mode !== 'off' && builtin !== null}
						disabled={builtinBusy}
						label="Встроенные уведомления"
						onchange={(value) => void setBuiltinMode(value ? 'pull' : 'off')}
					/>
				{/snippet}
			</SettingsRow>
			{#if builtin.mode === 'off'}
				<Hint class="mt-8">Включите — и Wynd будет забирать уведомления с вашего сервера.</Hint>
			{:else}
				<ChipGroup class="mt-8">
					<Chip
						selected={builtin.mode === 'pull'}
						disabled={builtinBusy}
						onclick={() => void setBuiltinMode('pull')}>Экономно</Chip
					>
					<Chip
						selected={builtin.mode === 'fgs'}
						disabled={builtinBusy}
						onclick={() => void setBuiltinMode('fgs')}>Мгновенно</Chip
					>
				</ChipGroup>
				<Hint class="mt-8">
					{#if builtin.mode === 'fgs'}
						Мгновенно: уведомления приходят сразу, в шторке висит строка «Wynd следит за
						уведомлениями». Больше расходует батарею.
					{:else}
						Экономно: уведомления приходят с задержкой до 15 минут (НЕ мгновенно), без строки в
						шторке.
					{/if}
				</Hint>
			{/if}
			{#if builtinError}<Hint class="mt-8">{builtinError}</Hint>{/if}
		{/if}
		<SectionLabel>Уведомления по умолчанию</SectionLabel>
		<Hint class="mt-8 mb-8">Для новых кругов и тех, где настройки уведомлений не менялись.</Hint>
		<SettingsRow class="pt-2" title="Новые записи">
			{#snippet control()}
				<Switch bind:checked={posts} label="Новые записи" />
			{/snippet}
		</SettingsRow>
		<SettingsRow title="Комментарии к моим записям">
			{#snippet control()}
				<Switch bind:checked={commentsMine} label="Комментарии к моим записям" />
			{/snippet}
		</SettingsRow>
		<SettingsRow title="Реакции">
			{#snippet control()}
				<Switch bind:checked={reactions} label="Реакции" />
			{/snippet}
		</SettingsRow>
		<SectionLabel class="mt-16">Место на устройстве</SectionLabel>
		<Meter value={cacheBytes} max={Math.max(cacheLimit, 1)} />
		<Hint class="mt-8">
			{formatBytes(cacheBytes)} медиа и файлов из {formatBytes(
				cacheLimit
			)}.{#if textBytes > 0}{' '}Тексты для чтения без сети — {formatBytes(
					textBytes
				)}.{/if}{#if usageBytes > cacheBytes}{' '}Всего Wynd на устройстве — {formatBytes(
					usageBytes
				)}.{/if}
		</Hint>
		<ChipGroup class="mt-8">
			{#each CACHE_PRESETS as gb (gb)}
				<Chip
					selected={!customCache && cacheLimit === gb * GB}
					onclick={() => void pickCacheLimit(gb)}>{gb} ГБ</Chip
				>
			{/each}
			<Chip selected={customCache} onclick={() => (customCache = true)}>Своё…</Chip>
		</ChipGroup>
		{#if customCache}
			<NumberField
				bind:value={customCacheGb}
				min={1}
				max={100}
				onchange={() => void pickCacheLimit(customCacheGb, true)}
				unit="ГБ, до 100"
			/>
		{/if}
		<!-- Под полем, а не между чипами и полем: строка отвечает на введённое число (C44). -->
		{#if quotaBytes && cacheLimit > quotaBytes}
			<Hint>Браузер отводит Wynd до {formatBytes(quotaBytes)} — больше кэш не вырастет.</Hint>
		{/if}
		<Hint
			>Сверх потолка удаляются давно не открытые медиа и файлы — при просмотре они скачаются заново.</Hint
		>
		<SettingsRow
			class="mt-8"
			title="Очистить кэш"
			subtitle={cleared ? 'кэш очищен' : undefined}
			chevron={false}
			onclick={() => void clearCache()}
		/>

		<!-- A16: одна форма на все устройства (владелец, 2026-10-24), над «Темой». -->
		<SectionLabel class="mt-8">Аватары</SectionLabel>
		<ChipGroup>
			{#each avatarShapes as item (item.key)}
				<Chip
					selected={getAvatarShape() === item.key}
					onclick={() => void setAvatarShape(item.key)}
				>
					{item.label}
				</Chip>
			{/each}
		</ChipGroup>

		<SectionLabel class="mt-16">Тема</SectionLabel>
		<ChipGroup>
			{#each themes as item (item.key)}
				<Chip
					selected={theme === item.key}
					onclick={() => {
						theme = item.key;
						setTheme(item.key);
					}}
				>
					{item.label}
				</Chip>
			{/each}
		</ChipGroup>

		<!-- Обход выдержки показываем, только когда её есть что обходить: до 1.0.0
	     отлёжка снята, и приложение сообщает developmentUpdateBypass=false. -->
		{#if androidUpdate.supported && androidUpdate.capabilities.developmentUpdateBypass}
			<SectionLabel class="mt-16">Разработка</SectionLabel>
			<SettingsRow title="Скачивать сразу" subtitle="Не ждать 72 часа после публикации">
				{#snippet control()}
					<Switch
						checked={androidUpdate.immediately}
						disabled={androidUpdate.busy || androidUpdate.installing}
						label="Скачивать сразу"
						onchange={(value) => void setAndroidImmediate(value)}
					/>
				{/snippet}
			</SettingsRow>
			<Hint>Только для разработки. Подпись и версию проверяем всегда.</Hint>
		{/if}
		{#if error}
			<Hint>{error}</Hint>
		{/if}
		{#if choosePushOpen}
			<OverlayLayout label="Сервер уведомлений" ondismiss={() => (choosePushOpen = false)}>
				<SectionLabel>Сервер уведомлений</SectionLabel>
				{#each pushOptions as address (address)}
					<SettingsRow
						title={displayHost(address)}
						subtitle={address === pushCurrent ? 'Используется сейчас' : 'Переключить на него'}
						onclick={address === pushCurrent ? undefined : () => choosePushServer(address)}
						chevron={address !== pushCurrent}
					/>
					{#if address !== pushCurrent}
						<Hint class="mt-8">
							<TextButton
								variant="link"
								disabled={pushServerBusy}
								onclick={() => void ensurePushServer(address)}>Добавить без переключения</TextButton
							>
						</Hint>
					{/if}
				{/each}
			</OverlayLayout>
		{/if}
	{/if}
</FormLayout>
