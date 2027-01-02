<script lang="ts">
	import { onMount } from 'svelte';
	import { installDesktopContextMenu } from './contextmenu';
	import FilePicker from '$ui/forms/FilePicker.svelte';
	import { decodeQrFromFile, inviteLinkTarget, loginLinkTarget } from '$lib/auth/links';
	import { appVersion } from '$lib/appinfo';
	import { isServerOutdated } from '$lib/instance/serverVersion';
	import TitleBar from '$ui/workshop/TitleBar.svelte';
	import BackBar from '$ui/chrome/BackBar.svelte';
	import Logo from '$ui/Logo.svelte';
	import ScreenTitle from '$ui/forms/ScreenTitle.svelte';
	import Label from '$ui/forms/Label.svelte';
	import Input from '$ui/forms/Input.svelte';
	import Button from '$ui/forms/Button.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import TextButton from '$ui/forms/TextButton.svelte';
	import ServerRow from '$ui/data/ServerRow.svelte';
import ServerPlate from '$ui/data/ServerPlate.svelte';
	import Chip from '$ui/forms/Chip.svelte';
	import ChipGroup from '$ui/forms/ChipGroup.svelte';
	import FieldDisplay from '$ui/forms/FieldDisplay.svelte';
	import Switch from '$ui/forms/Switch.svelte';
	import SettingsRow from '$ui/data/SettingsRow.svelte';
	import UpdateBar from '$ui/chrome/UpdateBar.svelte';
	import {
		applySelfUpdate,
		checkCurrent,
		checkSelfUpdate,
		checkServer,
		closeWindow,
		currentServer,
		currentVersion,
		forgetSelected,
		chooseBackupFolder,
		getBackupConfig,
		notifyWindow,
		onInviteLink,
		onUpdateAvailable,
		openBackupFolder,
		saveBackupConfig,
		openingReleases,
		runtime,
		selfUpdateProgress,
		takePendingInvite,
		type CheckResult,
		type InviteLink,
		type Update
	} from './api';

	const rt = runtime();
	let version = $state('');
	let update = $state<Update | null>(null);
	let updateHidden = $state(false);
	// Версия, которую человек скрыл кнопкой «Позже»: ту же больше не навязываем,
	// а следующий номер снова показывает полосу. Живёт до перезапуска окна.
	let hiddenUpdateVersion = $state('');
	let updateBusy = $state(false);
	let updateBad = $state(false);
	let updateError = $state('');
	// Ход скачивания обновления, пока идёт установка.
	let updateProgress = $state({ done: 0, total: 0 });
	let progressTimer: ReturnType<typeof setInterval> | undefined;
	let maximised = $state(false);
	let address = $state('');
	// Текст ошибок, кроме адреса: чтение QR. Отказ адреса несёт плашка,
	// без подсказки под ней (10.12).
	let error = $state('');
	let checking = $state(false);
	// Проверенный адрес (предложение единого входа): плашка над полем, два
	// шага — как на принятом стартовом экране Android (03.12). «Дальше»
	// только когда плашка стоит.
	let preview = $state<CheckResult | null>(null);
	// Старый сервер (версия ниже интерфейса клиента) предупреждает, но не
	// запирает: кнопка остаётся «Дальше» (решение владельца 31.12, C123/§34).
	const previewOutdated = $derived(preview ? isServerOutdated(preview.version, appVersion) : false);
	// Адрес проверен и не ответил: плашка «Сервер не отвечает».
	let failed = $state(false);
	// Почта из ссылки подключения, если адрес пришёл «/?email=…» (план 72).
	let pendingEmail = $state('');
	// Путь приглашения, если в поле вставили ссылку-приглашение (вариант A).
	let pendingPath = $state('');
	// Фото с QR-кодом подключения (план 72): разбор и вход с подставленной почтой.
	let qrPicker = $state<FilePicker>();
	let server = $state<CheckResult | null>(null);
	let unavailable = $state(false);
	let loaded = $state(false);
	// Мок-стенд кадров задаёт адрес рамки сам; в настоящем окне его нет.
	const forcedIframePath = (globalThis as unknown as { __wyndIframePath?: string }).__wyndIframePath;
	// Интерфейс всегда вшитый: рамка просит клиент из exe явной меткой, чтобы
	// источник не зависел от заголовка запроса. Страниц сервера в окне нет.
	let iframePath = $state(forcedIframePath ?? '/?wynd=embedded');

	// Копии по расписанию (план 66, функция 7): экран оболочки. Настройки и
	// сборку ведёт Go, пока приложение запущено; здесь — форма.
	let backups = $state((globalThis as unknown as { __wyndBackups?: boolean }).__wyndBackups === true);
	let backupsOn = $state(false);
	let backupFolder = $state('');
	let backupSchedule = $state<'daily' | 'weekly' | 'monthly' | 'custom'>('daily');
	let backupDays = $state('3');
	let keepMode = $state<'count' | 'days'>('count');
	let backupKeep = $state('10');
	let backupError = $state('');
	let backupBusy = $state(false);
	let backupSaved = $state(false);
	let lastBackup = $state('');
	const keepHint = $derived(
		keepMode === 'count'
			? `Старые копии в этой папке удаляются сами: по каждому кругу остаются последние ${backupKeep || '0'}.`
			: `Старые копии в этой папке удаляются сами: по каждому кругу остаются копии не старше ${backupKeep || '0'} дней.`
	);

	function plural(n: number, forms: [string, string, string]): string {
		const mod10 = n % 10;
		const mod100 = n % 100;
		if (mod10 === 1 && mod100 !== 11) return forms[0];
		if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1];
		return forms[2];
	}

	function formatLast(cfg: { last_at?: string; last_circles?: number }): string {
		if (!cfg.last_at) return 'копий ещё не было';
		const at = new Date(cfg.last_at);
		if (Number.isNaN(at.getTime())) return 'копий ещё не было';
		const now = new Date();
		const sameDay =
			at.getFullYear() === now.getFullYear() &&
			at.getMonth() === now.getMonth() &&
			at.getDate() === now.getDate();
		const day = sameDay
			? 'сегодня'
			: at.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
		const time = at.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
		const count = cfg.last_circles ?? 0;
		return `${day}, ${time} — ${count} ${plural(count, ['копия', 'копии', 'копий'])}`;
	}

	async function loadBackups() {
		backupError = '';
		const cfg = await getBackupConfig();
		backupsOn = cfg.enabled;
		backupFolder = cfg.folder;
		backupSchedule = cfg.schedule;
		backupDays = String(cfg.custom_days || 3);
		keepMode = cfg.keep_mode;
		backupKeep = String(cfg.keep);
		lastBackup = formatLast(cfg);
	}

	async function pickBackupFolder() {
		try {
			const path = await chooseBackupFolder();
			if (path) backupFolder = path;
		} catch {
			backupError = 'Не получилось открыть выбор папки.';
		}
	}

	async function revealBackupFolder() {
		try {
			await openBackupFolder();
		} catch {
			backupError = 'Папка ещё не выбрана.';
		}
	}

	async function saveBackups() {
		if (backupBusy) return;
		backupBusy = true;
		backupError = '';
		backupSaved = false;
		try {
			const cfg = await saveBackupConfig({
				enabled: backupsOn,
				folder: backupFolder,
				schedule: backupSchedule,
				custom_days: Number(backupDays) || 0,
				keep_mode: keepMode,
				keep: Number(backupKeep) || 0
			});
			lastBackup = formatLast(cfg);
			backupSaved = true;
		} catch (err) {
			backupError = err instanceof Error ? err.message : 'Не получилось сохранить настройки.';
		} finally {
			backupBusy = false;
		}
	}

	onMount(async () => {
		try {
			const saved = await currentServer();
			if (saved) {
				if (!forcedIframePath) {
					iframePath = '/?wynd=embedded';
				}
				try {
					server = await checkCurrent();
				} catch {
					server = saved;
					unavailable = true;
				}
			}
		} finally {
			loaded = true;
		}
		// Приглашение из схемы wynd: (план 66, функция 4): живое событие и
		// отложенный адрес, ушедший до загрузки оболочки.
		onInviteLink(openInvite);
		const pending = await takePendingInvite().catch(() => null);
		if (pending) await openInvite(pending);
		if (backups) await loadBackups();
		void syncMaximised();
	});

	onMount(() => {
		void currentVersion()
			.then((v) => (version = v))
			.catch(() => undefined);
		void checkSelfUpdate()
			.then((u) => {
				if (u?.available) showUpdate(u);
			})
			.catch(() => undefined);
	});

	// Фоновая проверка Go (каждые 6 часов) сообщает о версии событием: без
	// него полоса не появлялась до перезапуска окна — уведомление человек
	// видел, а открытое окно показывало прежний интерфейс без полосы.
	onMount(() => installDesktopContextMenu());

	// showUpdate — поставить найденную версию на полосу. Скрытую «Позже»
	// версию повторно не показываем, новый номер — показываем.
	function showUpdate(found: Update) {
		if (!found.version || found.version === hiddenUpdateVersion) return;
		update = found;
		updateHidden = false;
		updateBad = false;
		updateError = '';
	}

	onMount(() => {
		function openFromClient(event: MessageEvent) {
			if (event.origin !== window.location.origin) return;
			// Первый запуск: с экрана входа (почта) назад к вводу адреса сервера
			// (план 50, находка владельца 20.11). Адрес остаётся в поле — его
			// можно поправить.
			if (event.data?.type === 'wynd:return-to-address') {
				returnToAddress(typeof event.data.origin === 'string' ? event.data.origin : '');
			}
			// Копии по расписанию (план 66, функция 7): строка «Настройки →
			// Приложение» в клиенте открывает экран оболочки.
			if (event.data?.type === 'wynd:open-backups') {
				backups = true;
				void loadBackups();
				return;
			}
			// Ручная проверка из «Настроек» (план 77): клиент уже спросил
			// main.App.CheckSelfUpdate и присылает найденный выпуск. Полоса
			// обновления должна появиться, даже если её скрыли кнопкой «Позже».
			if (event.data?.type === 'wynd:show-update') {
				const found = event.data.update as Partial<Update> | undefined;
				if (found?.available === true && typeof found.version === 'string' && found.version) {
					hiddenUpdateVersion = '';
					showUpdate(found as Update);
				}
				return;
			}
			// «Обновить до X» из «Настроек»: ставим последний найденный выпуск;
			// полосу показываем, даже если её скрыли кнопкой «Позже».
			if (event.data?.type === 'wynd:apply-update') {
				if (update) {
					updateHidden = false;
					void applyUpdate();
				}
				return;
			}
			// Живой сигнал уведомления от клиента (план 66): мост гасит его,
			// когда интерфейс на виду. Заголовок обязателен — без него toast
			// теряет смысл.
			if (event.data?.type === 'wynd:notify') {
				const title = typeof event.data.title === 'string' ? event.data.title : '';
				const body = typeof event.data.body === 'string' ? event.data.body : '';
				if (title) void notifyWindow(title, body).catch(() => undefined);
				return;
			}
		}
		window.addEventListener('message', openFromClient);
		return () => window.removeEventListener('message', openFromClient);
	});

	function returnToAddress(current: string) {
		server = null;
		unavailable = false;
		error = '';
		checking = false;
		address = current.replace(/^https?:\/\//, '');
	}

	async function syncMaximised() {
		maximised = (await rt?.WindowIsMaximised().catch(() => false)) ?? false;
	}

	// Пока идёт установка, спрашиваем у оболочки, сколько уже скачано: окно не
	// молчит на многомегабайтном файле (C153: «Обновляем…» без конца).
	function watchProgress(on: boolean) {
		if (progressTimer) {
			clearInterval(progressTimer);
			progressTimer = undefined;
		}
		if (!on) return;
		updateProgress = { done: 0, total: 0 };
		progressTimer = setInterval(() => {
			void selfUpdateProgress()
				.then((p) => (updateProgress = p))
				.catch(() => undefined);
		}, 300);
	}

	async function applyUpdate() {
		if (updateBusy) return;
		updateBusy = true;
		updateBad = false;
		updateError = '';
		watchProgress(true);
		try {
			const res = await applySelfUpdate();
			if (res === 'signature') updateBad = true;
			else if (res) updateError = res;
		} finally {
			watchProgress(false);
			updateBusy = false;
		}
	}

	async function submit() {
		if (!address.trim() || checking) return;
		// Два шага, как на принятом стартовом экране Android (03.12): первое
		// нажатие проверяет адрес и ставит плашку, второе при готовой плашке
		// открывает вход. «Дальше» без проверки не открывает.
		if (preview) {
			server = preview;
			if (pendingPath) {
				iframePath = embedPath(pendingPath);
			} else {
				iframePath = interfacePath(pendingEmail ? `email=${encodeURIComponent(pendingEmail)}` : '');
			}
			return;
		}
		checking = true;
		error = '';
		// Ссылку подключения или приглашение можно вставить прямо в поле
		// (план 72, вариант A единого входа): адрес и путь из неё, адрес
		// вводить не надо.
		const invite = inviteLinkTarget(address);
		const pasted = invite ? null : loginLinkTarget(address);
		pendingEmail = pasted?.email ?? '';
		pendingPath = invite?.path ?? '';
		try {
			preview = await checkServer(invite ? invite.origin : pasted ? pasted.origin : address.trim());
			failed = false;
		} catch {
			// Причина не различается: опечатка, нет сети, выключенный сервер и
			// чужой сайт выглядят одинаково (ПК4). Состояние несёт плашка,
			// текста под ней нет (10.12).
			failed = true;
			preview = null;
		} finally {
			checking = false;
		}
	}

	// Правка адреса сбрасывает ответ: плашка устарела, «Дальше» снова
	// «Проверить» (то же, что resetCheck на стартовом экране Android).
	function resetWelcome() {
		error = '';
		failed = false;
		preview = null;
		pendingEmail = '';
		pendingPath = '';
	}

	// Адрес корня интерфейса с явной меткой источника: рамка не должна
	// угадывать источник по заголовку запроса.
	function interfacePath(query = ''): string {
		return embedPath(query ? `/?${query}` : '/');
	}

	// Вставляет метку источника в путь, уже содержащий запрос.
	function embedPath(path: string): string {
		const sep = path.includes('?') ? '&' : '?';
		return `${path}${sep}wynd=embedded`;
	}

	async function readQrPhoto(file: File) {
		error = '';
		failed = false;
		preview = null;
		let value = '';
		try {
			value = await decodeQrFromFile(file);
		} catch {
			error = 'Не удалось прочитать код — попробуйте другое фото';
			return;
		}
		// Ссылка подключения (план 72): адрес и почта одним кодом — проверка
		// и открытие одним действием, как скан на Android.
		const link = loginLinkTarget(value);
		checking = true;
		try {
			server = await checkServer(link ? link.origin : value.trim());
			unavailable = false;
			iframePath = interfacePath(link ? `email=${encodeURIComponent(link.email)}` : '');
		} catch {
			failed = true;
		} finally {
			checking = false;
		}
	}

	async function retry() {
		if (checking) return;
		checking = true;
		try {
			server = await checkCurrent();
			unavailable = false;
		} catch {
			unavailable = true;
		} finally {
			checking = false;
		}
	}

	async function another() {
		await forgetSelected().catch(() => undefined);
		server = null;
		unavailable = false;
		address = '';
		error = '';
	}

	// Приглашение из браузера (план 66, функция 4): человек нажал
	// «Открыть в приложении» на странице приглашения. Свой сервер — прямо
	// на экран приглашения; чужой — интерфейс переключается на приглашённый
	// сервер (проверка адреса та же, что при запуске); отказ проверки —
	// экран адреса с этим адресом и словами об отказе: поправить связь или
	// повторить проверку можно тут же.
	async function openInvite(link: InviteLink) {
		try {
			if (server && server.origin === link.origin) {
				unavailable = false;
				iframePath = link.path;
				return;
			}
			server = await checkServer(link.origin);
			unavailable = false;
			iframePath = link.path;
		} catch {
			address = link.origin;
			checking = false;
			error = 'Сервер приглашения не отвечает. Проверьте связь и попробуйте ещё раз.';
		}
	}
</script>

<svelte:window onresize={() => void syncMaximised()} />

<div class="desk-win" class:maximised>
	<TitleBar
		title={`Wynd Настольный${version ? ` [${version}]` : ''}`}
		{maximised}
		nativeSnapLayouts
		onminimise={() => rt?.WindowMinimise()}
		ontoggle={() => {
			rt?.WindowToggleMaximise();
			void syncMaximised();
		}}
		onclose={() => void closeWindow()}
	/>
	{#if update && !updateHidden}
		<!-- Полоса обновления поверх интерфейса: страница остаётся во всю
		     высоту, полоса занимает верхнюю часть, пока её не скроют. -->
		<div class="desk-update desk-update-bar">
			<UpdateBar
				class="desk-update-inner"
				head={`Вышла версия ${update.version}`}
				bad={updateBad}
				error={updateError}
				busy={updateBusy}
				done={updateProgress.done}
				total={updateProgress.total}
				attestation={!!update.attestation}
				onapply={() => void applyUpdate()}
				onhide={() => {
					updateHidden = true;
					hiddenUpdateVersion = update?.version ?? '';
				}}
				onreleases={() => void openingReleases()}
			/>
		</div>
	{/if}
	{#if !loaded}
		<!-- Первое чтение списка серверов: окно ещё не решает, что показать. -->
	{:else if backups}
		<!-- Кадр: копии по расписанию (план 66, функция 7). -->
		<div class="page-host">
			<div class="settings-page">
				<BackBar title="Копии по расписанию" onback={() => (backups = false)} />
				<div class="settings-body">
					<SettingsRow title="Сохранять копии по расписанию">
						{#snippet control()}
							<Switch bind:checked={backupsOn} label="Сохранять копии по расписанию" />
						{/snippet}
					</SettingsRow>
					<Hint>
						Каждый круг сохраняется отдельным ZIP-архивом в выбранную папку — как «Скачать
						архив», только сам.
					</Hint>

					{#if backupsOn}
						<Label>Папка</Label>
						<div class="backup-row">
							<FieldDisplay mono value={backupFolder} />
							<Button variant="ghost" onclick={() => void revealBackupFolder()}>Открыть</Button>
							<Button variant="ghost" onclick={() => void pickBackupFolder()}>Выбрать…</Button>
						</div>

						<Label>Как часто</Label>
						<ChipGroup>
							<Chip selected={backupSchedule === 'daily'} onclick={() => (backupSchedule = 'daily')}>
								Каждый день
							</Chip>
							<Chip selected={backupSchedule === 'weekly'} onclick={() => (backupSchedule = 'weekly')}>
								Каждую неделю
							</Chip>
							<Chip selected={backupSchedule === 'monthly'} onclick={() => (backupSchedule = 'monthly')}>
								Каждый месяц
							</Chip>
							<Chip selected={backupSchedule === 'custom'} onclick={() => (backupSchedule = 'custom')}>
								Свой интервал
							</Chip>
						</ChipGroup>
						{#if backupSchedule === 'custom'}
							<Label>Свой интервал</Label>
							<div class="backup-row">
								<Hint>каждые</Hint>
								<Input small bind:value={backupDays} aria-label="Интервал, дней" />
								<Hint>дней</Hint>
							</div>
						{/if}
						<Hint>Копия собирается при запущенном приложении — окно можно закрыть.</Hint>

						<Label>Хранить копии</Label>
						<div class="backup-row">
							<Input
								small
								style="max-width:96px"
								bind:value={backupKeep}
								aria-label="Сколько копий хранить"
							/>
							<ChipGroup>
								<Chip selected={keepMode === 'count'} onclick={() => (keepMode = 'count')}>
									последних
								</Chip>
								<Chip selected={keepMode === 'days'} onclick={() => (keepMode = 'days')}>
									дней
								</Chip>
							</ChipGroup>
						</div>
						<Hint>{keepHint}</Hint>
					{/if}

					<Label>Последняя копия</Label>
					<Hint>{lastBackup}</Hint>

					{#if backupError}
						<Hint class="mt-8">{backupError}</Hint>
					{/if}
					{#if backupSaved}
						<Hint class="mt-8">Настройки сохранены.</Hint>
					{/if}
					<Button loading={backupBusy} loadingLabel="Сохраняем…" onclick={() => void saveBackups()}>Сохранить</Button>
				</div>
			</div>
		</div>
	{:else if unavailable && server}
		<!-- ПК3: сервер уже выбран, сохранённого интерфейса нет. -->
		<div class="desk-content">
			<div class="welcome">
				<div class="welcome-logo"><Logo /></div>
				<ServerRow
					name={server.name}
					subtitle={server.origin.replace(/^https?:\/\//, '')}
					connection={checking ? 'checking' : 'unavailable'}
					card
				/>
				<Hint centered style="margin-top:14px"
					>Проверьте сеть. Если сеть есть — сервер выключен или переехал.</Hint
				>
				<Button
					style="margin-top:22px"
					stableHeight
					loading={checking}
					onclick={() => void retry()}
				>
					Повторить
				</Button>
				<Hint centered style="margin-top:26px"
					><TextButton onclick={() => void another()}>Другой сервер</TextButton></Hint
				>
			</div>
		</div>
	{:else if server}
		<!-- Интерфейс выбранного сервера. Он живёт в iframe, чтобы полоса
		     заголовка и рамка окна оставались нашими; запросы идут через
		     Go-прокси (internal/desktop.Proxy). -->
		{#key server.origin}
			<div class="server-host">
				<iframe src={iframePath} title={server.name}></iframe>
			</div>
		{/key}
	{:else}
		<div class="desk-content">
			<div class="welcome">
				<!-- Логотип, как на веб-входе и в оффлайн-состоянии (10.12). -->
				<div class="welcome-logo"><Logo /></div>
				<ScreenTitle centered style="font-size:22px;line-height:1.3;margin:0 16px 8px"
					>Войти</ScreenTitle
				>
				<!-- Плашка ответа над полем — принятая основа 03.12, как на
				     стартовом экране Android. Место под плашку зарезервировано:
				     поле и кнопки не сдвигаются. Состояние несёт сама плашка,
				     текста ошибки под ней нет (10.12). -->
				<ServerPlate
					state={preview
						? previewOutdated
							? 'outdated'
							: 'ready'
						: checking
							? 'checking'
							: failed
								? 'unavailable'
								: 'empty'}
					name={preview ? preview.name : 'Сервер'}
					subtitle={preview ? preview.origin.replace(/^https?:\/\//, '') : address}
					detail={preview ? 'Сервер доступен' : undefined}
				>
					{#if error}
						<Hint>{error}</Hint>
					{:else if !address.trim()}
						<!-- Пустая плашка сервера — принятая в плане 88 заглушка (как на /join).
						     top={0}, как у карточек ответа здесь: слот и поля не двигаются. -->
						<ServerRow
							name="Сервер пока не указан"
							subtitle="Введите адрес или приглашение"
							detail="Название и режим входа появятся здесь"
							variant="placeholder-dashed"
							card
							top={0}
						/>
					{/if}
				</ServerPlate>
				<Label>Адрес сервера или приглашение</Label>
				<Input
					bind:value={address}
					placeholder="wynd.example.org"
					aria-label="Адрес сервера или приглашение"
					type="text"
					spellcheck={false}
					autocomplete="off"
					oninput={resetWelcome}
					onkeydown={(e: KeyboardEvent) => {
						if (e.key === 'Enter') void submit();
					}}
				/>
				<Button
					stableHeight
					disabled={!address.trim()}
					loading={checking}
					loadingLabel="Проверяем…"
					onclick={() => void submit()}
				>
					{preview ? 'Дальше' : 'Проверить'}
				</Button>
				<Button variant="ghost" onclick={() => qrPicker?.open()}>Фото с QR-кодом</Button>
				<Hint>Ссылку из QR-кода можно вставить прямо в поле.</Hint>
			</div>
		</div>
	{/if}
	<FilePicker bind:this={qrPicker} accept="image/*" onfiles={([file]) => void readQrPhoto(file)} />
</div>
