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
	// Текст поля адреса, по которому завершена последняя проверка. Пока текст в поле
	// не совпадает с проверенным, «Получить код» не должна уводить на старый сервер.
	let checkedAddress = $state('');
	let email = $state('');
	let origin = $state('');
	let instance = $state<InstanceInfo | undefined>();
	let loading = $state(false);
	let serverConnection = $state<ServerConnection>();
	let serverError = $state('');
	let checkGeneration = 0;
	let error = $state('');
	let linkPicker: FilePicker | undefined = $state();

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
	// (C240).
	let serverCorsBlocked = $state(false);
	// «Устарел» по версии — предупреждение, а не запрет (решение владельца 31.12).
	// Кнопку гасит только недоступность сервера или реально закрытый браузером CORS.
	const canSendCode = $derived(
		address.trim() !== '' &&
			address.trim() === checkedAddress &&
			instance !== undefined &&
			(!serverConnection || (serverConnection === 'outdated' && !serverCorsBlocked))
	);

	async function checkServer() {
		const generation = ++checkGeneration;
		const snapshot = address.trim();
		serverError = '';
		const resolved = resolveServerOrigin(address);
		if (resolved !== origin || !snapshot) instance = undefined;
		if (!snapshot) {
			origin = '';
			serverConnection = undefined;
			serverCorsBlocked = false;
			checkedAddress = '';
			return;
		}
		serverConnection = 'checking';
		// Окно для компьютера: новый адрес сначала разрешается для /__srv,
		// иначе проверка ушла бы в чужой сервер напрямую и упёрлась в CORS.
		if (resolved) await allowDesktopServer(address);
		const known = instance;
		const card = await loadServerCard(resolved);
		if (generation !== checkGeneration) return;
		// Пока шла проверка, человек успел дописать адрес — ответ относится к
		// старому тексту и не включает «Получить код».
		if (snapshot !== address.trim()) return;
		origin = resolved;
		instance = card.info ?? known;
		serverConnection = card.connection;
		serverCorsBlocked = card.corsBlocked === true;
		checkedAddress = snapshot;
		if (card.connection === 'unavailable') {
			serverError = instance
				? 'Сервер не отвечает — попробуйте позже'
				: 'Сервер не отвечает — проверьте адрес';
		}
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
		// «Перейти на новый сервер» с баннера переехавшего круга (3.15) или
		// возврат из камеры: адрес приходит с собой и сразу проверяется.
		const preset = page.url.searchParams.get('server');
		if (preset) {
			adding = true;
			address = displayHost(preset);
			const linkEmail = page.url.searchParams.get('email');
			if (linkEmail) email = linkEmail;
			void checkServer();
			return;
		}
		// Из «Серверов» путь «адрес — проверка — почта — код» начинается с пустого
		// поля без автоподстановки текущего хоста (контракт владельца 01.01.2027).
		// На входе на свой сервер (не adding) текущий сервер проверяется сразу, как прежде.
		if (!adding && typeof window !== 'undefined') {
			address = displayHost('');
			void checkServer();
		}
	});

	const foreignLinkError = (serverOrigin: string) =>
		`Ссылка ведёт на другой сервер (${serverOrigin}) — откройте её там`;

	// Единый разбор ссылки в одном поле (план 88): вставка, ручной ввод по
	// завершении ввода и фото QR идут через одну функцию.
	// Ссылка быстрого входа (план 72) подставляет адрес и почту и запускает ту же
	// проверку сервера; дальше обычный путь «Получить код» после ответа сервера.
	// Возвращает true, если текст разобран как ссылка и проверка адреса уже инициирована.
	function routeLinkText(text: string): boolean {
		const trimmed = text.trim();
		if (!trimmed) return false;
		const login = loginLinkTarget(trimmed);
		if (login) {
			error = '';
			address = displayHost(login.origin);
			email = login.email;
			void checkServer();
			return true;
		}
		const foreign = foreignWyndLinkOrigin(trimmed);
		if (foreign) {
			error = foreignLinkError(foreign);
			return true;
		}
		const path = parseWyndLink(trimmed);
		if (path) {
			error = '';
			void goto(path);
			return true;
		}
		return false;
	}

	function onFieldInput() {
		error = '';
		if (address.trim() !== checkedAddress) checkedAddress = '';
	}

	// Завершение ввода (change, blur или Enter): если введена ссылка — разбираем
	// её; иначе проверяем введённый адрес.
	let commitInTick = false;
	function onFieldCommit() {
		if (commitInTick) return;
		commitInTick = true;
		queueMicrotask(() => (commitInTick = false));
		if (routeLinkText(address)) return;
		void checkServer();
	}

	function onFieldPaste(event: ClipboardEvent) {
		const text = event.clipboardData?.getData('text') ?? '';
		if (!text.trim()) return;
		if (routeLinkText(text)) {
			event.preventDefault();
			return;
		}
		// Обычный адрес вставляется в позицию курсора и сразу проверяется.
		event.preventDefault();
		const input = event.currentTarget as HTMLInputElement;
		const start = input.selectionStart ?? address.length;
		const end = input.selectionEnd ?? address.length;
		address = address.slice(0, start) + text + address.slice(end);
		input.setSelectionRange(start + text.length, start + text.length);
		void checkServer();
	}

	function onFieldKeydown(event: KeyboardEvent) {
		if (event.key !== 'Enter') return;
		event.preventDefault();
		onFieldCommit();
	}

	async function onLinkImageSelected(file: File) {
		error = '';
		try {
			const text = await decodeQrFromFile(file);
			if (routeLinkText(text)) return;
			// Камера и фото идут через тот же разбор, что вставка и ручной ввод.
			address = text.trim();
			void checkServer();
		} catch {
			error = 'Не удалось прочитать код — попробуйте другое фото';
		}
	}

	async function onSubmit() {
		error = '';
		// Проверка состояния — не только у кнопки: Enter в поле идёт сюда же.
		if (!canSendCode) return;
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
	// Временный выбор кандидата плашки пустого адреса для съёмки кадров (?ep=a|b|c).
	// После выбора владельцем останется только выбранный вариант без параметра.
	const ep = $derived(page.url.searchParams.get('ep'));
</script>

{#if adding}
	<FormLayout shell app title="Войти на сервер" onback={navigateBack} centered>
		<!-- Плашка ответа над полем — та же принятая основа 03.12, что на
		     стартовых экранах обёрток. Резерв высоты теперь несёт ServerPlate
		     (план 85): поле и кнопки не прыгают при появлении состояния. -->
		<ServerPlate
			state={serverConnection ?? (instance ? 'ready' : serverError ? 'unavailable' : 'empty')}
			name={instance ? instance.name : 'Сервер'}
			subtitle={instance ? serverAddress : address || serverAddress}
			detail={instance ? registrationCaption(instance.registration_mode) : undefined}
			gdpr={instance?.allow_name_erasure}
			top={14}
		>
			{#if ep && !address.trim()}
				{#if ep === 'a'}
					<ServerRow
						name="Адрес сервера"
						subtitle="Домен или ссылка-приглашение"
						detail="Проверим сервер и покажем его здесь"
						variant="placeholder-dashed"
						card
						top={14}
					/>
				{:else if ep === 'b'}
					<ServerRow
						name="Сервер пока не указан"
						subtitle="Введите адрес или приглашение"
						detail="Название и режим входа появятся здесь"
						variant="placeholder"
						card
						top={14}
					/>
				{:else if ep === 'c'}
					<ServerRow
						name="Сервер для входа"
						subtitle="Вставьте адрес или ссылку в поле ниже"
						detail="Или отсканируйте QR-код кнопкой ниже"
						card
						top={14}
					/>
				{/if}
			{/if}
		</ServerPlate>
		<!-- Состояние несёт сама плашка: текста ошибки под ней нет (10.12). -->
		<Label>Адрес сервера или приглашение</Label>
		<Input
			active
			mono
			small
			type="text"
			spellcheck="false"
			placeholder="wynd.example.org"
			aria-label="Адрес сервера или приглашение"
			autocomplete="off"
			bind:value={address}
			oninput={onFieldInput}
			onchange={onFieldCommit}
			onblur={onFieldCommit}
			onpaste={onFieldPaste}
			onkeydown={onFieldKeydown}
		/>
		{#if blocked}
			<Hint class="mt-16">
				{instance?.registration_mode === 'invite'
					? 'Для регистрации нужна ссылка-приглашение.'
					: 'Регистрация на этом сервере закрыта.'}
				Если вы уже на этом сервере — войдите своей почтой.
			</Hint>
		{:else}
			<!-- Доверие серверу — рядом с адресом сервера, до поля почты (решение владельца 01.01). -->
			<Hint>
				Сервер хранит данные незашифрованными. Выбирайте сервер, которому доверяете, или
				<a class="under" href={sourceUrl(origin)}>запустите свой</a>.
			</Hint>
		{/if}
		<Label class="mt-16">Почта</Label>
		<Input
			active
			type="email"
			autocomplete="email"
			bind:value={email}
			onkeydown={enterSubmit(onSubmit)}
		/>
		{#if !blocked}
			<Hint>Пришлём код для входа. Пароля нет.</Hint>
		{/if}
		<!-- То же действие, что «Получить код» на остальных формах входа:
		     закрыт приём новых, но своя учётка входит почтой. stableHeight — чтобы
		     рамка пассивного состояния не меняла высоту группы при центрировании (как план 85). -->
		<Button stableHeight {loading} disabled={!canSendCode} onclick={onSubmit}>Получить код</Button>
		<!-- QR-кнопки — тем же путём, что и поле выше: сканер (`from=join`) возвращает
		     login-ссылку в адрес и почту этой формы, приглашение открывает штатно, чужой код
		     даёт ту же подсказку «Ссылка ведёт на другой сервер…»; фото — onLinkImageSelected. -->
		<Button class="mt-16" variant="ghost" onclick={() => goto('/invite/scan?from=join')}
			>Сканировать QR-код</Button
		>
		<Button variant="ghost" onclick={() => linkPicker?.open()}>Фото с QR-кодом</Button>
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
