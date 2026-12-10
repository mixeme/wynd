<script lang="ts">
	import { closePanel } from '$lib/navigation/up';
	import { goto } from '$app/navigation';
	import { androidInterfacesAvailable } from '$lib/android/interfaces';
	import { androidPushAvailable } from '$lib/android/push';
	import { androidSecretsAvailable } from '$lib/android/secrets';
	import NumberField from '$ui/forms/NumberField.svelte';
	import { onMount } from 'svelte';
	import { androidUpdate, setAndroidImmediate } from '$lib/android/update.svelte';
	import Chip from '$ui/forms/Chip.svelte';
	import ChipGroup from '$ui/forms/ChipGroup.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import Meter from '$ui/forms/Meter.svelte';
	import SectionLabel from '$ui/data/SectionLabel.svelte';
	import ServerRow from '$ui/data/ServerRow.svelte';
	import SettingsRow from '$ui/data/SettingsRow.svelte';
	import Switch from '$ui/forms/Switch.svelte';
	import Button from '$ui/forms/Button.svelte';
	import FieldDisplay from '$ui/forms/FieldDisplay.svelte';
	import FormLayout from '$lib/layouts/FormLayout.svelte';
	import Loading from '$ui/Loading.svelte';
	import { authErrorHint } from '$lib/auth/auth';
	import { formatBytes } from '$lib/format/bytes';
	import {
		clearMediaStore,
		getAppSettings,
		mediaStoreBytes,
		snapshotStoreBytes,
		type Theme
	} from '$lib/idb/db';
	import { getMediaCacheLimit, setMediaCacheLimit } from '$lib/media/objectUrl';
	import { autostartBridge } from '$lib/desktop/autostart';
	import { openDesktopBackups } from '$lib/desktop/servers';
	import {
		downloadConfig,
		chooseDownloadFolder,
		openDownloadFolder,
		saveDownloadConfig
	} from '$lib/desktop/downloads';
	import { desktopBridge } from '$lib/desktop/bridge';
	import { interfaceWidth, setInterfaceWidth } from '$lib/session/interfaceWidth.svelte';
	import { splitLayout } from '$lib/session/layout.svelte';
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
	// C213, план 82: ширина интерфейса на широком экране — во всех клиентах.
	// Умолчание — растянуть на всё окно; выключенный переключатель оставляет
	// принятый вид плана 76 (каркас 1060 по центру, панель 720).
	const stretch = $derived(interfaceWidth() === 'stretch');
	// В Android интерфейс всегда вшитый (план 83); настольное окно тоже
	// (план 66, ф9). Сервер — источник данных.
	const androidInterfaces = androidInterfacesAvailable();
	const sharedEntries = androidSecretsAvailable();
	const embeddedUI = $derived(desktop?.embedded === true || androidInterfaces);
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
	// Папка загрузок окна (план 84): куда сохраняется скачанное из Wynd.
	let downloadFolder = $state('');
	let downloadAsk = $state(false);
	let downloadError = $state('');

	async function loadDownloads() {
		if (!desktop) return;
		try {
			const cfg = await downloadConfig();
			downloadFolder = cfg.folder;
			downloadAsk = cfg.ask;
		} catch {
			/* старая оболочка без папки загрузок — строки нет */
		}
	}

	async function pickDownloadFolder() {
		downloadError = '';
		try {
			const path = await chooseDownloadFolder();
			if (!path) return;
			const cfg = await saveDownloadConfig({ folder: path, ask: downloadAsk });
			downloadFolder = cfg.folder;
		} catch {
			downloadError = 'Не получилось выбрать папку.';
		}
	}

	async function revealDownloadFolder() {
		downloadError = '';
		try {
			await openDownloadFolder();
		} catch {
			downloadError = 'Папка ещё не выбрана.';
		}
	}

	async function saveDownloadAsk(value: boolean) {
		downloadAsk = value;
		downloadError = '';
		try {
			await saveDownloadConfig({ folder: downloadFolder, ask: value });
		} catch {
			downloadAsk = !value;
			downloadError = 'Не получилось сохранить настройку.';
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

	/**
	 * Снимок сервера — сразу и без сети: имя и адрес push-сервера нужны
	 * вариантам адресов. Свежий ответ придёт уже после первого кадра.
	 */
	async function loadInterfaceCard() {
		if (!interfaceOrigin) return;
		const cached = await loadServerCardCached(interfaceOrigin);
		if (cached.info) {
			interfaceName = cached.info.name || displayHost(interfaceOrigin);
		}
	}

	/** Свежая карточка: меняется только текст, число строк от сети не зависит. */
	async function refreshInterfaceCard() {
		if (!interfaceOrigin) return;
		const card = await loadServerCard(interfaceOrigin);
		interfaceName = card.info?.name || displayHost(interfaceOrigin);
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
		void (async () => {
			await loadInterfaceCard().catch(() => {});
			await refreshInterfaceCard().catch(() => {});
			await Promise.allSettled([
				refreshCache(),
				loadAutostart(),
				loadLocalSettings(),
				loadDownloads(),
				loadAccountPrefs()
			]);
			firstFrame = true;
		})();
	});

	/**
	 * Возврат из подтверждения адреса (C203): если подписка появилась —
	 * доводим регистрацию на серверах и включаем; если подтверждение
	 * отменили — не повторяем регистрацию (иначе доставщик открыл бы
	 * подтверждение снова), а показываем утверждённое состояние «подписки нет».
	 */
</script>

<FormLayout shell app title="Приложение" onback={closePanel}>
	{#if !firstFrame}
		<!-- Пока не прочитано то, от чего зависит число строк, тело не рисуем:
		     иначе «0 Б» и адрес сменяются на месте и строки ниже уезжают. -->
		<Loading compact />
	{:else}
		{#if interfaceOrigin || splitLayout()}
			<SectionLabel>Интерфейс</SectionLabel>
			{#if interfaceOrigin}
				<ServerRow
					name={embeddedUI ? 'Встроенный' : interfaceName}
					subtitle={embeddedUI ? 'Интерфейс приложения' : displayHost(interfaceOrigin)}
					detail="Сейчас открывает интерфейс"
					card
					top={0}
				/>
				{#if !desktop}
					<SettingsRow
						title="Сменить сервер данных"
						subtitle={sharedEntries
							? 'Входы и круги останутся доступны'
							: 'Входы и круги останутся на своих серверах'}
						onclick={() => {
							void goto('/settings/app/interface');
						}}
					/>
				{/if}
			{/if}
			{#if splitLayout()}
				<SettingsRow
					title="Интерфейс на всю ширину"
					subtitle="Выключите — содержимое встанет читаемой колонкой по центру."
				>
					{#snippet control()}
						<Switch
							checked={stretch}
							label="Интерфейс на всю ширину"
							onchange={(value) => void setInterfaceWidth(value ? 'stretch' : 'readable')}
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
			<SectionLabel>Загрузки</SectionLabel>
			<Hint class="mt-8 mb-8"
				>Сюда сохраняется всё, что вы скачиваете из Wynd: архивы, вложения, фото.</Hint
			>
			<!-- Строка пути: поле на остаток ширины (.fill .m-0 снимает отступ
			     поля, чтобы оно стыковалось с кнопками без пустоты), кнопки
			     компактные по центру строки; .m-8-16-0 даёт отступы от края. -->
			<div class="flex stretch gap-10 m-8-16-0">
				<FieldDisplay mono value={downloadFolder} class="fill m-0" />
				<div class="flex-fix flex stretch">
					<Button
						variant="ghost"
						class="compact m-0 nowrap flex-mid justify-center"
						onclick={() => void revealDownloadFolder()}>Открыть</Button
					>
				</div>
				<div class="flex-fix flex stretch">
					<Button
						variant="ghost"
						class="compact m-0 nowrap flex-mid justify-center"
						onclick={() => void pickDownloadFolder()}>Выбрать…</Button
					>
				</div>
			</div>
			<SettingsRow
				title="Спрашивать, куда сохранять"
				subtitle="Каждый раз открывать диалог сохранения."
			>
				{#snippet control()}
					<Switch
						checked={downloadAsk}
						label="Спрашивать, куда сохранять"
						onchange={(value) => void saveDownloadAsk(value)}
					/>
				{/snippet}
			</SettingsRow>
			{#if downloadError}<Hint class="mt-8">{downloadError}</Hint>{/if}
			<SectionLabel>Копии</SectionLabel>
			<SettingsRow
				class="pt-2"
				title="Копии по расписанию"
				subtitle="Архивы кругов в папку на этом компьютере"
				onclick={openDesktopBackups}
			/>
		{/if}

		{#if nativePush}
			<SettingsRow
				title="Уведомления"
				subtitle="на этом телефоне"
				onclick={() => goto('/settings/app/notify')}
			/>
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
	{/if}
</FormLayout>
