<!-- План 76: отдельный экран настройки уведомлений. Тексты согласованы с
     владельцем 09.12. Виден только в Android-оболочке. -->
<script lang="ts">
	import { closePanel } from '$lib/navigation/up';
	import { goto } from '$app/navigation';
	import {
		activateAndroidPushServer,
		androidBuiltinBatterySettings,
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
	import { PUSH_RELEASES_PAGE, installView, type PushInstallView } from '$lib/push/install';
	import { isPushServerUnset, pushServerToActivate } from '$lib/push/select';
	import {
		androidPushCurrentServer,
		androidPushHasRegistration,
		setAndroidPushEnabled,
		waitForAndroidRegistration,
		type AndroidSyncFailure
	} from '$lib/push/push';
	import { onMount, onDestroy } from 'svelte';
	import { type InstanceInfo } from '$lib/auth/auth';
	import { displayHost } from '$lib/auth/origin';
	import { loadServerCard, loadServerCardCached } from '$lib/instance/serverCard';
	import { getSnapshot, snapshotKey } from '$lib/idb/db';
	import { loadSessions } from '$lib/session/session.svelte';
	import Chip from '$ui/forms/Chip.svelte';
	import ChipGroup from '$ui/forms/ChipGroup.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import SectionLabel from '$ui/data/SectionLabel.svelte';
	import SettingsRow from '$ui/data/SettingsRow.svelte';
	import Switch from '$ui/forms/Switch.svelte';
	import TextButton from '$ui/forms/TextButton.svelte';
	import DangerNote from '$ui/forms/DangerNote.svelte';
	import Button from '$ui/forms/Button.svelte';
	import PushInstallBlock from '$ui/data/PushInstallBlock.svelte';
	import FormLayout from '$lib/layouts/FormLayout.svelte';
	import Loading from '$ui/Loading.svelte';
	import OverlayLayout from '$lib/layouts/OverlayLayout.svelte';

	const nativePush = androidPushAvailable();
	const interfaceOrigin = window.location.origin;
	let firstFrame = $state(false);

	// --- уведомления через доставщик ---
	let pushEnabled = $state(false);
	let pushBusy = $state(true);
	let pushError = $state('');
	let pushDistributorMissing = $state(false);
	let pushSync = $state<{ failures: AndroidSyncFailure[]; anyRegistered: boolean } | null>(null);
	let pushMissing = $state(false);
	let pushServerUnsetNotice = $state(false);
	let pushRunning = $state(false);
	let pushAwaitingAddress = $state(false);
	const pushServerRowHidden = $derived(pushSync !== null && pushSync.failures.length > 0);
	let pushServer = $state('');
	let pushServerState = $state<AndroidPushServers | null>(null);
	let pushCurrentServer = $state<string | null>(null);
	let pushServerBusy = $state(false);
	let pushServerError = $state('');
	const pushServerInstalled = $derived(pushServerState?.installed === true);
	const pushCurrent = $derived(pushCurrentServer || pushServerState?.active || '');
	const delivererName = $derived(pushServerState?.label || pushServerState?.package || 'доставщик');
	const missingHint = $derived(
		pushServerState?.label || pushServerState?.package
			? `В ${pushServerState?.label || pushServerState?.package} нет подписки на уведомления для этого телефона. Включите переключатель, чтобы создать её.`
			: 'У доставщика нет подписки на уведомления для этого телефона. Включите переключатель, чтобы создать её.'
	);
	const pushSyncHint = $derived(
		pushSync ? syncFailedHint(pushSync.failures, pushSync.anyRegistered, delivererName) : ''
	);
	const pushRunningHint = $derived('Создаём подписку на уведомления···');
	const pushAwaitingAddressHint = $derived(
		`Подтвердите адрес сервера в ${delivererName}. После подтверждения уведомления включатся сами.`
	);
	const pushServerUnsetHint = $derived(
		'Сервер уведомлений не выбран: уведомления не доставляются. Включите переключатель, чтобы выбрать сервер.'
	);
	let pushOptions = $state<string[]>([]);
	let choosePushOpen = $state(false);

	// --- встроенный канал ---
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

	/** Системный запрос «не ограничивать батарею»; после возврата перечитываем состояние. */
	async function openBatterySettings() {
		try {
			await androidBuiltinBatterySettings();
		} catch {
			/* прошивка не открыла настройки — подсказка остаётся */
		}
	}

	// Доставщик есть: установлен хоть один UP-доставщик, выбран Wynd Push
	// или уведомления уже идут через него. Тогда встроенный канал не нужен.
	const distributorPresent = $derived(
		pushServerState?.distributorInstalled === true ||
			pushServerState?.installed === true ||
			pushServerState?.selected === true ||
			pushEnabled
	);

	// --- установка Wynd Push ---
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
			if (next.state === 'ready' && !installApplying) {
				installApplying = true;
				next = await androidPushInstallApply();
			}
			installState = next;
			if (next.state === 'success') {
				stopInstallPolling();
				installApplying = false;
				await refreshPushServers();
				await enableAfterInstall();
				return;
			}
			if (next.state === 'error') {
				installApplying = false;
				if (next.error === 'incomplete') {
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

	// --- чтение состояния ---
	async function loadPushServers() {
		if (!nativePush) return;
		try {
			pushServerState = await androidPushServers();
		} catch {
			pushServerState = null;
		}
		try {
			pushCurrentServer = await androidPushCurrentServer(interfaceOrigin);
		} catch {
			pushCurrentServer = null;
		}
	}

	async function refreshPushServers() {
		if (!nativePush) return;
		await loadPushServers();
		await loadPushOptions();
	}

	async function refreshPushState() {
		await refreshPushServers();
		if (pushBusy) return;
		const hasRegistration = await androidPushHasRegistration();
		const unset = isPushServerUnset(pushServerState);
		pushEnabled = hasRegistration && !unset;
		pushMissing = !hasRegistration;
		pushServerUnsetNotice = unset && hasRegistration;
	}

	async function loadPushOptions() {
		const sessions = await loadSessions();
		const addresses = new Set<string>();
		if (pushServer) addresses.add(pushServer);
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
		if (pushCurrentServer) addresses.add(pushCurrentServer);
		pushOptions = [...addresses];
	}

	async function switchPushServer(address: string): Promise<boolean> {
		if (!address || pushServerBusy) return false;
		pushServerBusy = true;
		pushServerError = '';
		try {
			const sessions = await loadSessions();
			const session = sessions.find((s) => s.origin === interfaceOrigin) ?? sessions[0];
			const result = await activateAndroidPushServer(address, session);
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
				await refreshPushServers();
				const activation = await activatePushServerIfNeeded();
				pushAwaitingAddress = activation;
				if (!activation && status.sync && !status.sync.anyRegistered) {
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

	async function activatePushServerIfNeeded(): Promise<boolean> {
		const address = pushServerToActivate(pushServer, pushServerState);
		if (!address || pushServerBusy) return false;
		return switchPushServer(address);
	}

	async function loadPushStatus() {
		if (!nativePush) return;
		try {
			const status = await androidPushStatus();
			if (!status.enabled || !status.allowed) return;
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

	async function loadInterfaceCard() {
		if (!interfaceOrigin) return;
		try {
			const cached = await loadServerCardCached(interfaceOrigin);
			if (cached.info) pushServer = cached.info.push_server || '';
		} catch {
			/* снимка нет — адрес придёт с сервера позже */
		}
	}

	async function refreshInterfaceCard() {
		if (!interfaceOrigin) return;
		try {
			const card = await loadServerCard(interfaceOrigin);
			pushServer = card.info?.push_server || '';
		} catch {
			/* сервер не отвечает — остаётся снимок */
		}
	}

	onMount(() => {
		if (!nativePush) {
			void goto('/settings/app', { replaceState: true });
			return;
		}
		window.addEventListener('wynd:android-push', onPushChanged);
		void (async () => {
			await loadInterfaceCard().catch(() => {});
			await Promise.allSettled([
				loadPushStatus(),
				loadPushServers(),
				androidBuiltinStatus()
					.then((status) => (builtin = status))
					.catch(() => (builtin = null))
			]);
			if (distributorPresent && builtin && builtin.mode !== 'off') {
				try {
					builtin = await setAndroidBuiltinMode('off');
				} catch {
					/* состояние покажет подсказку при следующем входе */
				}
			}
			await refreshInstallState().catch(() => {});
			// Варианты адресов для смены сервера: без них строка «Сервер
			// уведомлений» некликабельна (нет шеврона и листа выбора).
			await loadPushOptions().catch(() => {});
			firstFrame = true;
			void refreshInterfaceCard();
		})();
	});

	/**
	 * Один переключатель на экране: при доставщике включает UP-канал, без
	 * доставщика — встроенный (pull). Выключение гасит и то, и другое.
	 */
	async function toggleNotifications(value: boolean) {
		if (distributorPresent) {
			await togglePush(value);
			return;
		}
		await setBuiltinMode(value ? 'pull' : 'off');
	}

	async function resumePushEnable() {
		if (pushBusy) return;
		pushBusy = true;
		try {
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
		// Вернулись из системных настроек батареи — состояние могло измениться.
		void androidBuiltinStatus()
			.then((status) => (builtin = status))
			.catch(() => {});
		if (pushAwaitingAddress) void resumePushEnable();
	};
	onDestroy(() => {
		window.removeEventListener('wynd:android-push', onPushChanged);
		stopInstallPolling();
	});
</script>

<FormLayout shell app title="Уведомления" onback={closePanel}>
	{#if !firstFrame}
		<Loading compact />
	{:else}
		{@const builtinOn = builtin !== null && builtin.mode !== 'off'}
		{@const notificationsOn = distributorPresent ? pushEnabled : builtinOn}
		<SettingsRow
			title="Уведомления на этом телефоне"
			subtitle={notificationsOn
				? distributorPresent
					? `включено · ${delivererName}`
					: 'включено · встроенные'
				: undefined}
		>
			{#snippet control()}
				<Switch
					checked={notificationsOn}
					disabled={pushBusy || builtinBusy || (!distributorPresent && !builtinOn)}
					label="Уведомления на этом телефоне"
					onchange={(value) => void toggleNotifications(value)}
				/>
			{/snippet}
		</SettingsRow>
		{#if notificationsOn}
			{#if distributorPresent}
				{#if pushDistributorMissing}
					<Hint class="mt-8">
						В этой версии приложения нет пуш-уведомлений через сервисы Google — их доставляет
						отдельная программа. Подойдёт <a class="under" href={PUSH_RELEASES_PAGE}>Wynd Push</a>
						или любое приложение из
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
			{:else}
				<ChipGroup class="mt-8">
					<Chip
						selected={builtin?.mode === 'pull'}
						disabled={builtinBusy}
						onclick={() => void setBuiltinMode('pull')}>Экономно</Chip
					>
					<Chip
						selected={builtin?.mode === 'fgs'}
						disabled={builtinBusy}
						onclick={() => void setBuiltinMode('fgs')}>Мгновенно</Chip
					>
				</ChipGroup>
				<Hint class="mt-8">
					Экономно: уведомления приходят с задержкой до 15 минут, без постоянной строки Wynd в
					шторке.
				</Hint>
				<Hint>
					Мгновенно: уведомления приходят сразу, в шторке постоянно висит строка «Wynd следит за
					уведомлениями». Больше расходует батарею.
				</Hint>
				{#if builtin?.batteryUnrestricted === false}
					<!-- Важное, не тихое: без исключения из оптимизации уведомления
					     могут не приходить вовсе — рамка, а не подсказка. Ссылка внутри
					     текста: у DangerNote без title ветка action не рисуется. -->
					<DangerNote class="mt-16" label="Телефон ограничивает работу Wynd в фоне">
						Уведомления могут не приходить. Разрешите работу без ограничений.
						<div class="mt-8">
							<TextButton variant="link" onclick={() => void openBatterySettings()}
								>Открыть настройки батареи</TextButton
							>
						</div>
					</DangerNote>
				{/if}
				{#if builtinError}<Hint class="mt-8">{builtinError}</Hint>{/if}
			{/if}
		{:else if !distributorPresent}
			<Hint class="mt-8">Приложение для доставки уведомлений на телефоне не установлено.</Hint>
			<div class="flex flex-top justify-center gap-10 mt-8">
				<Button class="compact" onclick={() => void startInstall()}>Установить Wynd Push</Button>
				<Button class="compact" variant="ghost" onclick={() => void setBuiltinMode('pull')}
					>Использовать встроенные</Button
				>
			</div>
			<Hint class="mt-8">
				Или выберите другого доставщика из
				<a class="under" href="https://unifiedpush.org/users/distributors/">списка</a>.
			</Hint>
			{#if installUiState !== 'install'}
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
				</div>
			{/if}
		{/if}
	{/if}
	{#if pushServerError}<Hint class="mt-8">{pushServerError}</Hint>{/if}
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
</FormLayout>
