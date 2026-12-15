<script lang="ts">
	import { navigateBack } from '$lib/navigation/up';
	import FilePicker from '$ui/forms/FilePicker.svelte';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import Button from '$ui/forms/Button.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import Input from '$ui/forms/Input.svelte';
	import Label from '$ui/forms/Label.svelte';
	import ServerRow from '$ui/data/ServerRow.svelte';
	import ServerPlate from '$ui/data/ServerPlate.svelte';
	import FormLayout from '$lib/layouts/FormLayout.svelte';
	import { enterSubmit } from '$lib/a11y/enter';
	import { addressErrorHint, flowForJoin, sendAuthCode, type InstanceInfo } from '$lib/auth/auth';
	import {
		decodeQrFromFile,
		foreignWyndLinkOrigin,
		loginLinkTarget,
		parseWyndLink
	} from '$lib/auth/links';
	import { displayHost, resolveServerOrigin } from '$lib/auth/origin';
	import { INVALID_EMAIL_HINT, isValidParticipantEmail } from '$lib/auth/email';
	import { loadPendingAuth, savePendingAuth } from '$lib/auth/pending';
	import { loadSessions } from '$lib/session/session.svelte';
	import { allowDesktopServer } from '$lib/desktop/servers';
	import { ADD_SERVER_IN_APP } from '$lib/session/addServer';
	import {
		loadServerCard,
		registrationCaption,
		type ServerConnection
	} from '$lib/instance/serverCard';
	import { sourceUrl } from '$lib/instance/source.svelte';

	let address = $state('');
	let email = $state('');
	let origin = $state('');
	let instance = $state<InstanceInfo | undefined>();
	let loading = $state(false);
	let checking = $state(false);
	let serverConnection = $state<ServerConnection>();
	let serverError = $state('');
	let checkGeneration = 0;
	let error = $state('');
	let linkPicker: FilePicker | undefined = $state();
	let linkText = $state('');

	// Два экрана на одном адресе. С «Войти» (1.6) — учётка на этом сервере:
	// приложение открыто с него, адрес не спрашиваем. Из «Серверов»
	// («Войти на сервер») — другой сервер: адрес, почта и поле для ссылки.
	// Вошедший сюда попадает только добавлять — так режим переживает возврат
	// со сканера и с экрана кода, где `from` уже нет.
	let adding = $state(page.url.searchParams.get('from') === 'servers');
	let ready = $state(false);

	// Из «Серверов» назад — туда же: «/» у вошедшего перекидывает в список
	// кругов, и путь обратно терялся.

	const blocked = $derived(instance ? instance.registration_mode !== 'open' : false);

	// Код просит только сервер, который ответил по делу. Имя сервера приходит
	// и из снимка в кеше (C100): при недоступном сервере `instance` заполнен, и
	// по одному ему кнопка стояла тёмной под плашкой «Сервер не отвечает»
	// (C240). «Устарел» (C123) тоже не пускает: вход с этого адреса не откроется.
	const canSendCode = $derived(
		instance !== undefined && serverConnection !== 'unavailable' && serverConnection !== 'outdated'
	);

	async function checkServer() {
		const generation = ++checkGeneration;
		serverError = '';
		const resolved = resolveServerOrigin(address);
		if (resolved !== origin) instance = undefined;
		if (!resolved && !address.trim()) {
			origin = '';
			checking = false;
			serverConnection = undefined;
			return;
		}
		checking = true;
		serverConnection = 'checking';
		// Окно для компьютера: новый адрес сначала разрешается для /__srv,
		// иначе проверка ушла бы в чужой сервер напрямую и упёрлась в CORS.
		if (resolved) await allowDesktopServer(address);
		const known = instance;
		const card = await loadServerCard(resolved);
		if (generation !== checkGeneration) return;
		origin = resolved;
		instance = card.info ?? known;
		serverConnection = card.connection;
		if (card.connection === 'unavailable') {
			serverError = instance
				? 'Сервер не отвечает — попробуйте позже'
				: 'Сервер не отвечает — проверьте адрес';
		} else if (card.connection === 'outdated') {
			// Старый сервер без CORS (C123): слышен, но входу с чужого адреса
			// мешает его версия — понятная причина вместо «не отвечает».
			serverError = 'Сервер работает, но его Wynd устарел. Обновите сервер — и вход откроется.';
		}
		checking = false;
	}

	onMount(async () => {
		if (!adding) adding = (await loadSessions()).length > 0;
		// C69: в браузере второй сервер не добавляют — старые закладки и
		// «Назад» ведут на «Серверы», а не на форму, которая не сработает.
		// В приложениях (окно, Android) добавление работает.
		if (adding && !ADD_SERVER_IN_APP) {
			void goto('/settings/servers', { replaceState: true });
			return;
		}
		ready = true;
		const pending = loadPendingAuth();
		if (pending?.flow === 'register') {
			email = pending.email;
			if (adding && pending.origin) {
				address = displayHost(pending.origin);
				void checkServer();
				return;
			}
		}
		// «Перейти на новый сервер» с баннера переехавшего круга (3.15): адрес
		// приходит с собой.
		const preset = page.url.searchParams.get('server');
		if (preset) {
			adding = true;
			address = displayHost(preset);
			const linkEmail = page.url.searchParams.get('email');
			if (linkEmail) email = linkEmail;
			void checkServer();
			return;
		}
		if (typeof window !== 'undefined') {
			address = displayHost('');
			void checkServer();
		}
	});

	const foreignLinkError = (origin: string) =>
		`Ссылка ведёт на другой сервер (${origin}) — откройте её там`;

	// Ссылка подключения устройства (план 72): добавление сервера — адрес и
	// почта заполняются, интерфейс не меняется. Возвращает, обработана ли.
	function applyLoginLink(text: string): boolean {
		const link = loginLinkTarget(text);
		if (!link) return false;
		error = '';
		address = displayHost(link.origin);
		email = link.email;
		void checkServer();
		return true;
	}

	function onAddressPaste(event: ClipboardEvent) {
		const text = event.clipboardData?.getData('text') ?? '';
		if (applyLoginLink(text)) {
			event.preventDefault();
			return;
		}
		const foreign = foreignWyndLinkOrigin(text);
		if (foreign) {
			event.preventDefault();
			error = foreignLinkError(foreign);
			return;
		}
		const path = parseWyndLink(text);
		if (!path) return;
		event.preventDefault();
		goto(path);
	}

	// Своё поле для ссылки (план 46, C5): в PWA ссылку из мессенджера
	// приложение не перехватывает — её копируют и вставляют сюда.
	function openLinkText(text: string) {
		const trimmed = text.trim();
		if (!trimmed) return;
		error = '';
		const foreign = foreignWyndLinkOrigin(trimmed);
		if (foreign) {
			error = foreignLinkError(foreign);
			return;
		}
		const path = parseWyndLink(trimmed);
		if (path) goto(path);
		else error = 'Это не ссылка-приглашение Wynd';
	}

	function onLinkPaste(event: ClipboardEvent) {
		const text = event.clipboardData?.getData('text') ?? '';
		if (!text.trim()) return;
		event.preventDefault();
		linkText = text.trim();
		openLinkText(linkText);
	}

	async function onLinkImageSelected(file: File) {
		error = '';
		try {
			const text = await decodeQrFromFile(file);
			if (applyLoginLink(text)) return;
			const path = parseWyndLink(text);
			const foreign = foreignWyndLinkOrigin(text);
			if (path) goto(path);
			else if (foreign) error = foreignLinkError(foreign);
			else error = 'В коде нет ссылки Wynd';
		} catch {
			error = 'Не удалось прочитать код — попробуйте другое фото';
		}
	}

	async function onSubmit() {
		error = '';
		// Проверка состояния — не только у кнопки: Enter в поле идёт сюда же.
		if (!instance || serverConnection === 'unavailable' || serverConnection === 'outdated') return;
		const trimmed = email.trim();
		if (!trimmed) {
			error = 'Введите почту';
			return;
		}
		if (!isValidParticipantEmail(trimmed)) {
			error = INVALID_EMAIL_HINT;
			return;
		}
		// Сервер новых не принимает — но своя учётка на нём входит почтой
		// (план 46, C4): закрыт приём новых, а не вход своих.
		const known = instance;
		if (!known) return;
		const joinFlow = flowForJoin(known.registration_mode, false);
		const flow = joinFlow === 'closed' ? 'login' : joinFlow;
		loading = true;
		try {
			const pending = {
				origin,
				email: trimmed,
				flow,
				instanceName: known.name,
				codeDelivery: known.code_delivery ?? 'mail'
			};
			await sendAuthCode(pending);
			savePendingAuth({ ...pending, codeSentAt: Date.now() });
			goto('/auth/code');
		} catch (err) {
			error = addressErrorHint(err);
		} finally {
			loading = false;
		}
	}

	const serverAddress = $derived(displayHost(origin));
</script>

{#if adding}
	<FormLayout shell app title="Войти на сервер" onback={navigateBack}>
		<!-- Плашка ответа над полем — та же принятая основа 03.12, что на
		     стартовых экранах обёрток. Резерв высоты теперь несёт ServerPlate
		     (план 85): поле и кнопки не прыгают при появлении состояния. -->
		<ServerPlate
			state={checking ? 'checking' : instance ? 'ready' : serverError ? 'unavailable' : 'empty'}
			name={instance ? instance.name : 'Сервер'}
			subtitle={instance ? serverAddress : address || serverAddress}
			detail={instance ? registrationCaption(instance.registration_mode) : undefined}
			gdpr={instance?.allow_name_erasure}
		/>
		<!-- Состояние несёт сама плашка: текста ошибки под ней нет (10.12). -->
		<Label>Адрес сервера</Label>
		<Input
			active
			mono
			small
			type="text"
			spellcheck="false"
			bind:value={address}
			onchange={checkServer}
			onblur={checkServer}
			onpaste={onAddressPaste}
		/>
		{#if blocked}
			<Hint class="mt-16">
				{instance?.registration_mode === 'invite'
					? 'Для регистрации нужна ссылка-приглашение.'
					: 'Регистрация на этом сервере закрыта.'}
				Если вы уже на этом сервере — войдите своей почтой.
			</Hint>
			<Label class="mt-16">Почта</Label>
			<Input
				active
				type="email"
				autocomplete="email"
				bind:value={email}
				onkeydown={enterSubmit(onSubmit)}
			/>
			<!-- То же действие, что «Получить код» на остальных формах входа:
			     закрыт приём новых, но своя учётка входит почтой. -->
			<Button {loading} onclick={onSubmit}>Получить код</Button>
		{:else}
			<Label class="mt-16">Почта</Label>
			<Input
				active
				type="email"
				autocomplete="email"
				bind:value={email}
				onkeydown={enterSubmit(onSubmit)}
			/>
			<Hint>Пришлём код для входа. Пароля нет.</Hint>
			<Button {loading} disabled={!canSendCode} onclick={onSubmit}>Получить код</Button>
			<Hint>
				Сервер хранит данные незашифрованными. Выбирайте сервер, которому доверяете, или
				<a class="under" href={sourceUrl(origin)}>запустите свой</a>.
			</Hint>
		{/if}
		{#if instance && instance.registration_mode !== 'closed'}
			<Label class="mt-16">Есть приглашение</Label>
			<Input
				active
				mono
				small
				type="text"
				spellcheck="false"
				placeholder="вставьте ссылку"
				bind:value={linkText}
				onpaste={onLinkPaste}
				onchange={() => openLinkText(linkText)}
			/>
			{#if blocked}
				<Hint>Ссылку в круг даёт любой его участник, на сервер — тот, кто его держит.</Hint>
			{/if}
			<!-- Камерой — как на «Приглашении» (2.8); фото — если код прислали картинкой. -->
			<Button class="mt-16" variant="ghost" onclick={() => goto('/invite/scan?from=join')}
				>Сканировать QR-код</Button
			>
			<Button variant="ghost" onclick={() => linkPicker?.open()}>Фото с QR-кодом</Button>
		{/if}
		{#if error}
			<Hint class="mt-8">{error}</Hint>
		{/if}
	</FormLayout>
{:else}
	<FormLayout shell app title="Регистрация" onback={navigateBack}>
		{#if !ready}
			<!-- режим ещё не известен: пусто, а не форма, которая сменится -->
		{:else if !instance && serverError}
			<!-- Сервер не ответил: режим регистрации неизвестен, форма бессмысленна. -->
			<ServerRow name="Сервер" subtitle={address || serverAddress} connection="unavailable" card />
		{:else if instance && blocked}
			<ServerRow
				name={instance.name}
				subtitle={serverAddress}
				detail={registrationCaption(instance.registration_mode)}
				connection={serverConnection}
				card
				gdpr={instance.allow_name_erasure}
			/>
			<Hint class="mt-16">
				{instance.registration_mode === 'invite'
					? 'Для регистрации нужна ссылка-приглашение.'
					: 'Регистрация на этом сервере закрыта.'} Если вы уже на этом сервере, вернитесь и войдите почтой.
			</Hint>
			{#if instance.registration_mode === 'invite'}
				<Button variant="ghost" onclick={() => goto('/invite?from=login')}
					>У меня есть приглашение</Button
				>
			{/if}
		{:else}
			{#if instance}
				<ServerRow
					name={instance.name}
					subtitle={serverAddress}
					detail={registrationCaption(instance.registration_mode)}
					connection={serverConnection}
					card
					gdpr={instance.allow_name_erasure}
				/>
			{:else}
				<!-- Пока идёт проверка, форма уже на месте: человек всё равно ждёт ответа
				     и может вводить почту. Недоступна только кнопка. Карточка той же
				     высоты, что и после ответа, — почта не прыгает. -->
				<ServerRow name="Сервер" subtitle={address || serverAddress} connection="checking" card />
			{/if}
			<Label class="mt-16">Почта</Label>
			<Input
				active
				type="email"
				autocomplete="email"
				bind:value={email}
				onkeydown={enterSubmit(onSubmit)}
			/>
			<Hint>Пришлём код для входа. Пароля нет.</Hint>
			<Button {loading} disabled={!canSendCode} onclick={onSubmit}>Получить код</Button>
			<Hint>
				Сервер хранит данные незашифрованными. Присоединение к этому серверу означает, что вы
				доверяете его администратору.
			</Hint>
		{/if}
		<!-- Состояние сервера несёт карточка («Сервер не отвечает»,
		     «Сервер устарел»); подсказка — только ошибки формы и отправки. -->
		{#if error}
			<Hint class="mt-8">{error}</Hint>
		{/if}
	</FormLayout>
{/if}

<FilePicker
	bind:this={linkPicker}
	accept="image/*"
	onfiles={([file]) => void onLinkImageSelected(file)}
/>
