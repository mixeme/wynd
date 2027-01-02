<script lang="ts">
	import { tick } from 'svelte';
	import Button from '$ui/forms/Button.svelte';
	import Chip from '$ui/forms/Chip.svelte';
	import IconButton from '$ui/forms/IconButton.svelte';
	import Icon from '$ui/Icon.svelte';
	import Input from '$ui/forms/Input.svelte';
	import Label from '$ui/forms/Label.svelte';
	import TextButton from '$ui/forms/TextButton.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import Checkbox from '$ui/workshop/Checkbox.svelte';
	import CommandLog from '$ui/workshop/CommandLog.svelte';
	import CopyLine from '$ui/workshop/CopyLine.svelte';
	import FieldLine from '$ui/workshop/FieldLine.svelte';
	import FootBar from '$ui/workshop/FootBar.svelte';
	import MarkRow from '$ui/workshop/MarkRow.svelte';
	import MarkRows from '$ui/workshop/MarkRows.svelte';
	import Notice from '$ui/workshop/Notice.svelte';
	import Radio from '$ui/workshop/Radio.svelte';
	import RawSheet from '$ui/workshop/RawSheet.svelte';
	import Select from '$ui/workshop/Select.svelte';
	import StepList from '$ui/workshop/StepList.svelte';
	import type { ServerProfile, ProfileRequest, ProfileViewState, Finding } from './api';
	import { Panel } from './lib/panel.svelte';
	import { InstallDirectories } from './lib/install-directories.svelte';
	import { removeWarning } from './lib/rollback';
	import { day, dayTime, gb, mark } from './lib/display';

	const pushCacheOptions = [
		{ value: '0', label: 'Не хранить' },
		{ value: '1h', label: '1 ч' },
		{ value: '6h', label: '6 ч' },
		{ value: '12h', label: '12 ч' },
		{ value: '24h', label: '24 ч' },
		{ value: '72h', label: '3 дня' }
	];

	let {
		profile,
		profiles,
		active = true,
		request,
		reconnect = 0,
		onconsumed,
		onstate,
		onprofileschange,
		onedit,
		onforget,
		onaddtarget,
		onselect,
		onmoved
	}: {
		profile: ServerProfile;
		profiles: ServerProfile[];
		active?: boolean;
		request?: ProfileRequest;
		reconnect?: number;
		onconsumed: () => void;
		onstate: (s: ProfileViewState) => void;
		onprofileschange: () => Promise<void>;
		onedit: () => void;
		onforget: () => void;
		onaddtarget: () => void;
		onselect: (id: string) => void;
		onmoved: (id: string) => Promise<void>;
	} = $props();

	const host = $derived(profile.host);

	// Логика панели — в контроллере (план 60); здесь разметка и wiring.
	const p = new Panel({
		profile: () => profile,
		profiles: () => profiles,
		request: () => request,
		reconnect: () => reconnect,
		onconsumed: () => onconsumed(),
		onstate: (s) => onstate(s),
		onprofileschange: () => onprofileschange(),
		onselect: (id) => onselect(id),
		onmoved: (id) => onmoved(id)
	});
	const { api } = p;
	const directories = new InstallDirectories(api, (message) => {
		directories.close();
		p.connectionLost(message);
	});
	const installDirectoryID = $derived(`install-directory-${profile.id}`);
	const newFolderID = $derived(`new-folder-name-${profile.id}`);
	const directoryAvailable = $derived(active && p.screen === 'inspect' && !p.knownRoot && !p.st?.installed);

	$effect(() => {
		if (!directoryAvailable && (directories.selected || directories.opening)) directories.close();
	});

	async function closeDirectoryPicker() {
		directories.close();
		await tick();
		document.getElementById(installDirectoryID)?.focus({ preventScroll: true });
	}

	async function beginDirectoryCreation() {
		directories.beginCreation();
		await tick();
		document.getElementById(newFolderID)?.focus();
	}

	function chooseInstallDirectory() {
		if (!directories.selected?.canSelect) return;
		p.installRoot = directories.selected.path;
		void closeDirectoryPicker();
	}
</script>

{#snippet certStaleText(f: Finding)}
	<!-- Certbot Stale: что с сертификатом и что делать — видно и в пульте, и в осмотре. -->
	<div class="ins-dim ins-certstale">
		{f.text}{#if f.plan}&nbsp;— {f.plan}{/if}. {f.advice}
	</div>
	{#if p.certError}
		<div class="ins-dim" role="alert">{p.certError}</div>
	{/if}
{/snippet}
{#snippet certStaleButton(f: Finding)}
	<Button
		variant="ghost"
		loading={p.deletingCert === f.domain}
		loadingLabel="Убираем сертификат…"
		onclick={() => void p.attempt(() => p.deleteStaleCert(f.domain ?? ''))}
	>
		Убрать сертификат
	</Button>
{/snippet}
{#snippet removeBox(yes: string, site: string)}
	{#if p.externalMode}
		<!-- Кадр C70.8: удаление при внешнем прокси. Сертификат и настройка
		     сайта остаются на машине с веб-сервером — их человек убирает сам. -->
		<Notice tone="bad" title={`Убрать Wynd с ${profile.name || profile.host}?`}>
			<div class="ins-dim">
				{profile.name ? `${profile.name} · ${profile.host}` : profile.host}
			</div>
			<div class="ins-dim">
				Уберём контейнер Wynd и созданные Мастерской правила доступа к порту 7676.
			</div>
			<Checkbox bind:checked={p.dropData}>
				Удалить данные Wynd — записи, фотографии, учётные записи
			</Checkbox>
			<div class="ins-dim">
				Без галочки данные в каталоге {p.actualRoot} останутся. Поставите Wynd снова — всё
				будет на месте.
			</div>
			<div class="ins-dim">
				Настройки сайта и сертификат останутся на машине с веб-сервером ({p.proxyAddr}).
				Уберите их самостоятельно.
			</div>
			<div class="ins-dim">
				До изменения настроек веб-сервера сайт может показывать ошибку.
			</div>
			{#if p.rollbackError}
				<div class="ins-dim" role="alert">{p.rollbackError}</div>
				<TextButton class="link under" onclick={() => (p.showLog = !p.showLog)}
					>подробности</TextButton
				>
			{/if}
			<FootBar>
				<Button
					variant="colored"
					loading={p.rolling}
					loadingLabel="Убираем Wynd…"
					onclick={() => void p.attempt(() => p.rollback())}
					>Убрать Wynd — только в приложении</Button
				>
				<Button variant="ghost" disabled={p.rolling} onclick={() => (p.askRollback = false)}
					>Отмена</Button
				>
			</FootBar>
		</Notice>
	{:else}
		<Notice tone="bad" title="Убрать Wynd с сервера?">
			<div class="ins-dim">
				{#if site}Сайт {site} перестанет открываться.{/if}
				{#if p.foreignSite.length}
					Уберём контейнер Wynd. Docker и {p.proxyName} останутся.
				{:else if p.proxyName}
					Уберём контейнер Wynd и его сайт из {p.proxyName}. Docker и {p.proxyName} останутся.
				{:else}
					Уберём контейнеры Wynd и Caddy. Docker останется.
				{/if}
			</div>
			{#if p.foreignSite.length}
				<!-- Кадр 5е: файл сайта ставили не мы — не трогаем, называем. -->
				<div class="ins-dim">
					Файл сайта в {p.proxyName} ставили не мы, его не тронем. Пока он есть, {p.proxyName}
					отвечает по адресу
					{site || 'сайта'} ошибкой. Уберите его сами:
				</div>
				{#each p.foreignSite as f (f)}
					<CopyLine text={f} copied={p.copiedLine === f} oncopy={() => void p.copyLine(f)} />
				{/each}
			{/if}
			<Checkbox bind:checked={p.dropData}>
				Удалить данные Wynd — записи, фотографии, учётные записи{p.foreignSite.length
					? ''
					: ' — и сертификат сайта'}
			</Checkbox>
			<div class="ins-dim">
				{removeWarning({
					root: p.actualRoot,
					proxyName: p.proxyName,
					foreignSite: p.foreignSite,
					site,
					expiry: p.certExpiryDate(site)
				})}
				Поставите Wynd снова — всё будет на месте.
			</div>
			{#if p.rollbackError}
				<div class="ins-dim" role="alert">{p.rollbackError}</div>
				<TextButton class="link under" onclick={() => (p.showLog = !p.showLog)}
					>подробности</TextButton
				>
			{/if}
			<FootBar>
				<Button
					variant="colored"
					loading={p.rolling}
					loadingLabel="Убираем Wynd…"
					onclick={() => void p.attempt(() => p.rollback())}>{yes}</Button
				>
				<Button variant="ghost" disabled={p.rolling} onclick={() => (p.askRollback = false)}
					>Отмена</Button
				>
			</FootBar>
		</Notice>
	{/if}
{/snippet}

<main class="ins-body ins-pane" inert={Boolean(directories.selected)}>
	<Notice
		profile={{
			name: profile.name,
			host: profile.host,
			user: profile.user,
			domain: p.page?.state.domain ?? profile.last_check?.domain,
			status: p.connection === 'connected' ? 'Подключён' : p.status,
			state: p.connection
		}}
	>
		<Button
			variant="ghost"
			loading={p.connection === 'connecting'}
			loadingLabel="Подключаемся…"
			disabled={p.occupied || p.moving || Boolean(profile.reserved_by)}
			onclick={() => void p.attempt(p.connection === 'connected' ? p.toConnect : p.connect)}
			>{p.connection === 'connected' ? 'Отключиться' : 'Подключиться'}</Button
		>
		<Checkbox
			native
			checked={profile.auto_connect}
			disabled={!profile.auto_connect && !profile.use_keys && (!p.saved || !profile.remember)}
			onchange={(on) => void p.attempt(() => p.autoConnect(on))}>Подключаться при запуске</Checkbox
		>
	</Notice>
	{#if p.updating || p.backingUp || p.moving || ['inspect', 'plan', 'install', 'done'].includes(p.screen)}
		<div class="ins-operation-path">{p.updating
				? p.screen === 'uplan'
					? 'Обновление › План'
					: 'Обновление'
				: p.backingUp
					? 'Бэкап'
					: p.moving
						? p.screen === 'mplan'
							? 'Переезд › План'
							: 'Переезд'
						: p.screen === 'plan'
							? 'Установка › План'
							: 'Установка Wynd'}</div>
	{/if}
	{#if p.operationError}<Notice tone="bad" alert>{p.operationError}</Notice>{/if}
	{#if p.moving && p.target}<div class="ins-move-pair">
			<div>
				<strong>Откуда: {profile.name}</strong><small>SSH: {profile.user}@{profile.host}</small>
			</div>
			<span>→</span>
			<div>
				<strong>Куда: {p.target.name}</strong><small>SSH: {p.target.user}@{p.target.host}</small>
			</div>
		</div>{/if}

	{#if p.connection === 'connecting'}<h2>Проверяем сервер</h2>
		<p class="ins-sub">После подключения узнаем состояние Wynd. Можно выбрать другой сервер.</p>
	{:else if profile.reserved_by}<h2>Сервер участвует в переезде</h2>
		<p class="ins-sub">
			Выбран назначением для сервера {profiles.find((q) => q.id === profile.reserved_by)?.name}.
			Управление переездом — в пульте исходного сервера.
		</p>
	{:else if p.screen === 'offline' || p.screen === 'connect'}
		<h2>
			{p.connection === 'password_required'
				? 'Для входа нужен пароль'
				: p.failure
					? 'Не удалось подключиться'
					: 'Подключитесь, чтобы проверить сервер'}
		</h2>
		{#if p.failure}<Notice tone="bad" alert title={p.failure.message} text={p.failure.advice}
				>{#if p.failure.fingerprint}<div class="ins-mono">
						{p.failure.fingerprint}
					</div>{/if}</Notice
			>{/if}
		{#if !profile.use_keys}<Label>Пароль от сервера</Label><Input
				type="p.password"
				autocomplete="off"
				bind:value={p.password}
				placeholder={p.saved ? 'сохранён — можно не вводить' : ''}
			/><Checkbox native bind:checked={p.sessionRemember}
				>Запомнить пароль на этом компьютере</Checkbox
			>
		{/if}
		{#if profile.last_check}{@const c = profile.last_check}<Notice
				title={`Последняя проверка: ${dayTime(c.at)}`}
				><p>
					{c.installed
						? `Wynd ${c.version ?? ''} ${c.running ? 'работал' : 'не работал'}`
						: 'Wynd не был установлен'}{c.free_bytes ? ` · свободно ${gb(c.free_bytes)}` : ''}.
				</p>
				<p class="ins-dim">
					Это сохранённые сведения. Текущее состояние узнаем после подключения.
				</p></Notice
			>{/if}
		{#if p.failure || p.connection === 'password_required'}
			<FootBar
				><Button
					variant="colored"
					loading={p.busy}
					loadingLabel="Подключаемся…"
					disabled={Boolean(profile.reserved_by)}
					onclick={() => void p.attempt(p.connect)}>{p.failure ? 'Повторить' : 'Подключиться'}</Button
				></FootBar
			>
		{/if}
	{:else if p.screen === 'new'}
		{#if p.rollbackNote}<Notice tone="note">{p.rollbackNote}</Notice>{/if}
		<h2>Wynd на сервере не найден</h2>
		<p class="ins-sub">Проверено сейчас.</p>
		<Notice
			>Можно установить Wynd. Сначала Мастерская проверит, что потребуется изменить, и покажет план.</Notice
		>
		<FootBar
			><Button variant="colored" onclick={() => (p.screen = 'inspect')}>Установить Wynd</Button
			></FootBar
		>
	{:else if p.screen === 'push-add-domain'}
		<h2>Добавить сервер уведомлений</h2>
		<p class="ins-sub">У сервера уведомлений будет свой адрес.</p>
		<Label>Домен сервера уведомлений</Label>
		<Input
			aria-label="Домен сервера уведомлений"
			aria-describedby={`push-add-advice-${profile.id}`}
			mono
			autocomplete="off"
			spellcheck={false}
			placeholder="example.net"
			readonly={Boolean(p.push?.adding)}
			disabled={Boolean(p.pushAddBusy)}
			bind:value={p.pushAddDomain}
		/>
		<Hint style="margin-inline: 0">
			<span id={`push-add-advice-${profile.id}`}>Домен должен указывать на «{profile.name}».</span>
		</Hint>
		{#if p.pushAddError}<Notice tone="bad" alert>{p.pushAddError}</Notice>{/if}
		<FootBar>
			<Button variant="colored" disabled={!p.pushAddDomain.trim()} loading={p.pushAddBusy === 'plan'}
				loadingLabel="Проверяем…" onclick={() => void p.attempt(p.planPushAdd)}>Дальше — план</Button>
			<Button variant="ghost" disabled={Boolean(p.pushAddBusy)} onclick={() => (p.screen = 'server')}>Отмена</Button>
		</FootBar>
	{:else if p.screen === 'push-add-plan' && p.pushAddPlan}
		<h2>Что сделаем</h2>
		<p class="ins-sub">Сервер уведомлений {p.pushAddPlan.domain}</p>
		<div class="ins-sec" style="margin-top: 0">Поставим</div>
		<MarkRow mark="+" tone="ok">Wynd Push</MarkRow>
		<div class="ins-sec">Изменим</div>
		<MarkRow mark="~" tone="note">Добавим адрес сервера уведомлений в настройки Wynd</MarkRow>
		<Hint style="margin-inline: 0">При применении настроек сайт Wynd может ненадолго стать недоступным.</Hint>
		{#if p.pushAddError}<Notice tone="bad" alert>{p.pushAddError}</Notice>{/if}
		<FootBar>
			<Button variant="colored" loading={p.pushAddBusy === 'apply'} loadingLabel="Добавляем…"
				onclick={() => void p.attempt(p.applyPushAdd)}>Добавить сервер уведомлений</Button>
			<Button variant="ghost" disabled={Boolean(p.pushAddBusy)} onclick={p.leavePushAddPlan}>Назад</Button>
		</FootBar>
	{:else if p.screen === 'push' && p.push}
		{@const pushLocked = Boolean(p.pushBusy || p.page?.push_error || p.push.pending_cache || p.push.removing)}
		<h2>Сервер уведомлений</h2>
		<p class="ins-sub">{p.push.domain} · {p.pushStatus}</p>
		<div class="ins-svcbar">
			{#if p.push.running}
				<Button
					variant="ghost"
					loading={p.pushBusy === 'restart'}
					loadingLabel="Перезапускаем…"
					disabled={pushLocked}
					onclick={() => void p.attempt(() => p.controlPush('restart'))}>Перезапустить</Button
				>
				<Button
					variant="ghost"
					loading={p.pushBusy === 'stop'}
					loadingLabel="Останавливаем…"
					disabled={pushLocked}
					onclick={() => void p.attempt(() => p.controlPush('stop'))}>Остановить</Button
				>
			{:else}
				<Button
					variant="colored"
					loading={p.pushBusy === 'start'}
					loadingLabel="Запускаем…"
					disabled={pushLocked}
					onclick={() => void p.attempt(() => p.controlPush('start'))}>Запустить</Button
				>
			{/if}
		</div>
		{#if p.pushError || p.page?.push_error}
			<Notice tone="bad" alert>
				{p.pushError || p.page?.push_error}
				{#if p.pushLogText}
					<TextButton class="link under" onclick={() => (p.showPushLog = !p.showPushLog)}>подробности</TextButton>
				{/if}
			</Notice>
		{:else if p.pushNotice}
			<Notice tone="note">{p.pushNotice}</Notice>
		{:else if p.push.pending_cache && !p.push.removing}
			<Notice tone="note">Смена срока хранения прервалась. Нажмите «Сохранить», чтобы завершить её.</Notice>
		{/if}
		<Label>Хранить сообщения</Label>
		<div style="inline-size: min(100%, 144px)">
			<Select label="Хранить сообщения" options={pushCacheOptions} bind:value={p.pushCache} disabled={pushLocked} />
		</div>
		<Hint style="margin-inline: 0">
			{#if p.push.running}
				При перезапуске удаляются сообщения, которые ждут доставки. Сохранение нового срока перезапустит сервер.
			{:else}
				Новый срок хранения вступит в силу при запуске сервера уведомлений.
			{/if}
		</Hint>
		{#if p.askPushRemove}
			<Notice
				tone="bad"
				title="Удалить сервер уведомлений?"
				text="Настройки Push-сервера и ожидающие доставки сообщения будут удалены. Возможен краткий перезапуск Wynd."
			/>
		{/if}
		<FootBar>
			{#if p.askPushRemove}
				<Button
					variant="colored"
					loading={p.pushBusy === 'remove'}
					loadingLabel="Удаляем…"
					disabled={Boolean(p.pushBusy)}
					onclick={() => void p.attempt(() => p.controlPush('remove'))}>Удалить</Button
				>
				<Button variant="ghost" disabled={Boolean(p.pushBusy)} onclick={p.closePush}>Отмена</Button>
			{:else}
				<Button
					variant="colored"
					loading={p.pushBusy === 'cache'}
					loadingLabel="Сохраняем…"
					disabled={Boolean(p.pushBusy) || !p.canSavePushCache}
					onclick={() => void p.attempt(() => p.controlPush('cache'))}>Сохранить</Button
				>
				<Button variant="ghost" disabled={Boolean(p.pushBusy)} onclick={p.closePush}>Отмена</Button>
				<TextButton
					class="link under ins-push"
					disabled={Boolean(p.pushBusy)}
					onclick={() => (p.askPushRemove = true)}>Удалить сервер уведомлений</TextButton
				>
			{/if}
		</FootBar>
		{#if p.showPushLog}
			<CommandLog text={p.pushLogText} />
		{/if}
	{:else if p.screen === 'server' && p.page && p.st}
		<!-- Пульт (кадры 7а, 7а2, 7а3, 7е). -->
		{#if p.keyNote}<Notice tone="note">{p.keyNote}</Notice>{/if}
		<h2>
			{p.page.foreign
				? 'Этот Wynd ставила не Мастерская'
				: p.st.running
					? 'Wynd работает'
					: p.st.stopped_at
						? 'Wynd остановлен'
						: 'Wynd не работает'}
		</h2>
		<p class="ins-sub">
			Сервер {p.page.host} · Wynd{p.st.version ? ` ${p.st.version}` : ''} · {p.st.running
				? 'работает'
				: p.st.stopped_at
					? `остановлен вами ${day(p.st.stopped_at)}`
					: 'не работает'} · свободно {gb(p.st.free_bytes)}
		</p>
		{#each p.staleCerts as f (f.id)}
			{@render certStaleText(f)}
		{/each}
		{#if p.page.foreign && !p.st.move}
			<!-- Кадр 7з: только переезд. -->
			{@const f = p.page.foreign}
			<Notice title="Этот Wynd ставила не Мастерская">
				<div class="ins-dim">
					Он {f.running ? 'работает' : 'запускается'} как {f.kind === 'service'
						? `служба ${f.name}`
						: f.kind === 'container'
							? `контейнер из ${f.name}`
							: `программа ${f.name}`}, данные — в {f.data_dir}. Обновлять такой Wynd, делать его
					бэкап и убирать Мастерская не умеет. Перевезти на другой сервер — умеет: там она поставит
					Wynd сама и перенесёт данные и адрес сайта.
				</div>
			</Notice>
			<MarkRows class="mt-8">
				<MarkRow mark="→">
					Переехать на другой сервер
					{#snippet action()}
						<TextButton class="link under" onclick={p.toMove}>Перенести</TextButton>
					{/snippet}
				</MarkRow>
			</MarkRows>
		{:else if p.st.move}
			<!-- Кадр 9в2. -->
			<Notice title="Переезд на сервер {p.st.move.to} не закончен">
				<div class="ins-dim">
					Переезд начался {dayTime(p.st.move.started)}. С тех пор сайт на старом сервере {p.page.host} остановлен.
				</div>
				<FootBar>
					<Button variant="colored" onclick={() => p.resumeMove('continue')}
						>Продолжить переезд</Button
					>
					<Button variant="ghost" onclick={() => p.resumeMove('cancel')}>Отменить переезд</Button>
				</FootBar>
			</Notice>
		{:else if p.st.update}
			<Notice title="Обновление до {p.st.update.to} не закончено">
				<div class="ins-dim">
					<!-- Момент обрыва Мастерская не знает — время начала обновления (владелец, 2026-10-25). -->
					Обновление началось {dayTime(p.st.update.started)}. Связь с сервером прервалась{p.st.update
						.stopped
						? ', когда Wynd был остановлен,'
						: ''}{p.st.running ? '' : ' — с тех пор сайт не открывается'}. {p.st.update.copied
						? 'Копия данных перед обновлением на месте.'
						: 'Копию сделать не успели — данные не менялись.'}
				</div>
				<FootBar>
					<Button variant="colored" onclick={() => void p.attempt(() => p.startUpdate())}
						>Продолжить обновление</Button
					>
					<Button
						variant="ghost"
						loading={p.returning}
						loadingLabel="Возвращаем…"
						onclick={() => void p.attempt(() => p.returnPrevious())}
					>
						Вернуть {p.st.update.from}
					</Button>
				</FootBar>
			</Notice>
		{:else}
			<div class="ins-svcbar">
				{#if p.st.running}
					<Button
						variant="ghost"
						loading={p.svcBusy === 'restart'}
						loadingLabel="Перезапускаем…"
						disabled={Boolean(p.svcBusy || p.push?.adding)}
						onclick={() => void p.attempt(() => p.service('restart'))}>Перезапустить</Button
					>
					<Button variant="ghost" disabled={Boolean(p.svcBusy || p.push?.adding)} onclick={() => (p.askStop = true)}>
						Остановить
					</Button>
				{:else}
					<Button
						variant="colored"
						loading={p.svcBusy === 'start'}
						loadingLabel="Запускаем…"
						disabled={Boolean(p.push?.adding)}
						onclick={() => void p.attempt(() => p.service('start'))}
					>
						Запустить
					</Button>
				{/if}
				{#each p.staleCerts as f (f.id)}
					{@render certStaleButton(f)}
				{/each}
			</div>
			{#if p.askStop}
				<Notice title="Остановить сайт?">
					<div class="ins-dim">
						Пока он остановлен, круги не открываются ни у кого, письма с сервера не уходят. Данные
						остаются на месте — «Запустить» вернёт всё как было.
					</div>
					<FootBar>
						<Button
							variant="colored"
							loading={p.svcBusy === 'stop'}
							loadingLabel="Останавливаем…"
							onclick={() => void p.attempt(() => p.service('stop'))}
						>
							Остановить
						</Button>
						<Button variant="ghost" onclick={() => (p.askStop = false)}>Отмена</Button>
					</FootBar>
				</Notice>
			{/if}
			{#if p.page.latest}
				<Notice class="ins-pult-update" title="Вышла версия {p.page.latest}">
					<div class="ins-dim">
						Перед обновлением сохраним копию данных на сервере.
					</div>
					<FootBar>
						<Button variant={p.st.running ? 'colored' : 'ghost'} disabled={Boolean(p.push?.adding)} onclick={p.toUpdatePlan}
							>Обновить</Button
						>
					</FootBar>
				</Notice>
			{:else}
				<p class="ins-dim">Стоит самая свежая версия.</p>
			{/if}
			<MarkRows class="ins-pult-actions">
				<MarkRow mark="">
					Бэкап на этот компьютер
					{#snippet action()}
						<TextButton class="link under" disabled={Boolean(p.push?.adding)} onclick={() => void p.attempt(() => p.toBackupPlan())}
							>Сделать</TextButton
						>
					{/snippet}
				</MarkRow>
				<MarkRow mark="">
					Переезд на другой сервер
					{#snippet action()}
						<TextButton class="link under" disabled={Boolean(p.push?.adding)} onclick={p.toMove}>Перенести</TextButton>
					{/snippet}
				</MarkRow>
				{#if (p.push && !p.push.adding) || p.page.push_error}
					<MarkRow mark="">
						{#if p.push?.removing}
							Удаление сервера уведомлений не завершено
						{:else if p.page.push_error}
							Состояние сервера уведомлений неизвестно
						{:else}
							Сервер уведомлений {p.pushStatus}
						{/if}
						{#if p.push?.version}<span class="ins-dim">· ntfy {p.push.version}</span>{/if}
						{#snippet action()}
							{#if p.page?.push_error}
								<TextButton class="link under" disabled={p.occupied} onclick={() => void p.attempt(p.refreshPage)}>
									Проверить
								</TextButton>
							{:else}
								<TextButton class="link under" disabled={p.occupied} onclick={p.toPush}>Настроить</TextButton>
							{/if}
						{/snippet}
					</MarkRow>
				{:else if p.canAddPush}
					<MarkRow mark="" style="border-bottom-width: 1px; border-bottom-style: solid; border-bottom-color: var(--line)">
						{p.push?.adding ? 'Добавление сервера уведомлений не завершено' : 'Сервер уведомлений не подключён'}
						{#snippet action()}
							<TextButton class="link under" disabled={p.occupied} onclick={p.toPushAdd}>Добавить</TextButton>
						{/snippet}
					</MarkRow>
				{:else if p.st?.push_server}
					<!-- Сервер уведомлений поставлен вне Мастерской (например, за
					     чужим веб-сервером): адрес знает сам Wynd из push.yaml.
					     Мастерская его называет, но не управляет им. -->
					<MarkRow mark="" style="border-bottom-width: 1px; border-bottom-style: solid; border-bottom-color: var(--line)">
						Сервер уведомлений <span class="ins-dim">· {p.st.push_server.replace(/^https?:\/\//, '')} — поставлен вне Мастерской</span>
						{#snippet action()}
							<TextButton class="link under" disabled={p.occupied} onclick={() => void p.attempt(p.refreshPage)}>
								Проверить
							</TextButton>
						{/snippet}
					</MarkRow>
				{/if}
			</MarkRows>
		{/if}
		{#if p.page.push_error || p.pushError}
			<Notice tone="bad" alert>{p.pushError || p.page.push_error}</Notice>
		{/if}
		{#if p.svcError}
			<Notice tone="bad" alert>
				{p.svcError}
				<TextButton class="link under" onclick={() => (p.showLog = !p.showLog)}>подробности</TextButton>
			</Notice>
		{/if}
		{#if p.askRollback}
			{@render removeBox('Да, убрать', p.st.domain ?? '')}
		{/if}
		{#if p.showLog}
			<CommandLog text={p.logText} />
		{/if}
	{:else if p.screen === 'uplan' && p.page && p.st && p.uplanNoRoom}
		<!-- Кадр 7б2. -->
		<h2>Пока обновить нельзя</h2>
		<Notice title="На сервере мало места для копии">
			<div class="ins-dim">
				Перед обновлением сохраняем копию данных: без неё при неудаче их нечем вернуть. Копии нужно
				{gb(p.page.copy_bytes)}, свободно {gb(p.st.free_bytes)}. Освободите место на сервере и нажмите
				«Проверить снова».
			</div>
		</Notice>
		<FootBar>
			<Button variant="colored" onclick={() => void p.refreshPage()}>Проверить снова</Button>
			<Button variant="ghost" onclick={() => (p.screen = 'server')}>Назад</Button>
		</FootBar>
	{:else if p.screen === 'uplan' && p.page && p.st}
		<!-- Кадры 7б, 7б3, 7б4. -->
		{@const get = p.buildUpdate
			? `Соберём Wynd ${p.page.latest} из исходного кода`
			: `Скачаем Wynd ${p.page.latest}`}
		{@const stopLive = p.st.running && !(p.stopForCopy || !p.page.live_copy)}
		<h2>Обновим до {p.page.latest}</h2>
		<MarkRows>
			<MarkRow mark="1">
				{get}{#if p.st.running}&nbsp;<span class="ins-dim">— сайт пока работает</span>{/if}
			</MarkRow>
			{#if p.st.running && !stopLive}
				<MarkRow mark="2">
					Остановим Wynd <span class="ins-dim">— с этой минуты сайт не открывается</span>
				</MarkRow>
			{/if}
			<MarkRow mark={p.st.running && !stopLive ? 3 : 2}>
				Сохраним копию данных на сервере
				<span class="ins-dim"
					>— займёт {gb(p.page.copy_bytes)}, свободно {gb(p.st.free_bytes)}. Фото и видео обновление не
					меняет: в копии они те же файлы и места не занимают</span
				>
			</MarkRow>
			{#if stopLive}
				<MarkRow mark="3">
					Остановим Wynd <span class="ins-dim">— с этой минуты сайт не открывается</span>
				</MarkRow>
			{/if}
			<MarkRow mark={p.st.running ? 4 : 3}>
				{p.st.running || p.startAfter
					? `Запустим ${p.page.latest} и проверим сайт`
					: `Поставим ${p.page.latest}`}
			</MarkRow>
		</MarkRows>
		{#if p.st.running}
			<Checkbox bind:checked={p.stopForCopy} disabled={!p.page.live_copy}>
				Остановить сайт на время копии
				<span class="ins-dim">
					{#if !p.page.live_copy}
						— Wynd {p.st.version} копию без остановки не умеет.
					{/if}
					Пока идёт копия, никто ничего не напишет — при возврате к {p.st.version} ничего не пропадёт. Без
					галочки сайт закрыт только на запуск новой версии, но то, что напишут во время копии, при возврате
					пропадёт.
				</span>
			</Checkbox>
		{:else}
			<Label>После обновления</Label>
			<Radio name="after" value={true} bind:group={p.startAfter}>Запустить новую версию</Radio>
			<Radio name="after" value={false} bind:group={p.startAfter}>
				Оставить сайт остановленным
				{#if p.st.stopped_at}<span class="ins-dim">— его остановили вы {day(p.st.stopped_at)}</span
					>{/if}
			</Radio>
		{/if}
		<p class="ins-sub mt">
			Не тронем: Docker, {p.proxyName || 'Caddy'}, сертификат сайта.
		</p>
		{#if p.page.can_build}
			<p class="ins-sub">
				{p.buildUpdate ? 'Сервер соберёт Wynd сам.' : 'Сервер скачает Wynd готовым.'}
				<TextButton class="link under" onclick={() => (p.buildUpdate = !p.buildUpdate)}>
					{p.buildUpdate ? 'Скачать готовый' : 'Собрать самому'}
				</TextButton>
			</p>
		{/if}
		<FootBar>
			<Button variant="colored" onclick={() => void p.attempt(() => p.startUpdate())}>Обновить</Button>
			<Button variant="ghost" onclick={() => (p.screen = 'server')}>Назад</Button>
			{#if p.buildUpdate}<span class="ins-dim">около 10 минут</span>{/if}
		</FootBar>
	{:else if p.screen === 'update' && p.progress?.failure}
		<!-- Кадр 7д: после остановки — вернуть прежнюю; раньше сайт работает, только повторить. -->
		{@const stopped = ['start', 'check'].includes(p.progress.failure.step)}
		<h2>{p.progress.failure.message}</h2>
		<StepList class="ins-stage-steps" steps={p.progress?.steps ?? []} />
		{#if p.progress.failure.advice}<Notice>{p.progress.failure.advice}</Notice>{/if}
		{#if stopped}
			<p class="ins-sub mt">
				«Вернуть {p.upFrom}» запустит прежнюю версию с данными из копии — сайт заработает как до
				обновления.
			</p>
		{/if}
		{#if p.svcError}<Notice tone="bad" alert>{p.svcError}</Notice>{/if}
		<FootBar>
			{#if stopped}
				<Button
					variant="colored"
					loading={p.returning}
					loadingLabel="Возвращаем…"
					onclick={() => void p.attempt(() => p.returnPrevious())}
				>
					Вернуть {p.upFrom}
				</Button>
				<Button
					variant="ghost"
					disabled={p.returning}
					onclick={() => void p.attempt(() => p.startUpdate())}>Повторить</Button
				>
			{:else}
				<Button variant="colored" onclick={() => void p.attempt(() => p.startUpdate())}
					>Повторить</Button
				>
				<Button variant="ghost" onclick={() => void p.attempt(() => p.toServer())}>К серверу</Button>
			{/if}
			<TextButton class="link under ins-push" onclick={() => (p.showLog = !p.showLog)}
				>{p.showLog
					? 'Скрыть вывод сборки'
					: p.progress.failure.step === 'image'
						? 'Полный вывод сборки'
						: 'подробности'}</TextButton
			>
		</FootBar>
		{#if p.showLog}
			{#if p.logTruncated && !p.logStartShown}
				<div class="ins-log-head mt-16">
					<TextButton
						class="link under"
						disabled={p.logLoading}
						onclick={() => void p.loadEarlierBuildLog()}
						>{p.logLoading ? 'Загружаем начало…' : 'Загрузить начало'}</TextButton
					>
				</div>
			{/if}
			{#if p.logError}<Hint class="mt-8">{p.logError}</Hint>{/if}
			<CommandLog text={p.showLog ? p.shownBuildLog || p.logText : p.logText} />
		{/if}
	{:else if p.screen === 'update'}
		<h2>Обновляем</h2>
		<StepList class="ins-stage-steps" steps={p.progress?.steps ?? []} />
		<FootBar>
			<TextButton class="link under" onclick={() => (p.showLog = !p.showLog)}>
				{p.showLog ? 'Скрыть вывод сборки' : p.buildUpdate ? 'Полный вывод сборки' : 'показать, что выполняется'}
			</TextButton>
			<span class="ins-dim ins-push">Окно можно свернуть</span>
		</FootBar>
		{#if p.showLog}
			{#if p.logTruncated && !p.logStartShown}
				<div class="ins-log-head mt-16">
					<TextButton
						class="link under"
						disabled={p.logLoading}
						onclick={() => void p.loadEarlierBuildLog()}
						>{p.logLoading ? 'Загружаем начало…' : 'Загрузить начало'}</TextButton
					>
				</div>
			{/if}
			{#if p.logError}<Hint class="mt-8">{p.logError}</Hint>{/if}
			<CommandLog text={p.showLog ? p.shownBuildLog || p.logText : p.logText} />
		{/if}
	{:else if p.screen === 'udone'}
		<!-- Кадр 7г. -->
		<h2>Wynd обновлён</h2>
		<p class="ins-sub">
			{p.page?.state.running
				? `Проверка прошла: работает ${p.upTo}, сайт открывается.`
				: `Wynd ${p.upTo} поставлен, сайт остановлен.`}
		</p>
		<Notice>
			Копия данных до обновления лежит на сервере в папке {p.page?.state.root || p.actualRoot}/backups/{p.upFrom}{p.page
				? ` — ${gb(p.page.copy_bytes)}`
				: ''}.
		</Notice>
		<FootBar>
			{#if p.page?.state.running}
				<Button
					variant="colored"
					onclick={() => void api.OpenLink(`https://${p.page?.state.domain}`)}
				>
					Открыть {p.page?.state.domain}
				</Button>
			{/if}
			<Button variant="ghost" onclick={() => void p.attempt(() => p.toServer())}>К серверу</Button>
		</FootBar>
	{:else if p.screen === 'bplan' && p.page && p.st}
		<!-- Кадры 8а, 8а2. -->
		<h2>Бэкап на этот компьютер</h2>
		<p class="ins-sub">
			Вся папка Wynd на сервере — из неё Wynd можно поставить заново: записи, фото и видео, учётные
			записи, настройки и сертификат сайта.
		</p>
		<Label>Папка</Label>
		<FieldLine>
			<Input
				mono
				class="ins-grow"
				bind:value={p.bFolder}
				onblur={() => void p.attempt(() => p.planBackup())}
			/>
			<Button variant="ghost" onclick={() => void p.attempt(() => p.chooseBackupFolder())}
				>Выбрать</Button
			>
		</FieldLine>
		{#if p.bPlan?.ok}
			<MarkRow mark="↓">
				Скачаем {gb(p.bPlan.fetch)}
				<span class="ins-dim"
					>{p.bPlan.prev
						? `— в папке уже есть бэкап от ${day(p.bPlan.prev)}, берём только новое. Всего ${gb(p.bPlan.total)}`
						: ''}</span
				>
			</MarkRow>
		{:else if p.bPlan}
			<Notice tone="bad" alert>{p.bPlan.message}</Notice>
		{/if}
		{#if p.st.running}
			<Label>Сайт</Label>
			<Radio name="bsite" value="keep" bind:group={p.bSite} disabled={!p.page.live_copy}>
				Работает, пока идёт бэкап{#if !p.page.live_copy}&nbsp;<span class="ins-dim"
						>— Wynd {p.st.version} так не умеет</span
					>{/if}
			</Radio>
			<Radio name="bsite" value="pause" bind:group={p.bSite}
				>Остановить на время бэкапа и запустить снова</Radio
			>
			<Radio name="bsite" value="stop" bind:group={p.bSite}>
				Остановить и не запускать <span class="ins-dim">— сервер переезжает или закрывается</span>
			</Radio>
		{/if}
		<Checkbox bind:checked={p.bEncrypt} disabled={p.bPlan?.encrypted}>Зашифровать паролем</Checkbox>
		{#if p.bEncrypt}
			<div class="ins-pair">
				<div class="ins-grow">
					<Label>Пароль</Label><Input type="p.password" autocomplete="off" bind:value={p.bPass} />
				</div>
				{#if !p.bPlan?.encrypted}
					<div class="ins-grow">
						<Label>Ещё раз</Label><Input type="p.password" autocomplete="off" bind:value={p.bPass2} />
					</div>
				{/if}
			</div>
			<p class="ins-dim">
				{p.bPlan?.encrypted
					? 'В этой папке бэкап с паролем — нужен тот же пароль, иначе бэкап скачается целиком заново в другую папку.'
					: 'Без пароля бэкап не открыть никак — запишите его.'}
			</p>
		{/if}
		<FootBar>
			<Button
				variant={p.bFolder &&
				p.passOk &&
				p.bPlan?.ok &&
				(p.bSite !== 'keep' || p.page.live_copy || !p.st.running)
					? 'colored'
					: 'off'}
				onclick={() => void p.attempt(() => p.startBackup())}>Сделать бэкап</Button
			>
			<Button variant="ghost" onclick={() => (p.screen = 'server')}>Назад</Button>
		</FootBar>
	{:else if p.screen === 'backup' && p.progress?.failure}
		<!-- Кадр 8г. -->
		<h2>{p.progress.failure.message}</h2>
		{#if p.progress.failure.advice}<Notice>{p.progress.failure.advice}</Notice>{/if}
		{#if p.progress.failure.step === 'fetch' && p.bPlan?.prev}
			<p class="ins-sub mt">Прошлый бэкап в папке не тронут, пока новый не скачан целиком.</p>
		{/if}
		<FootBar>
			<Button variant="colored" onclick={() => void p.attempt(() => p.startBackup())}>Повторить</Button>
			<Button variant="ghost" onclick={() => void p.attempt(() => p.toServer())}>К серверу</Button>
			<TextButton class="link under ins-push" onclick={() => (p.showLog = !p.showLog)}
				>подробности</TextButton
			>
		</FootBar>
		{#if p.showLog}
			<CommandLog text={p.logText} />
		{/if}
	{:else if p.screen === 'backup'}
		<!-- Кадр 8б. -->
		<h2>Делаем бэкап</h2>
		<StepList meter class="ins-stage-steps" steps={p.progress?.steps ?? []} />
		<FootBar>
			<TextButton class="link under" onclick={() => (p.showLog = !p.showLog)}>
				показать, что выполняется
			</TextButton>
			<span class="ins-dim ins-push">Окно можно свернуть</span>
		</FootBar>
		{#if p.showLog}
			<CommandLog text={p.logText} />
		{/if}
	{:else if p.screen === 'bdone'}
		<!-- Кадр 8в. -->
		<h2>Бэкап готов</h2>
		<p class="ins-sub">В папке {p.bFolder}.</p>
		<Notice>
			{p.bEncrypt
				? 'Бэкап зашифрован. Без пароля его не открыть.'
				: 'В бэкапе — все записи и ключи сервера. Храните его так же бережно, как пароли: кто получит папку, прочтёт все круги.'}
		</Notice>
		<FootBar>
			<Button
				variant="colored"
				onclick={() => void api.ShowInFolder(p.bFolder + '\\wynd-backup.json')}
			>
				Открыть папку
			</Button>
			<Button variant="ghost" onclick={() => void p.attempt(() => p.toServer())}>К серверу</Button>
		</FootBar>
	{:else if p.screen === 'mconnect' && p.st}
		<h2>На какой сервер переезжаем</h2>
		<p class="ins-sub">
			Выберите сохранённый сервер или добавьте новый. Перед переездом проверим его заново.
		</p>
		{#each profiles.filter((q) => q.id !== profile.id) as dest (dest.id)}<Radio
				name={`destination-${profile.id}`}
				value={dest.id}
				bind:group={p.targetID}
				disabled={dest.host === profile.host ||
					Boolean(dest.busy && dest.reserved_by !== profile.id)}
				>{dest.name}<span class="ins-dim">
					— SSH: {dest.user}@{dest.host}{dest.busy && dest.reserved_by !== profile.id
						? ' · занят'
						: ''}</span
				></Radio
			>{/each}
		<TextButton class="link under" onclick={onaddtarget}>Добавить сервер</TextButton>
		{#if p.target && !p.target.use_keys}<Label>Пароль от нового сервера</Label><Input
				type="p.password"
				autocomplete="off"
				bind:value={p.mPass}
			/>{/if}
		{#if p.mFail}<Notice tone="bad" alert title={p.mFail.message} text={p.mFail.advice} />{/if}
		<FootBar
			><Button
				variant="colored"
				loading={p.mBusy}
				loadingLabel="Подключаемся…"
				disabled={!p.targetID}
				onclick={() => void p.attempt(p.moveConnect)}>Подключиться и проверить</Button
			><Button
				variant="ghost"
				class="ins-push"
				disabled={p.mBusy}
				onclick={() => void p.attempt(p.toServer)}>Отмена</Button
			></FootBar
		>
	{:else if p.screen === 'mfinger'}
		<h2>
			{p.mChangedFingerprint ? 'У нового сервера другой отпечаток' : 'Это ваш новый сервер?'}
		</h2>
		<p class="ins-sub">
			{#if p.mChangedFingerprint}Подключение остановлено. Сверьте новый отпечаток в панели хостинга.
				Если вы не переустанавливали сервер, не доверяйте новому ключу.{:else}Подключаемся к {p.target?.host ??
					''} впервые. Сервер назвал свой отпечаток — сверьте его с письмом хостинга или панелью, если
				там он есть.{/if}
		</p>
		{#if p.mChangedFingerprint}<Label>Сохранённый отпечаток</Label><Notice mono
				>{p.mPreviousFingerprint}</Notice
			><Label>Новый отпечаток</Label>{/if}<Notice mono>{p.mFinger}</Notice>
		<FootBar>
			<Button
				variant="colored"
				loading={p.mBusy}
				loadingLabel="Подключаемся…"
				onclick={() => void p.attempt(() => p.moveConfirm())}
				>{p.mChangedFingerprint ? 'Проверил, доверять новому' : 'Да, подключиться'}</Button
			>
			<Button variant="ghost" disabled={p.mBusy} onclick={() => (p.screen = 'mconnect')}>Отмена</Button>
		</FootBar>
	{:else if p.screen === 'mplan' && !p.mplan}
		<h2>Что сделаем</h2>
		<p class="ins-dim">Осматриваем новый сервер…</p>
	{:else if p.screen === 'mplan' && p.mplan && !p.mplan.ok}
		<h2>Пока переехать нельзя</h2>
		<Notice alert title={p.mplan.message} text={p.mplan.advice} />
		<FootBar>
			<Button variant="ghost" onclick={() => (p.screen = 'mconnect')}>Другой сервер</Button>
			<Button variant="ghost" onclick={() => void p.attempt(() => p.toServer())}>К серверу</Button>
		</FootBar>
	{:else if p.screen === 'mplan' && p.mplan}
		<!-- Кадры 9б и 9б2 (на старом Wynd не со своим Caddy — переезжают одни данные). -->
		{@const dataOnly = p.mplan.data_only}
		{@const oldProxy =
			({ nginx: 'nginx', apache: 'Apache', caddy: 'Caddy' } as Record<string, string>)[
				p.mplan.old_proxy ?? ''
			] ?? ''}
		<h2>Что сделаем</h2>
		<MarkRows>
			<MarkRow mark="1"
				>Поставим Wynd {p.mplan.version}{dataOnly ? ' и Caddy' : ''} на новый сервер
				<span class="ins-dim">— пока без данных и не запуская</span></MarkRow
			>
			{#if !p.mplan.foreign}
				<MarkRow mark="2"
					>Скопируем {dataOnly ? 'основные данные' : 'основную часть папки'} на новый сервер
					<span class="ins-dim">— {gb(p.mplan.size)}, напрямую со старого, пока сайт работает</span></MarkRow
				>
			{/if}
			<MarkRow mark={p.mplan.foreign ? '2' : '3'}
				>Остановим сайт на старом <span class="ins-dim">— с этой минуты он не открывается</span
				></MarkRow
			>
			{#if p.mplan.foreign}
				<MarkRow mark="3"
					>Перенесём {dataOnly ? 'данные' : 'папку'} Wynd на новый сервер
					<span class="ins-dim">— {gb(p.mplan.size)}, напрямую со старого, мимо этого компьютера</span
					></MarkRow
				>
			{:else}
				<MarkRow mark="4"
					>Докопируем изменения на новый сервер
					<span class="ins-dim">— напрямую со старого, мимо этого компьютера</span></MarkRow
				>
			{/if}
			<MarkRow mark={p.mplan.foreign ? '4' : '5'}
				>Вы смените адрес <span class="ins-dim"
					>— у записи A для {p.mplan.domain} поставите {p.mplan.new_ip}</span
				></MarkRow
			>
			<MarkRow mark={p.mplan.foreign ? '5' : '6'}
				>{dataOnly
					? 'Запустим Wynd на новом, получим сертификат сайта и проверим сайт'
					: 'Запустим Wynd на новом и проверим сайт'}</MarkRow
			>
		</MarkRows>
		{#if dataOnly && oldProxy}
			<p class="ins-sub mt">
				Не тронем на старом: {oldProxy} и его сертификат.
			</p>
		{/if}
		{#if !p.mplan.foreign}
			<Label>Старый сервер</Label>
			<Radio name="mold" value={false} bind:group={p.mRemoveOld}>
				Оставить Wynd остановленным <span class="ins-dim"
					>— убрать потом, когда убедитесь, что всё на месте</span
				>
			</Radio>
			<Radio name="mold" value={true} bind:group={p.mRemoveOld}>
				Убрать Wynd после переезда <span class="ins-dim"
					>— со старого сервера уйдут его данные{dataOnly
						? ''
						: '; сертификат переедет на новый'}</span
				>
			</Radio>
		{/if}
		<FootBar>
			<Button variant="colored" onclick={() => void p.attempt(() => p.startMove())}>Переехать</Button>
			<Button variant="ghost" onclick={() => (p.screen = 'server')}>Назад</Button>
		</FootBar>
	{:else if p.screen === 'move' && p.progress?.failure}
		<h2>{p.progress.failure.message}</h2>
		{#if p.progress.failure.advice}<Notice>{p.progress.failure.advice}</Notice>{/if}
		<FootBar>
			<!-- C236: повтор перечитывает план — по пометке на старом сервере
			     продолжаем с места остановки, а не переносим второй раз. -->
			<Button variant="colored" loading={p.mBusy} onclick={() => void p.attempt(() => p.retryMove())}
				>Повторить</Button
			>
			<Button
				variant="ghost"
				loading={p.mBusy}
				loadingLabel="Отменяем переезд…"
				onclick={() => void p.attempt(() => p.cancelMove())}>Отменить переезд</Button
			>
			<TextButton class="link under ins-push" onclick={() => (p.showLog = !p.showLog)}
				>подробности</TextButton
			>
		</FootBar>
		{#if p.showLog}<CommandLog text={p.logText} />{/if}
	{:else if p.screen === 'move'}
		<!-- Кадр 9в. -->
		{@const waitingDNS = p.progress?.steps?.some((s) => s.id === 'dns' && s.status === 'running')}
		<h2>Переезжаем</h2>
		<StepList meter class="ins-stage-steps" steps={p.progress?.steps ?? []} />
		{#if waitingDNS && p.mplan}
			<Notice>
				<div class="ins-dim">
					В панели, где покупали адрес {p.mplan.domain}, поменяйте у записи A адрес сервера на этот:
				</div>
				<CopyLine
					text={p.mplan.new_ip}
					copied={p.copiedLine === p.mplan.new_ip}
					oncopy={() => void p.copyLine(p.mplan?.new_ip ?? '')}
				/>
				<div class="ins-dim">Мастерская проверяет сама каждую минуту — окно можно свернуть.</div>
			</Notice>
			<FootBar>
				<Button variant="ghost" onclick={() => void api.MoveCheckNow()}>Проверить сейчас</Button>
				<TextButton class="link under ins-push" onclick={() => void p.attempt(() => p.cancelMove())}
					>Отменить переезд</TextButton
				>
			</FootBar>
		{:else}
			<FootBar>
				<TextButton class="link under" onclick={() => (p.showLog = !p.showLog)}
					>показать, что выполняется</TextButton
				>
				<span class="ins-dim ins-push">Окно можно свернуть</span>
			</FootBar>
		{/if}
		{#if p.showLog}<CommandLog text={p.logText} />{/if}
	{:else if p.screen === 'mdone' && p.mplan}
		<!-- Кадр 9г. -->
		<h2>Wynd на новом сервере</h2>
		<p class="ins-sub">
			Проверка прошла: {p.mplan.domain} открывается с сервера {p.mplan.new_ip}.
		</p>
		<Notice>
			{p.mRemoveOld
				? `Wynd со старого сервера ${p.mplan.old_ip} убран.`
				: `Старый сервер ${p.mplan.old_ip}: Wynd остановлен, данные на месте.${
						p.mplan.foreign
							? ''
							: ' Когда убедитесь, что на новом всё есть, уберите его со страницы старого сервера.'
					}`}
		</Notice>
		<FootBar>
			<Button variant="colored" onclick={() => void api.OpenLink(`https://${p.mplan?.domain}`)}>
				Открыть {p.mplan.domain}
			</Button>
			<Button variant="ghost" onclick={() => void p.attempt(() => p.adoptNew())}>К серверу</Button>
		</FootBar>
	{:else if p.screen === 'fingerprint'}
		<h2>
			{p.changedFingerprint ? 'У сервера другой отпечаток' : 'Это ваш сервер?'}
		</h2>
		<p class="ins-sub">
			{#if p.changedFingerprint}Подключение остановлено. Сверьте новый отпечаток в панели хостинга.
				Если вы не переустанавливали сервер, не доверяйте новому ключу.{:else}Подключаемся к {host.trim()}
				впервые. Сервер назвал свой отпечаток — сверьте его с письмом хостинга или панелью, если там он
				есть.{/if}
		</p>
		{#if p.changedFingerprint}<Label>Сохранённый отпечаток</Label><Notice mono
				>{p.previousFingerprint}</Notice
			><Label>Новый отпечаток</Label>{/if}<Notice mono>{p.fingerprint}</Notice>
		<p class="ins-sub mt">
			Если отпечатка негде взять — это нормально для нового сервера. Мы запомним его, и при
			следующем подключении подмену заметим.
		</p>
		<FootBar>
			<Button
				variant="colored"
				loading={p.busy}
				loadingLabel="Подключаемся…"
				onclick={() => void p.attempt(() => p.confirmHost())}
			>
				{p.changedFingerprint ? 'Проверил, доверять новому' : 'Да, подключиться'}
			</Button>
			<Button variant="ghost" disabled={p.busy} onclick={() => void p.attempt(() => p.toConnect())}
				>Отмена</Button
			>
		</FootBar>
	{:else if p.screen === 'plan' && p.plan && !p.plan.ok}
		{#if p.rollbackNote}
			<Notice tone="note">{p.rollbackNote}</Notice>
		{/if}
		<h2>Пока ставить нельзя</h2>
		<Notice alert title={p.plan.message} text={p.plan.advice} />
		<FootBar>
			<Button variant="ghost" onclick={() => (p.screen = 'inspect')}>Назад</Button>
		</FootBar>
	{:else if p.screen === 'plan' && p.plan && p.xmode}
		<!-- Кадр C70.3: план режима «веб-сервер на другой машине» — свой экран:
		     три строки с названием и пояснением, без знаков «+». -->
		<h2>Установим только Wynd</h2>
		<p class="ins-sub">{p.plan.note ?? 'Проверка пройдена: порт свободен.'}</p>
		{#each [
			['Поставим', p.plan.install?.[0]],
			['Откроем Wynd только для вашего веб-сервера', p.plan.install?.[1]],
			['Веб-сервер сайта — на другой машине', p.plan.install?.[2]]
		] as row (row[0])}
			<MarkRow mark="">
				<div>
					<strong>{row[0]}</strong>
					<p class="ins-dim">{row[1]}</p>
				</div>
			</MarkRow>
		{/each}
		<FootBar>
			<Button variant="colored" onclick={() => void p.attempt(() => p.install())}>Установить Wynd</Button>
			<Button variant="ghost" onclick={() => (p.screen = 'xaddress')}>Назад</Button>
		</FootBar>
	{:else if p.screen === 'plan' && p.plan}
		<h2>Что сделаем</h2>
		<p class="ins-sub">До кнопки «Установить» на сервере ничего не меняется.</p>
		{#if p.rollbackNote}
			<Notice>{p.rollbackNote}</Notice>
		{/if}
		<div class="ins-sec">Поставим</div>
		{#each p.plan.install ?? [] as item (item)}
			<MarkRow mark="+" tone="ok">{item}</MarkRow>
		{/each}
		{#if p.plan.change?.length}
			<div class="ins-sec">Изменим</div>
			{#each p.plan.change as item (item)}
				<MarkRow mark="~" tone="note">{item}</MarkRow>
			{/each}
		{/if}
		{#if p.plan.keep?.length}
			<div class="ins-sec">Не тронем</div>
			{#each p.plan.keep as item (item)}
				<MarkRow mark="·">{item}</MarkRow>
			{/each}
		{/if}
		{#if p.plan.unpublished}
			<p class="ins-sub">Эту версию ещё нельзя скачать готовой — сервер соберёт Wynd сам.</p>
		{:else if p.plan.canBuild}
			<p class="ins-sub">
				{p.plan.build ? 'Сервер соберёт Wynd сам.' : 'Сервер скачает Wynd готовым.'}
				<TextButton
					class="link under"
					onclick={() => void p.attempt(() => p.chooseBuild(!p.plan?.build))}
				>
					{p.plan.build ? 'Скачать готовый' : 'Собрать самому'}
				</TextButton>
			</p>
		{/if}
		<FootBar>
			<Button variant="colored" onclick={() => void p.attempt(() => p.install())}>Установить</Button>
			<Button variant="ghost" onclick={() => (p.screen = 'inspect')}>Назад</Button>
			<span class="ins-dim">{p.plan.duration}</span>
		</FootBar>
	{:else if p.screen === 'xmode'}
		<h2>Как сайт будет открываться</h2>
		<p class="ins-sub">Wynd установим на {profile.name}. Выберите, где будет веб-сервер сайта.</p>
		<div class="ins-box">
			<div class="ins-strong">На этой машине</div>
			<p class="ins-dim">Мастерская настроит свой Caddy или уже установленный веб-сервер.</p>
			<Button variant="ghost" onclick={() => void p.attempt(() => p.chooseLocal())}>
				Выбрать этот способ
			</Button>
		</div>
		<div class="ins-box">
			<div class="ins-strong">На другой машине</div>
			<p class="ins-dim">Веб-сервер будет работать на другой машине. Здесь ставим только Wynd.</p>
			<p class="ins-dim">Машины должны быть в одной локальной сети.</p>
			<Button variant="ghost" onclick={() => p.chooseExternal()}>Выбрать этот способ</Button>
		</div>
		<FootBar>
			<Button variant="ghost" onclick={() => (p.screen = 'inspect')}>Отмена</Button>
		</FootBar>
	{:else if p.screen === 'xaddress'}
		<h2>Веб-сервер на другой машине</h2>
		<Label>Домен сайта</Label>
		<Input
			mono
			class="ins-grow"
			autocomplete="off"
			spellcheck={false}
			placeholder="family.example.ru"
			bind:value={p.domain}
		/>
		<Hint>Домен должен указывать на машину с веб-сервером.</Hint>
		<Label>Локальный адрес машины с веб-сервером</Label>
		<Input
			mono
			class="ins-grow"
			autocomplete="off"
			spellcheck={false}
			placeholder="192.168.1.10"
			bind:value={p.xproxy}
		/>
		<Label>Веб-сервер</Label>
		<Select
			bind:value={p.xkind}
			options={[
				{ value: 'Apache', label: 'Apache' },
				{ value: 'nginx', label: 'nginx' },
				{ value: 'Caddy', label: 'Caddy' }
			]}
		/>
		<Label>Каталог на сервере</Label>
		<FieldLine style="margin-bottom: 0">
			<Input
				id={installDirectoryID}
				aria-label="Каталог на сервере"
				class="ins-grow"
				mono
				autocomplete="off"
				spellcheck={false}
				bind:value={p.installRoot}
			/>
			<Button
				variant="ghost"
				disabled={!directoryAvailable || p.planning}
				loading={directories.opening}
				onclick={() => void directories.open(p.installRoot)}
			>
				Выбрать…
			</Button>
		</FieldLine>
		{#if p.operationError}
			<Notice tone="bad" alert>{p.operationError}</Notice>
		{/if}
		<FootBar>
			<Button
				variant={p.domain.trim() ? 'colored' : 'off'}
				loading={p.planning}
				loadingLabel="Составляем план…"
				onclick={() => void p.xplan()}
			>
				Проверить и показать план
			</Button>
			<Button variant="ghost" onclick={() => (p.screen = 'xmode')}>Назад</Button>
			{#if !p.domain.trim()}
				<span class="ins-dim">Сначала укажите домен сайта</span>
			{/if}
		</FootBar>
	{:else if p.screen === 'xroute'}
		<h2>Wynd установлен. Настройте веб-сервер</h2>
		<p class="ins-sub">На {profile.name} Wynd работает. Сайт ещё не работает.</p>
		{#if p.xfile}
			<div class="ins-box">
				<div class="ins-strong">Готовый файл для вашего веб-сервера</div>
				<p class="ins-dim">Инструкции, что делать с файлом, в комментариях внутри файла.</p>
				<FieldLine style="margin-top: 8px; margin-bottom: 0">
					<Button variant="ghost" onclick={() => void p.copyExternal()}>
						{p.xcopied ? 'Скопировано' : 'Скопировать'}
					</Button>
					<Button variant="ghost" onclick={() => void p.saveExternal()}>Скачать файл</Button>
				</FieldLine>
				{#if p.xsaved}
					<p class="ins-dim">Файл сохранён: {p.xsaved}</p>
				{/if}
			</div>
		{:else if p.xfileError}
			<Notice tone="bad" alert>{p.xfileError}</Notice>
		{:else}
			<p class="ins-dim">Готовим файл настройки…</p>
		{/if}
		<p class="ins-sub">Проверьте настройку веб-сервера перед применением.</p>
		<FootBar>
			<Button variant="colored" onclick={() => void p.checkSite()}>Проверить сайт</Button>
			<Button variant="ghost" onclick={() => void p.attempt(p.toServer)}>Позже</Button>
		</FootBar>
	{:else if p.screen === 'xcheck'}
		<h2>Проверяем сайт</h2>
		<p class="ins-sub">https://{p.domain}</p>
		<MarkRows>
			<MarkRow mark="✓" tone="ok">
				<div>
					<strong>Wynd работает</strong>
					<p class="ins-dim">Установка на {profile.name} завершена.</p>
				</div>
			</MarkRow>
			<MarkRow mark="✓" tone="ok">
				<div>
					<strong>Сертификат подходит</strong>
					<p class="ins-dim">Соединение защищено.</p>
				</div>
			</MarkRow>
			<MarkRow mark="">Проверяем, что это ваш Wynd…</MarkRow>
		</MarkRows>
		<FootBar>
			<Button variant="ghost" onclick={() => (p.screen = 'xroute')}>Отмена</Button>
		</FootBar>
	{:else if p.screen === 'xerror'}
		<h2>{p.xcheck?.message ?? 'Сайт пока не отвечает'}</h2>
		<p class="ins-sub">https://{p.domain} не ответил вовремя.</p>
		{#if p.xcheck?.title}
			<Notice tone="bad" title={p.xcheck.title} />
		{/if}
		{#if p.xcheck?.advice}
			<p>{p.xcheck.advice}</p>
		{/if}
		<p class="ins-sub ins-dim mt">Проверку можно повторить после изменения настройки.</p>
		<FootBar>
			<Button variant="colored" onclick={() => void p.checkSite()}>Проверить снова</Button>
			<Button variant="ghost" onclick={() => (p.screen = 'xroute')}>К настройке</Button>
		</FootBar>
	{:else if p.screen === 'xready'}
		<h2>Сайт открылся</h2>
		<p class="ins-sub">{p.xcheck?.message ?? 'Соединение защищено. Ответил установленный Wynd.'}</p>
		<div class="ins-box">
			<div class="ins-strong">https://{p.domain}</div>
			<p>Wynd: {profile.name} · {p.xbind}:7676</p>
			<p>Веб-сервер: {p.xproxy}</p>
		</div>
		<p class="ins-sub">Веб-сервер и сертификат обслуживаются на другой машине.</p>
		<FootBar>
			<Button variant="ghost" onclick={() => (p.screen = 'xroute')}>К настройке прокси</Button>
			<Button variant="ghost" onclick={() => void p.attempt(p.toServer)}>К серверам</Button>
		</FootBar>
	{:else if p.screen === 'install' && p.progress?.failure}
		<!-- C234: при ошибке сборки образа показываем «Полный вывод сборки» и догрузку начала,
		     как на экране обновления; для других шагов — прежние «подробности». -->
		{@const installImageFail = p.progress.failure.step === 'image'}
		<h2>{p.progress.failure.message}</h2>
		<p class="ins-sub">{p.progress.failure.advice}</p>
		{#if p.progress.steps?.some((s) => s.status === 'done')}
			<Notice>Сделанное раньше осталось на месте — повтор начнётся с этого шага.</Notice>
		{/if}
		{#if p.askRollback}
			{@render removeBox('Да, откатить', '')}
		{:else}
			<FootBar>
				<Button variant="colored" onclick={() => void p.attempt(() => p.install())}>Повторить</Button>
				<Button variant="ghost" onclick={() => (p.askRollback = true)}>Откатить установку</Button>
				<TextButton class="link under" onclick={() => (p.showLog = !p.showLog)}
					>{p.showLog
						? 'Скрыть вывод сборки'
						: installImageFail
							? 'Полный вывод сборки'
							: 'подробности'}</TextButton
				>
			</FootBar>
		{/if}
		{#if p.showLog}
			{#if installImageFail}
				{#if p.logTruncated && !p.logStartShown}
					<div class="ins-log-head mt-16">
						<TextButton
							class="link under"
							disabled={p.logLoading}
							onclick={() => void p.loadEarlierBuildLog()}
							>{p.logLoading ? 'Загружаем начало…' : 'Загрузить начало'}</TextButton
						>
					</div>
				{/if}
				{#if p.logError}<Hint class="mt-8">{p.logError}</Hint>{/if}
				<CommandLog text={p.shownBuildLog || p.logText} />
			{:else}
				<CommandLog text={p.logText} />
			{/if}
		{/if}
	{:else if p.screen === 'install'}
		<h2>Ставим</h2>
		<StepList meter class="ins-stage-steps" steps={p.progress?.steps ?? []} />
		<FootBar>
			<TextButton class="link under" onclick={() => (p.showLog = !p.showLog)}>
				показать, что выполняется
			</TextButton>
			<span class="ins-dim ins-push">Окно можно свернуть</span>
		</FootBar>
		{#if p.showLog}
			<CommandLog text={p.logText} />
		{/if}
	{:else if p.screen === 'done' && p.progress}
		<h2>Wynd работает</h2>
		<p class="ins-sub">Проверка прошла: сайт открывается, сертификат действует.</p>
		{#if p.askRollback}
			{@render removeBox('Да, убрать', p.plan?.domain ?? '')}
			{#if p.showLog && p.rollbackLog.length}
				<CommandLog text={p.logText} />
			{/if}
		{:else if p.progress.link}
			<Label>Ссылка первого запуска — для вас, одна</Label>
			<Notice mono>{p.progress.link}</Notice>
			<p class="ins-sub mt">
				По ней вы станете администратором сервера и создадите первый круг. Никому её не передавайте.
			</p>
			<FootBar>
				<Button variant="colored" onclick={() => void api.OpenLink(p.progress?.link ?? '')}>
					Открыть в браузере
				</Button>
				<Button variant="ghost" onclick={() => void p.copyLink()}>
					{p.copied ? 'Скопировано' : 'Скопировать'}
				</Button>
				<Button variant="ghost" onclick={() => void p.attempt(p.toServer)}>К серверу</Button>
				<TextButton class="link under ins-push" onclick={() => (p.askRollback = true)}>
					Убрать Wynd
				</TextButton>
			</FootBar>
		{:else}
			<Notice>
				Этот сервер уже настроен: администратор у него есть, ссылки первого запуска нет. Откройте
				сайт и войдите как обычно.
			</Notice>
			<FootBar>
				<Button variant="colored" onclick={() => void api.OpenLink(p.progress?.site ?? '')}>
					Открыть {p.plan?.domain}
				</Button>
				<Button variant="ghost" onclick={() => void p.attempt(p.toServer)}>К серверу</Button>
				<TextButton class="link under ins-push" onclick={() => (p.askRollback = true)}>
					Убрать Wynd
				</TextButton>
			</FootBar>
		{/if}
	{:else if !p.inspection}
		<h2>Что на сервере</h2>
		<p class="ins-sub">Только смотрим — ничего не меняем.</p>
		<p class="ins-dim">Осматриваем…</p>
	{:else if !p.inspection.ok}
		<h2>Осмотр не удался</h2>
		<Notice tone="bad" alert title={p.inspection.message} text={p.inspection.advice} />
		<FootBar>
			<Button variant="colored" onclick={() => void p.attempt(() => p.toConnect())}
				>Подключиться ещё раз</Button
			>
		</FootBar>
	{:else if p.blocks.length}
		<!-- Итог удаления не теряется, когда новый осмотр нашёл помеху (кадр 5д). -->
		{#if p.rollbackNote}
			<Notice tone="note">{p.rollbackNote}</Notice>
		{/if}
		<h2>Пока ставить нельзя</h2>
		<p class="ins-sub">
			{p.blocks.length === 1 ? 'Мешает одно:' : 'Мешает вот что:'}
		</p>
		{#each p.blocks as block (block.id)}
			<Notice title={block.text} text={block.advice}>
				{#if block.copy}
					<CopyLine
						text={block.copy}
						copied={p.copiedLine === block.copy}
						oncopy={() => void p.copyLine(block.copy ?? '')}
					/>
				{/if}
				{#if block.after}
					<div class="ins-dim">{block.after}</div>
				{/if}
			</Notice>
		{/each}
		<div class="ins-more">
			<TextButton class="link under" onclick={() => (p.showRaw = true)}>
				подробнее, что проверили
			</TextButton>
		</div>
		<FootBar>
			{#if p.blocks.every((b) => b.final)}
				<Button variant="colored" disabled={p.busy} onclick={() => void p.attempt(() => p.toConnect())}>
					Другой сервер
				</Button>
				<Button
					variant="ghost"
					loading={p.busy}
					loadingLabel="Осматриваем…"
					onclick={() => void p.attempt(() => p.inspect())}
				>
					Проверить снова
				</Button>
			{:else}
				<Button
					variant="colored"
					loading={p.busy}
					loadingLabel="Осматриваем…"
					onclick={() => void p.attempt(() => p.inspect())}
				>
					Проверить снова
				</Button>
				<Button variant="ghost" disabled={p.busy} onclick={() => void p.attempt(() => p.toConnect())}>
					Другой сервер
				</Button>
			{/if}
		</FootBar>
	{:else}
		<h2>Что на сервере</h2>
		<p class="ins-sub">Только смотрим — ничего не меняем.</p>
		{#if p.rollbackNote}
			<Notice>{p.rollbackNote}</Notice>
		{/if}
		<MarkRows>
			{#each p.findings as f (f.id)}
				<MarkRow mark={mark(f.level)} tone={f.level}>
					{f.text}{#if f.plan}&nbsp;— <span class="ins-dim"
							>{f.plan}{f.id === 'wynd' ? '.' : ''}</span
						>{/if}
					{#if f.id === 'wynd' && !p.askRollback}
						<TextButton class="link under" onclick={() => (p.askRollback = true)}>
							Убрать Wynd с сервера
						</TextButton>
					{/if}
				</MarkRow>
			{/each}
		</MarkRows>
		{#each p.staleCerts as f (f.id)}
			{@render certStaleText(f)}
			<div class="ins-svcbar">
				{@render certStaleButton(f)}
			</div>
		{/each}
		{#if p.askRollback}
			{@render removeBox('Да, убрать', p.domainOk ? p.domain : '')}
			{#if p.showLog && p.rollbackLog.length}
				<CommandLog text={p.logText} />
			{/if}
		{/if}
		<Label>Адрес, по которому будут заходить</Label>
		<form
			class="ins-p.domain"
			onsubmit={(e) => {
				e.preventDefault();
				void p.attempt(() => p.checkDomain());
			}}
		>
			<Input
				mono
				class="ins-grow"
				autocomplete="off"
				spellcheck={false}
				placeholder="family.example.ru"
				bind:value={p.domain}
				oninput={() => (p.domainCheck = undefined)}
			/>
			{#if p.domainOk}
				<div class="ins-note">
					<span class="ins-mark ok wide">✓ {p.domainCheck?.text}</span>
				</div>
			{:else}
				<Button
					variant="ghost"
					loading={p.checkingDomain}
					loadingLabel="Проверяем…"
					onclick={() => void p.attempt(() => p.checkDomain())}
				>
					{p.domainCheck ? 'Проверить снова' : 'Проверить'}
				</Button>
			{/if}
		</form>
		{#if p.domainCheck && !p.domainOk}
			<Notice alert title={p.domainCheck.text} text={p.domainCheck.advice} />
		{/if}
		{#if !p.st?.installed}
			<!-- Куда поставить Wynd: по умолчанию /opt/wynd, как у ручной установки. -->
			<Label>Каталог на сервере</Label>
			<FieldLine style="margin-bottom: 0">
				<Input id={installDirectoryID} aria-label="Каталог на сервере" class="ins-grow" mono autocomplete="off" spellcheck={false} bind:value={p.installRoot} />
				<Button variant="ghost" disabled={!directoryAvailable || p.planning} loading={directories.opening} onclick={() => void directories.open(p.installRoot)}>
					Выбрать…
				</Button>
			</FieldLine>
			{#if !directories.selected && directories.error}
				<Notice tone="bad" alert>{directories.error}</Notice>
			{/if}
			{#if p.canOfferPush}
				<FieldLine style={p.pushEnabled ? 'display: grid; grid-template-columns: max-content minmax(0, 1fr); margin-bottom: 0' : ''}>
					<Checkbox native style="margin-top: 0" bind:checked={p.pushEnabled}>Сервер уведомлений Wynd Push</Checkbox>
					{#if p.pushEnabled}
						<Input
							aria-label="Домен сервера уведомлений"
							aria-describedby={`push-domain-advice-${profile.id}`}
							mono
							autocomplete="off"
							spellcheck={false}
							placeholder="example.net"
							bind:value={p.pushDomain}
						/>
						<Hint style="grid-column: 2; margin: 0">
							<span id={`push-domain-advice-${profile.id}`}>Домен должен указывать на этот сервер.</span>
						</Hint>
					{/if}
				</FieldLine>
			{/if}
		{/if}
		<FootBar>
			<Button
				variant={p.canPlan ? 'colored' : 'off'}
				loading={p.planning}
				loadingLabel="Составляем план…"
				onclick={() => p.toPlanChoice()}
			>
				Дальше — план
			</Button>
			<Button variant="ghost" onclick={() => void p.attempt(() => p.toConnect())}>Другой сервер</Button>
			{#if !p.domainOk}
				<span class="ins-dim">Сначала укажите адрес сайта</span>
			{/if}
			<TextButton class="link under" onclick={() => (p.showRaw = true)}>
				подробнее, что проверили
			</TextButton>
		</FootBar>
	{/if}
	{#if !p.occupied && (p.screen === 'server' || p.screen === 'new' || p.screen === 'offline' || p.screen === 'connect')}
	<FootBar class="ins-profile-tools"
		><TextButton
			class="link under"
			disabled={p.occupied || p.moving || Boolean(profile.reserved_by)}
			onclick={onedit}>Изменить доступ</TextButton
		><TextButton
			class="link under"
			disabled={p.occupied || p.moving || Boolean(profile.reserved_by)}
			onclick={onforget}>Убрать из списка</TextButton
		>{#if p.screen === 'server' && p.page && !p.page.foreign && !p.page.state.move && !p.askRollback}<TextButton
				class="link under"
				disabled={p.occupied || Boolean(p.push?.adding)}
				onclick={() => (p.askRollback = true)}>Убрать Wynd с сервера</TextButton
			>{/if}
	</FootBar>
	{/if}
</main>
{#if directoryAvailable && directories.selected}
	<RawSheet
		title="Выбрать каталог на сервере"
		onclose={() => void closeDirectoryPicker()}
		dismissible={!directories.saving}
		style="position:fixed;inset:50% auto auto 50%;transform:translate(-50%,-50%);width:min(calc(100% - 2 * var(--sp-3)),var(--dlg-max-width));max-height:calc(100% - 2 * var(--sp-3));box-sizing:border-box;z-index:4;gap:var(--sp-2);overflow-y:auto"
	>
		<div class="ins-dim">{profile.name} · {host}</div>
		<MarkRows style="max-block-size: min(240px, 43dvh); overflow: auto; margin: 0">
			{#each directories.rows as folder (folder.path)}
				{@const selected = directories.selected?.path === folder.path}
				{@const expanded = directories.expanded.includes(folder.path)}
				<MarkRow mark="" style={`padding: var(--sp-1) var(--sp-2); padding-inline-start: calc(var(--sp-2) + ${folder.level} * var(--sp-3)); ${selected ? 'background: var(--card);' : ''}`}>
					<FieldLine style="margin: 0">
						<FieldLine style="margin: 0; gap: var(--sp-1)">
							{#if folder.expandable}
								<IconButton
									name={expanded ? 'chev' : 'chevr'}
									size="xs"
									label={`${expanded ? 'Свернуть' : 'Раскрыть'} ${folder.path}`}
									onclick={() => void directories.toggle(folder.path)}
									disabled={directories.saving || Boolean(directories.loadingBranch)}
									style="inline-size: 20px; block-size: 24px; flex: 0 0 20px"
								/>
							{:else}
								<span style="inline-size: 20px; flex: 0 0 20px" aria-hidden="true"></span>
							{/if}
							<Icon name="folder" size="sm" style="color: var(--muted); flex: none" />
						</FieldLine>
						<TextButton
							onclick={() => directories.select(folder)}
							disabled={directories.creating}
							style="min-block-size: 24px; color: inherit; border: 0; text-align: start; overflow-wrap: anywhere"
						>{folder.name}</TextButton>
					</FieldLine>
					{#snippet action()}
						{#if selected}<span class="ins-mark ok" aria-hidden="true">✓</span>{/if}
					{/snippet}
				</MarkRow>
			{/each}
		</MarkRows>
		<FieldLine style="margin: 0">
			<Input aria-label="Выбранный каталог" class="ins-grow" mono readonly value={directories.selected.path} />
			<Button variant="ghost" disabled={directories.creating || Boolean(directories.loadingBranch)} onclick={() => void beginDirectoryCreation()}>Новая папка</Button>
		</FieldLine>
		{#if directories.creating}
			<div>
				<Label style="margin: 0 0 var(--sp-1)">Имя новой папки</Label>
				<Input id={newFolderID} aria-label="Имя новой папки" autocomplete="off" spellcheck={false}
					disabled={directories.saving} bind:value={directories.name} oninput={() => (directories.error = '')} />
			</div>
		{:else if !directories.selected.canSelect}
			<Hint style="margin: 0">Это общий каталог. Выберите или создайте в нём пустую папку.</Hint>
		{/if}
		{#if directories.error}
			<Notice tone="bad" alert>{directories.error}</Notice>
		{:else if directories.loadingBranch}
			<Hint style="margin: 0">Читаем список папок…</Hint>
		{:else if directories.truncated && !directories.creating}
			<Hint style="margin: 0">Показана часть папок. Полный путь можно ввести в форме установки.</Hint>
		{/if}
		<FootBar style="margin-top: var(--sp-2)">
			{#if directories.creating}
				<Button variant="colored" disabled={!directories.name.trim() || Boolean(directories.loadingBranch)}
					loading={directories.saving} loadingLabel="Создаём…" onclick={() => void directories.create()}>Создать</Button>
				<Button variant="ghost" disabled={directories.saving} onclick={() => directories.cancelCreation()}>Отмена</Button>
			{:else}
				<Button variant="colored" disabled={!directories.selected.canSelect} onclick={chooseInstallDirectory}>Выбрать папку</Button>
				<Button variant="ghost" onclick={() => void closeDirectoryPicker()}>Отмена</Button>
			{/if}
		</FootBar>
	</RawSheet>
{/if}
{#if p.showRaw && p.inspection}
	<RawSheet
		parts={p.rawParts}
		copied={p.copiedRaw}
		oncopy={() => void p.copyRaw()}
		onclose={() => (p.showRaw = false)}
	/>
{/if}
