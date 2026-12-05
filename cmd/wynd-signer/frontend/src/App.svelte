<script lang="ts">
	import { onMount, tick } from 'svelte';
	import Button from '$ui/forms/Button.svelte';
	import Input from '$ui/forms/Input.svelte';
	import Label from '$ui/forms/Label.svelte';
	import TextButton from '$ui/forms/TextButton.svelte';
	import FieldLine from '$ui/workshop/FieldLine.svelte';
	import FootBar from '$ui/workshop/FootBar.svelte';
	import MarkRow from '$ui/workshop/MarkRow.svelte';
	import MarkRows from '$ui/workshop/MarkRows.svelte';
	import Notice from '$ui/workshop/Notice.svelte';
	import StepList from '$ui/workshop/StepList.svelte';
	import { backend, watchBatchItem, watchProgress, type BatchItem, type BatchResult, type Check, type Release, type State, type Step } from './api';
	import { batchRow, batchSummary, batchTargets, canStart, currentStep, mergeBatchItem, needsPassword } from './batch';
	import { ReleaseRequests } from './release-requests';
	import { rememberedPassword, rememberPassword } from './session-password';
	import { readReleaseScroll, releaseScrollTarget, type ReleaseScroll } from './release-scroll';
	import { uuid } from '$lib/uuid';
	const requests = new ReleaseRequests(uuid);
	let checkRequest = '';

	// Экраны (docs/visual/workshop.html): 12а — ключа нет, 12б — выпуски,
	// 12в–12г — проверка, подпись и итог на одном экране, 12д — подписан файл;
	// file — пароль для файла на этом компьютере; keys — ключи подписи (план 65);
	// androidcreate — создание ключа Android (план 65); batch — «Подписать всё».
	type Screen = 'create' | 'list' | 'keys' | 'androidcreate' | 'release' | 'file' | 'filedone' | 'batch';
	let screen = $state<Screen>('list');
	let body = $state<HTMLElement>();
	let st = $state<State | undefined>();
	let keyNote = $state('');
	let keyError = $state('');

	// 12а
	let newKey = $state('');
	let pass1 = $state('');
	let pass2 = $state('');
	let creating = $state(false);
	let createError = $state('');
	const mismatch = $derived(pass2 !== '' && pass1 !== pass2);
	const canCreate = $derived([...pass1].length >= 12 && pass1 === pass2 && newKey !== '');

	// 12б
	let releases = $state<Release[]>([]);
	let listing = $state(false);
	let listError = $state('');
	// Опубликованные выпуски свёрнуты одной строкой: подписывать в них нечего,
	// они не должны мешать актуальным черновикам. «показать» раскрывает.
	let showPublished = $state(false);
	let listRequest = 0;

	// «Подписать всё»: все черновики одним проходом. Список снимается при
	// открытии экрана, итог приходит по выпускам, ход показывает текущий этап.
	let batchTargetsList = $state<Release[]>([]);
	let batchItems = $state<BatchItem[]>([]);
	let batchSteps = $state<Record<string, string>>({});
	let batchResult = $state<BatchResult | undefined>();
	let batchPass = $state('');
	let batchRunning = $state(false);
	let batchDone = $state(false);
	let batchWrong = $state(false);
	let batchError = $state('');
	// batchRequest — заявка прохода: по ней отсеиваются чужие сообщения о ходе.
	let batchRequest = '';
	const batchNeedsPass = $derived(needsPassword(batchTargetsList));
	const canBatch = $derived(canStart(batchTargetsList, batchPass, batchRunning));
	const batchFailed = $derived(batchDone && (batchResult?.failed ?? 0) > 0);
	// Полный успех: повторять нечего, пароль в поле больше не нужен.
	const batchSuccess = $derived(batchDone && !batchFailed);
	const batchItem = (tag: string) => batchItems.find((i) => i.tag === tag);

	// 12в, 12г
	let check = $state<Check | undefined>();
	let checking = $state(false);
	let checkError = $state('');
	let selectedRelease = $state<Release | undefined>();
	let checkSteps = $state<Step[]>([]);
	let signSteps = $state<Step[]>([]);
	let releaseDone = $state(false);
	let pass = $state('');
	let wrong = $state(false);
	let signing = $state(false);
	let signError = $state('');
	let published = $state(false);
	let releaseUrl = $state('');
	// detail — итог подписи словами из Go (Android); у exe пусто и работает шаблон ниже.
	let doneDetail = $state('');

	// file, 12д
	let filePath = $state('');
	let fileSize = $state(0);
	let sigPath = $state('');

	// Прокрутка экрана выпуска: подмена содержимого сбрасывает контейнер к началу
	// (WebView теряет позицию при смене высоты и удалении поля). Запоминаем
	// текущее место перед каждой подменой и возвращаем его после; если человек
	// читал у конца, ведём за новыми этапами. Снимок, взятый один раз при
	// нажатии «Подписать», возвращал окно к началу на каждом обновлении этапа.
	let releaseScroll = $state<ReleaseScroll>({ top: 0, atEnd: false });
	function rememberReleaseScroll() {
		if (!body || screen !== 'release') return;
		releaseScroll = readReleaseScroll(body.scrollTop, body.scrollHeight, body.clientHeight);
	}
	function anchorRelease() {
		void tick().then(() => {
			if (!body || screen !== 'release') return;
			body.scrollTop = releaseScrollTarget(
				releaseScroll,
				body.scrollHeight,
				body.clientHeight,
				releaseDone
			);
		});
	}

	onMount(() => watchProgress((p) => {
		// Проход «Подписать всё»: строки идут по тегу, текущий этап — последний
		// снимок по этому выпуску. Чужие заявки отсеиваем.
		if (screen === 'batch') {
			if (batchRequest && p.request_id === batchRequest) {
				batchSteps = { ...batchSteps, [p.tag]: currentStep(p.steps) };
			}
			return;
		}
		if (screen !== 'release' || !requests.acceptsProgress(p, selectedRelease?.tag, check?.check_id)) return;
		if (p.phase === 'check' && checking) {
			rememberReleaseScroll();
			checkSteps = p.steps;
			anchorRelease();
		}
		if (p.phase === 'sign' && signing) {
			rememberReleaseScroll();
			signSteps = p.steps;
			anchorRelease();
		}
	}));

	onMount(() => watchBatchItem((p) => {
		// Итог выпуска приходит, как только выпуск обработан (замечание
		// владельца 05.12.2026): строка сразу получает свой значок, пока
		// остальные ещё идут. Полный итог в конце несёт те же строки.
		if (screen === 'batch' && batchRequest && p.request_id === batchRequest) {
			batchItems = mergeBatchItem(batchItems, p.item);
		}
	}));

	void start();
	async function start() {
		st = await backend().State();
		newKey = st.key_path;
		if (st.key_exists) {
			screen = 'list';
			void list();
		} else {
			screen = 'create';
		}
	}

	function mb(bytes: number): string {
		return Math.max(1, Math.round(bytes / 1024 ** 2)) + ' МБ';
	}
	function day(iso?: string): string {
		if (!iso) return '';
		const d = new Date(iso);
		return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
	}

	async function chooseNewKey() {
		createError = '';
		try {
			const p = await backend().ChooseKeyPlace(newKey);
			if (p) newKey = p;
		} catch (err) {
			createError = String(err);
		}
	}
	// Первый запуск не должен запирать на создании ключа: с 12а открывается
	// утверждённый экран «Ключи подписи», где выбираются уже существующие файлы.
	function toKeys() {
		keyError = '';
		screen = 'keys';
	}
	async function create() {
		if (!canCreate || creating) return;
		creating = true;
		createError = '';
		try {
			const res = await backend().CreateKey(newKey, pass1);
			if (!res.ok) {
				createError = res.message ?? 'Создать ключ не получилось';
				return;
			}
			pass1 = pass2 = '';
			keyNote = `Ключ создан: ${res.path}. Открытый ключ записан в ${res.pub_path} — закоммитьте его.`;
			if (res.message) keyNote += ` ${res.message}`;
			st = await backend().State();
			screen = 'list';
			void list();
		} finally {
			creating = false;
		}
	}

	async function list() {
		const request = ++listRequest;
		listing = true;
		listError = '';
		try {
			const res = await backend().Releases();
			if (request !== listRequest) return;
			if (!res.ok) {
				listError = res.message ?? 'GitHub не ответил';
				return;
			}
			releases = res.releases ?? [];
		} catch (err) {
			if (request === listRequest) listError = String(err);
		} finally {
			if (request === listRequest) listing = false;
		}
	}

	// «Подписать всё» открывается по всем черновикам, какие сейчас в списке.
	// Снимок списка не меняется во время прохода: строки экрана остаются на
	// месте, а сам список за окном обновляется после прохода.
	function openBatch() {
		const targets = batchTargets(releases);
		if (!targets.length) return;
		batchTargetsList = targets;
		batchItems = [];
		batchSteps = {};
		batchResult = undefined;
		// Пароль прошлой подписи в этом окне уже введён — подставляем его.
		batchPass = rememberedPassword();
		batchDone = false;
		batchWrong = false;
		batchError = '';
		batchRunning = false;
		batchRequest = '';
		requests.clear();
		check = undefined;
		selectedRelease = undefined;
		checking = false;
		signing = false;
		screen = 'batch';
		void tick().then(() => body?.scrollTo({ top: 0 }));
	}

	async function runBatch() {
		if (!canBatch) return;
		const request = uuid();
		batchRequest = request;
		// Введённый пароль держим до закрытия окна: повтор прохода и одиночная
		// подпись обойдутся без повторного ввода.
		rememberPassword(batchPass);
		batchRunning = true;
		batchDone = false;
		batchWrong = false;
		batchError = '';
		batchResult = undefined;
		batchItems = [];
		batchSteps = {};
		void tick().then(() => body?.scrollTo({ top: 0 }));
		try {
			const res = await backend().SignAll(
				batchTargetsList.map((r) => r.tag),
				batchPass,
				request
			);
			if (batchRequest !== request) return;
			batchResult = res;
			batchItems = res.items ?? [];
			batchWrong = batchItems.some((i) => i.wrong_password);
			if (!res.ok) batchError = res.message ?? 'Подписать всё не получилось';
			batchDone = true;
			// Список за окном обновляем сразу: возврат «К выпускам» покажет
			// новые состояния, не дожидаясь ручного «Обновить».
			void list();
		} catch (err) {
			if (batchRequest === request) batchError = String(err);
		} finally {
			if (batchRequest === request) batchRunning = false;
		}
	}

	async function otherKey() {
		keyError = '';
		try {
			st = await backend().ChooseKey();
		} catch (err) {
			keyError = String(err);
		}
	}
	// Ключ Android выбирается или создаётся (поле — только там, где применяется);
	// без него пароль и подпись не показываются.
	async function chooseKeystore() {
		keyError = '';
		try {
			st = await backend().ChooseKeystore();
		} catch (err) {
			keyError = String(err);
		}
	}
	let akeyPath = $state('');
	let createReturn = $state<Screen>('release');
	let createPush = $state(false);
	function goAndroidCreate() {
		createReturn = screen === 'keys' ? 'keys' : 'release';
		createPush = (check ?? selectedRelease)?.product === 'push';
		akeyPath = st?.key_store_path ?? '';
		pass1 = pass2 = '';
		createError = '';
		screen = 'androidcreate';
	}
	// Ключ Wynd Push — alias в том же файле .p12: из «Ключей подписи» его
	// можно добавить и при существующем файле ключа Android.
	function goPushCreate() {
		goAndroidCreate();
		createPush = true;
	}
	const canCreateKeystore = $derived([...pass1].length >= 12 && pass1 === pass2 && akeyPath !== '');
	async function chooseKeystorePlace() {
		createError = '';
		try {
			const p = await backend().ChooseKeystorePlace(akeyPath);
			if (p) akeyPath = p;
		} catch (err) {
			createError = String(err);
		}
	}
	async function createKeystore() {
		if (!canCreateKeystore || creating) return;
		creating = true;
		createError = '';
		try {
			const res = createPush
				? await backend().CreatePushKeystore(akeyPath, pass1)
				: await backend().CreateKeystore(akeyPath, pass1);
			if (!res.ok) {
				createError = res.message ?? 'Создать ключ не получилось';
				return;
			}
			pass1 = pass2 = '';
			if (res.message) keyNote = res.message;
			st = await backend().State();
			screen = createReturn;
		} finally {
			creating = false;
		}
	}
	function toList() {
		requests.clear();
		checking = signing = false;
		selectedRelease = undefined;
		check = undefined;
		pass = '';
		wrong = false;
		signError = '';
		doneDetail = '';
		keyNote = '';
		// Проход закончен или покинут: запоздавшие сообщения о ходе уже не нужны.
		batchRequest = '';
		batchRunning = false;
		batchItems = [];
		batchSteps = {};
		batchResult = undefined;
		batchPass = '';
		batchDone = false;
		batchWrong = false;
		batchError = '';
		screen = 'list';
		void list();
	}

	async function openRelease(r: Release) {
		const request = requests.beginCheck();
		checkRequest = request;
		signing = false;
		selectedRelease = r;
		screen = 'release';
		check = undefined;
		checkError = '';
		// Пароль, которым уже подписывали в этом окне, подставляем сам:
		// повторная подпись не должна требовать ввода заново.
		pass = rememberedPassword();
		wrong = false;
		signError = '';
		doneDetail = '';
		checkSteps = [];
		signSteps = [];
		releaseDone = false;
		releaseScroll = { top: 0, atEnd: false };
		checking = true;
		void tick().then(() => body?.scrollTo({ top: 0 }));
		try {
			const result = await backend().CheckRelease(r.tag, request);
			if (!requests.isCurrentCheck(request)) return;
			if (result.request_id !== request || result.tag !== r.tag || !result.check_id) {
				throw new Error('Ответ проверки не соответствует выбранному выпуску');
			}
			rememberReleaseScroll();
			check = result;
			checkSteps = check.steps;
			anchorRelease();
		} catch (e) {
			if (!requests.isCurrentCheck(request)) return;
			checkError = String(e);
			rememberReleaseScroll();
			checkSteps = checkSteps.map((s) => s.status === 'running' ? { ...s, status: 'failed' } : s);
			anchorRelease();
		} finally {
			if (requests.isCurrentCheck(request)) checking = false;
		}
	}
	async function signRelease() {
		// Пароль нужен только для подписи; у уже подписанного черновика его нет.
		if (!check || signing) return;
		if (!pass && !signedDraft) return;
		const tag = check.tag;
		const checkId = check.check_id;
		const originalCheckRequest = checkRequest;
		const request = requests.beginSign();
		rememberReleaseScroll();
		signing = true;
		wrong = false;
		signError = '';
		signSteps = [];
		anchorRelease();
		try {
			const res = await backend().SignRelease(checkId, tag, request, pass);
			if (!requests.isCurrentSign(originalCheckRequest, request)) return;
			rememberReleaseScroll();
			signSteps = res.steps ?? signSteps;
			if (res.wrong_password) {
				wrong = true;
				anchorRelease();
				return;
			}
			if (!res.ok) {
				signError = res.message ?? 'Подписать не получилось';
				anchorRelease();
				return;
			}
			// Подпись удалась: пароль запоминаем до закрытия окна — следующая
			// подпись (в том числе «Подписать всё») обойдётся без ввода.
			rememberPassword(pass);
			published = Boolean(res.published);
			releaseUrl = res.url ?? '';
			doneDetail = res.detail ?? '';
			// Уже подтверждённая подпись видна сразу, даже пока GitHub отвечает.
			++listRequest;
			listing = false;
			releases = releases.map((r) =>
				r.tag === tag ? { ...r, signed: true, draft: !res.published } : r
			);
			releaseDone = true;
			void list();
			anchorRelease();
		} catch (err) {
			if (!requests.isCurrentSign(originalCheckRequest, request)) return;
			signError = String(err);
			rememberReleaseScroll();
			signSteps = signSteps.map((s) => s.status === 'running' ? { ...s, status: 'failed' } : s);
			anchorRelease();
		} finally {
			if (requests.isCurrentSign(originalCheckRequest, request)) signing = false;
		}
	}

	async function pickFile() {
		const p = await backend().PickExe();
		if (!p) return;
		filePath = p;
		fileSize = await backend().FileSize(p);
		pass = rememberedPassword();
		wrong = false;
		signError = '';
		screen = 'file';
	}
	async function signFile() {
		if (!filePath || !pass || signing) return;
		signing = true;
		wrong = false;
		signError = '';
		try {
			const res = await backend().SignFile(filePath, pass);
			if (res.wrong_password) {
				wrong = true;
				return;
			}
			if (!res.ok) {
				signError = res.message ?? 'Подписать не получилось';
				return;
			}
			rememberPassword(pass);
			sigPath = res.path ?? '';
			screen = 'filedone';
		} finally {
			signing = false;
		}
	}

	const version = $derived(selectedRelease?.version ?? check?.tag.replace(/^[a-z]+-v/, '') ?? '');
	// Имя программы, файл выпуска и наличие самообновления приходят из Go:
	// окно не знает, сколько программ в экосистеме и как они называются.
	const productName = $derived(check?.name ?? selectedRelease?.name ?? '');
	const exeFile = $derived(check?.exe ?? selectedRelease?.exe ?? '');
	// Android-подпись ведёт себя иначе (свой ключ, публикация по releaseReady);
	// остальное окно получает из Go.
	const isAndroidProduct = (product?: string) => product === 'android' || product === 'push';
	const isAndroid = $derived(isAndroidProduct((check ?? selectedRelease)?.product));
	// Подписанный APK уже в черновике: подписи не будет — сверка и публикация.
	const signedDraft = $derived(Boolean(check?.signed && check?.draft));
	// 12б: черновики остаются на виду, опубликованные — одной строкой.
	const draftReleases = $derived(releases.filter((r) => r.draft));
	const publishedReleases = $derived(releases.filter((r) => !r.draft));
	const fileName = $derived(filePath.slice(Math.max(filePath.lastIndexOf('\\'), filePath.lastIndexOf('/')) + 1));
	// Этап «Проверяем файлы выпуска» появляется у программ с exe; под ним
	// одинаковыми строками идут все файлы выпуска — Windows-файл и, если они
	// есть, Linux-пакеты. Ключ и описание — ниже. У Android список свой.
	const filesAt = $derived(checkSteps.findIndex((s) => s.id === 'files'));
	const stepsToFiles = $derived(filesAt >= 0 ? checkSteps.slice(0, filesAt + 1) : checkSteps);
	const stepsAfterFiles = $derived(filesAt >= 0 ? checkSteps.slice(filesAt + 1) : []);
</script>

<svelte:window onfocus={() => { if (screen === 'list' && st && !listing) void list(); }} />

<div class="ins">
	<main class="ins-body" bind:this={body}>
		{#if screen === 'create'}
			<!-- Кадр 12а. -->
			<h2>Ключ подписи Wynd</h2>
			<p class="ins-sub">
				Этим ключом подписываются выпуски программ Wynd, которые обновляются сами. Установленная копия
				принимает обновление, только если новая версия подписана этим ключом. Ключ создаётся один раз.
			</p>
			<Label>Пароль ключа</Label>
			<Input type="password" autocomplete="off" bind:value={pass1} />
			<Label>Ещё раз</Label>
			<Input type="password" autocomplete="off" bind:value={pass2} />
			{#if mismatch}<p class="ins-note" role="alert">Пароли не совпадают</p>{/if}
			<p class="ins-note">Не короче 12 знаков. Ключ сохранится зашифрованным этим паролем.</p>
			<Label>Где хранить ключ</Label>
			<FieldLine>
				<Input mono class="ins-grow" bind:value={newKey} />
				<Button variant="ghost" onclick={() => void chooseNewKey()}>Выбрать</Button>
			</FieldLine>
			<Notice tone="bad">
				Сохраните файл ключа и пароль в надёжном месте. Без них уже розданные программы больше не обновить:
				новую версию они не примут.
			</Notice>
			{#if createError}<Notice tone="bad" alert>{createError}</Notice>{/if}
			<FootBar>
				<Button variant={canCreate ? 'colored' : 'off'} loading={creating} loadingLabel="Создаём…" onclick={() => void create()}>Создать ключ</Button>
				<Button variant="ghost" onclick={toKeys}>Уже есть ключи</Button>
			</FootBar>
		{:else if screen === 'list' && st}
			<!-- Кадр 12б. -->
			{#if keyNote}<Notice tone="note">{keyNote}</Notice>{/if}
			<FieldLine>
				<h2 class="ins-grow">Выпуски</h2>
				<Button
					variant={draftReleases.length ? 'colored' : 'off'}
					disabled={!draftReleases.length || listing}
					onclick={openBatch}>Подписать всё</Button
				>
				<Button variant="ghost" disabled={listing} onclick={() => void list()}>{listing ? 'Обновляем…' : 'Обновить'}</Button>
			</FieldLine>
			<p class="ins-sub">
				Ключи подписи
				<TextButton class="link under" onclick={toKeys}>настроить</TextButton>
			</p>
			{#if !st.key_exists}
				<Notice tone="bad" title="Ключ не найден: {st.key_path}">
					<FootBar>
						<Button variant="ghost" onclick={() => void otherKey()}>Выбрать</Button>
						<TextButton class="link under" onclick={() => (screen = 'create')}>создать новый</TextButton>
					</FootBar>
				</Notice>
			{/if}
			{#if keyError}<Notice tone="bad" alert>{keyError}</Notice>{/if}
			{#if listError}<Notice tone="bad" alert>{listError}</Notice>{/if}
			{#snippet releaseRow(r: Release)}
				<MarkRow mark={r.draft ? '●' : '✓'} tone={r.draft ? 'note' : 'ok'}>
					{#if r.url}
						<TextButton class="link under" onclick={() => void backend().OpenLink(r.url ?? '')}>{r.name} {r.version}</TextButton>
					{:else}
						{r.name} {r.version}
					{/if}
					<span class="ins-dim"
						>— {r.draft
							? r.signed
								? 'черновик, подписан'
								: 'черновик, не подписан'
							: `опубликован${r.published_at ? ' ' + day(r.published_at) : ''}, ${r.signed ? 'с подписью' : 'без подписи'}`}</span
					>
					{#snippet action()}
						{#if r.draft && r.signed}
							<!-- Ключ не нужен: подпись уже в выпуске, остаётся проверить и опубликовать. -->
							<TextButton class="link under" onclick={() => void openRelease(r)}>опубликовать</TextButton>
						{:else if !r.signed && (st?.key_exists || (isAndroidProduct(r.product) && st?.key_store_exists))}
							<!-- Android и Wynd Push подписываются своим ключом: ключ Windows им не нужен. -->
							<TextButton class="link under" onclick={() => void openRelease(r)}>подписать</TextButton>
						{/if}
					{/snippet}
				</MarkRow>
			{/snippet}
			<MarkRows class="mt-16 signer-rows">
				{#each draftReleases as r (r.tag)}{@render releaseRow(r)}{/each}
				{#if publishedReleases.length}
					<MarkRow mark={showPublished ? '▾' : '▸'}>
						Опубликованные выпуски
						<span class="ins-dim">— {publishedReleases.length}</span>
						{#snippet action()}
							<TextButton class="link under" onclick={() => (showPublished = !showPublished)}
								>{showPublished ? 'свернуть' : 'показать'}</TextButton
							>
						{/snippet}
					</MarkRow>
					{#if showPublished}
						{#each publishedReleases as r (r.tag)}{@render releaseRow(r)}{/each}
					{/if}
				{/if}
			</MarkRows>
			{#if st.key_exists}
				<MarkRows class="mt-8 signer-rows">
					<MarkRow mark="↓">
						Подписать файл на этом компьютере
						{#snippet action()}
							<TextButton class="link under" onclick={() => void pickFile()}>выбрать</TextButton>
						{/snippet}
					</MarkRow>
				</MarkRows>
			{/if}
		{:else if screen === 'batch'}
			<!-- «Подписать всё»: все черновики проходом; пароль один на все ключи. -->
			<h2>Подписать всё</h2>
			<p class="ins-sub">
				{#if batchNeedsPass}
					Черновики проверяются и подписываются по очереди; выпуски с готовой подписью — только проверяются и
					публикуются. Пароль нужен один раз и на все ключи.
				{:else}
					У всех черновиков подпись уже есть: её проверим и опубликуем, ключ и пароль не нужны.
				{/if}
			</p>
			<MarkRows class="signer-rows">
				{#each batchTargetsList as r (r.tag)}
					{@const row = batchRow(batchItem(r.tag), batchSteps[r.tag])}
					<MarkRow mark={row.mark} tone={row.tone} dim={row.dim}>
						{r.name} {r.version}
						<span class="ins-dim">— {row.note}</span>
					</MarkRow>
				{/each}
			</MarkRows>
			{#if batchNeedsPass && !batchSuccess}
				<Label>Пароль ключа</Label>
				<Input type="password" autocomplete="off" bind:value={batchPass} disabled={batchRunning} />
				{#if batchWrong}<p class="ins-note" role="alert">Пароль не подошёл</p>{/if}
				<p class="ins-note">
					Один пароль на все ключи. Если он подходит к одному ключу и не подходит к другому, выпуски второго
					останутся без подписи.
				</p>
			{/if}
			{#if batchError}<Notice tone="bad" alert>{batchError}</Notice>{/if}
			{#if batchDone}
				<Notice
					tone={batchFailed ? 'bad' : 'note'}
					title={batchFailed ? 'Проход закончен, но не всё готово' : 'Проход закончен'}
				>
					{batchSummary(batchTargetsList, batchResult)}
				</Notice>
			{/if}
			<FootBar>
				{#if batchSuccess}
					<Button variant="colored" onclick={toList}>К выпускам</Button>
				{:else}
					<Button
						variant={canBatch ? 'colored' : 'off'}
						disabled={!canBatch}
						loading={batchRunning}
						loadingLabel="Подписываем…"
						onclick={() => void runBatch()}>{batchDone ? 'Повторить' : 'Подписать всё'}</Button
					>
					<Button variant="ghost" disabled={batchRunning} onclick={toList}>К выпускам</Button>
				{/if}
			</FootBar>
		{:else if screen === 'keys' && st}
			<!-- Ключи подписи: оба ключа в одном месте (решение владельца 2026-11-19). -->
			<h2>Ключи подписи</h2>
			{#if keyNote}<Notice tone="note">{keyNote}</Notice>{/if}
			{#if keyError}<Notice tone="bad" alert>{keyError}</Notice>{/if}
			<MarkRows>
				<MarkRow mark="·">
					Ключ программ под Windows
					<span class="ins-dim">— {st.key_exists ? st.key_path : 'файл не найден'}</span>
					{#snippet action()}
						<TextButton class="link under" onclick={() => void otherKey()}>{st?.key_exists ? 'другой' : 'выбрать'}</TextButton>
						{#if !st?.key_exists}<TextButton class="link under" onclick={() => (screen = 'create')}>создать</TextButton>{/if}
					{/snippet}
				</MarkRow>
			<MarkRow mark="·">
				Ключ программ под Android
				<span class="ins-dim">— {st?.key_store_exists ? st.key_store_path : 'не выбран'}</span>
				{#snippet action()}
					<TextButton class="link under" onclick={() => void chooseKeystore()}>{st?.key_store_exists ? 'другой' : 'выбрать'}</TextButton>
					{#if !st?.key_store_exists}<TextButton class="link under" onclick={goAndroidCreate}>создать</TextButton>{/if}
				{/snippet}
			</MarkRow>
			<MarkRow mark="·">
				Ключ Wynd Push
				<span class="ins-dim"
					>— {st?.push_cert_path
						? st.push_cert_path
						: 'alias wynd-push в файле ключа Android'}</span
				>
				{#snippet action()}
					<TextButton class="link under" onclick={goPushCreate}
						>{st?.push_cert_path ? 'выгрузить' : 'создать'}</TextButton
					>
				{/snippet}
			</MarkRow>
			</MarkRows>
			<p class="ins-note">
				Выпуски всех программ Wynd подписаны: установленная копия принимает обновление, только если
				новая версия подписана тем же ключом. Файлы ключей зашифрованы паролем, пароль спрашивается
				при каждой подписи.
			</p>
			<FootBar>
				<Button variant="ghost" onclick={toList}>К выпускам</Button>
			</FootBar>
		{:else if screen === 'androidcreate'}
			<!-- Создание ключа Android (как 12а, для .p12): пароль, повтор, место хранения.
			     Для Wynd Push — alias wynd-push в том же файле и выгрузка сертификата. -->
			<h2>{createPush ? 'Ключ Wynd Push' : 'Ключ программ под Android'}</h2>
			<p class="ins-sub">
				{#if createPush}
					Этим ключом подписывается Wynd Push (APK). Ключ добавляется в тот же файл .p12, что
					и ключ Android; после создания «Подпись» сохранит сертификат wynd-push.cert.pem —
					он нужен в репозитории wynd-push.
				{:else}
					Этим ключом подписываются выпуски Wynd Android (APK). Установленное приложение принимает
					обновление, только если оно подписано тем же ключом. Ключ создаётся один раз.
				{/if}
			</p>
			<Label>Пароль ключа</Label>
			<Input type="password" autocomplete="off" bind:value={pass1} />
			<Label>Ещё раз</Label>
			<Input type="password" autocomplete="off" bind:value={pass2} />
			{#if mismatch}<p class="ins-note" role="alert">Пароли не совпадают</p>{/if}
			<p class="ins-note">Не короче 12 знаков. Ключ сохранится в файле .p12 этим паролем.</p>
			<Label>Где хранить ключ</Label>
			<FieldLine>
				<Input mono class="ins-grow" bind:value={akeyPath} />
				<Button variant="ghost" onclick={() => void chooseKeystorePlace()}>Выбрать</Button>
			</FieldLine>
			<Notice tone="bad">
				Сохраните файл ключа и пароль в надёжном месте. Без них уже установленные приложения не обновить:
				новую версию они не примут.
			</Notice>
			{#if createError}<Notice tone="bad" alert>{createError}</Notice>{/if}
			<FootBar>
				<Button variant={canCreateKeystore ? 'colored' : 'off'} loading={creating} loadingLabel="Создаём…" onclick={() => void createKeystore()}>Создать ключ</Button>
			</FootBar>
		{:else if screen === 'release'}
			<!-- Проверки, пароль, подпись и итог остаются на одном экране. -->
			<h2>{productName} {version}</h2>
			{#if keyNote}<Notice tone="note">{keyNote}</Notice>{/if}
			{#if keyError}<Notice tone="bad" alert>{keyError}</Notice>{/if}
			<!-- Файлы выпуска — строками прямо под своим этапом: Windows-файл и
			     Linux-пакеты в одном виде, проверка идёт между удостоверением
			     сборки и ключом. Два списка склеиваются швом ins-steps в один,
			     поэтому вёрстка та же, что была. -->
			<StepList steps={stepsToFiles} onlink={(url) => void backend().OpenLink(url)}>
				{#snippet extra()}
					{#if filesAt >= 0 && check}
						<!-- Windows-файл: тот, что выпускается как программа. -->
						<MarkRow
							class="ins-file"
							mark={check.sum_ok && check.attest_ok ? '✓' : '!'}
							tone={check.sum_ok && check.attest_ok ? 'ok' : 'block'}
						>
							{check.exe}
							<span class="ins-dim">— {mb(check.size)}</span>
						</MarkRow>
						{#each check.extra ?? [] as a (a.name)}
							<MarkRow
								class="ins-file"
								mark={a.sum_ok && a.attest_ok ? '✓' : '!'}
								tone={a.sum_ok && a.attest_ok ? 'ok' : 'block'}
							>
								{a.name}
								<span class="ins-dim">— {mb(a.size)}</span>
							</MarkRow>
						{/each}
					{/if}
				{/snippet}
			</StepList>
			{#if stepsAfterFiles.length}
				<StepList steps={stepsAfterFiles} onlink={(url) => void backend().OpenLink(url)} />
			{/if}
			{#if checkError}<Notice tone="bad" alert>{checkError}</Notice>{/if}
			{#if check?.problem}<Notice tone="bad" alert>{check.problem}. Такой выпуск подписывать нельзя.</Notice>{/if}
			{#if signSteps.length}<StepList steps={signSteps} />{/if}
			{#if releaseDone}
				<Notice tone="note" title={published ? 'Выпуск подписан и опубликован' : 'Выпуск подписан'}>
					{#if check?.product === 'android' || check?.product === 'push'}
						{doneDetail}
					{:else}
						{check?.key_in_release ? 'Подпись проверена открытым ключом из репозитория.' : 'Подпись проверена открытой частью выбранного ключа.'}
						{check?.extra?.length
							? 'Подписи всех файлов выпуска выложены'
							: `Файл ${exeFile}.sig выложен`}{published ? ' в выпуск на GitHub.' : ' в черновик.'}
						{published ? '' : `Он не опубликован: в whatsnew.md нет раздела ${version}.`}
						Временные файлы на этом компьютере удалены.
					{/if}
				</Notice>
				<FootBar>
					<Button variant="colored" onclick={() => void backend().OpenLink(releaseUrl)}>Открыть выпуск</Button>
					<Button variant="ghost" onclick={toList}>К выпускам</Button>
				</FootBar>
			{:else if checkError || check?.problem}
				<FootBar>
					<Button variant="colored" onclick={() => { if (selectedRelease) void openRelease(selectedRelease); }}>Повторить проверку</Button>
					<Button variant="ghost" onclick={toList}>К выпускам</Button>
				</FootBar>
			{:else if isAndroid && st && !st.key_store_exists && !signedDraft}
				<!-- Ключ Android создаётся здесь или выбирается: пароль и подпись появятся после. -->
				<Notice title="Ключ программ под Android не выбран">
					Подпись APK выполняется постоянным ключом. Создайте его или укажите существующий файл .p12;
					ключ хранится только у вас, без него выпуск подписать нельзя.
					<FootBar>
						<Button variant="colored" onclick={goAndroidCreate}>Создать</Button>
						<TextButton class="link under" onclick={() => void chooseKeystore()}>выбрать</TextButton>
					</FootBar>
				</Notice>
				<FootBar>
					<Button variant="ghost" disabled={checking || signing} onclick={toList}>К выпускам</Button>
				</FootBar>
			{:else}
				{#if check && check.self_update && !check.key_in_release}
					<Notice tone="note">В этой сборке нет открытого ключа. Подпись добавится к выпуску, но обновляться сама она не сможет. Для самообновления нужна новая сборка со встроенным открытым ключом.</Notice>
				{/if}
				{#if signedDraft}
					<!-- Подпись уже в выпуске: заново не подписываем, ключ и пароль не нужны. -->
					<Notice title="APK уже подписан">
						В выпуске уже есть подписанный APK. Сверим подпись с эталонным сертификатом из тега и опубликуем;
						заново подписывать не будем.
					</Notice>
				{:else}
					{#if checking}<p class="ins-note" role="status">Пароль можно будет ввести после проверки выпуска.</p>{/if}
					<Label>Пароль ключа</Label>
					<Input type="password" autocomplete="off" bind:value={pass} disabled={checking || signing || !check} />
					{#if wrong}<p class="ins-note" role="alert">Пароль не подошёл</p>{/if}
				{/if}
				{#if check?.draft && check.notes}
					<Label>Что нового — из выпуска</Label>
					<Notice>
						{#each check.notes.split('\n') as line, i (i)}<div>{line}</div>{/each}
					</Notice>
				{:else if check?.draft}
					<Notice>В whatsnew.md нет раздела {version} — выпуск подпишем, но не опубликуем.</Notice>
				{/if}
				{#if check && !check.draft}
					<Notice>Выпуск уже опубликован. Добавим подпись, описание и дата публикации сохранятся.</Notice>
				{/if}
				{#if check?.publish_note}<Notice>{check.publish_note}</Notice>{/if}
				{#if signError}<Notice tone="bad" alert>{signError}</Notice>{/if}
				<FootBar>
					<Button
						variant={(pass || signedDraft) && check && !checking ? 'colored' : 'off'}
						disabled={checking || !check || (!pass && !signedDraft)}
						loading={signing}
						loadingLabel={signedDraft ? (check?.publishes ? 'Публикуем…' : 'Проверяем…') : 'Подписываем…'}
						onclick={() => void signRelease()}
					>
						{#if signedDraft}
							{check?.publishes ? 'Опубликовать' : 'Проверить подпись'}
						{:else}
							{check?.publishes ?? Boolean(check?.draft && check?.notes) ? 'Подписать и опубликовать' : 'Подписать'}
						{/if}
					</Button>
					<Button variant="ghost" disabled={checking || signing} onclick={toList}>К выпускам</Button>
				</FootBar>
			{/if}
		{:else if screen === 'file'}
			<!-- Пароль для файла на этом компьютере (как 12в, без проверок выпуска). -->
			<h2>{fileName}</h2>
			<MarkRows>
				<MarkRow mark="·">{filePath} <span class="ins-dim">— {mb(fileSize)}</span></MarkRow>
			</MarkRows>
			<Label>Пароль ключа</Label>
			<Input type="password" autocomplete="off" bind:value={pass} />
			{#if wrong}<p class="ins-note" role="alert">Пароль не подошёл</p>{/if}
			{#if signError}<Notice tone="bad" alert>{signError}</Notice>{/if}
			<FootBar>
				<Button variant={pass ? 'colored' : 'off'} loading={signing} loadingLabel="Подписываем…" onclick={() => void signFile()}>Подписать</Button>
				<Button variant="ghost" disabled={signing} onclick={toList}>Назад</Button>
			</FootBar>
		{:else if screen === 'filedone'}
			<!-- Кадр 12д. -->
			<h2>Файл подписан</h2>
			<p class="ins-sub">Подпись проверена открытым ключом из репозитория.</p>
			<Label>Подпись</Label>
			<Input mono readonly value={sigPath} />
			<p class="ins-note">Рядом с {filePath}. Сам exe не изменился: программа принимает обновление только вместе с этим файлом.</p>
			<FootBar>
				<Button variant="colored" onclick={() => void backend().ShowInFolder(sigPath)}>Показать в папке</Button>
				<Button variant="ghost" onclick={toList}>К выпускам</Button>
			</FootBar>
		{/if}
	</main>
</div>

<style>
	/* Список выпусков: точка, название, статус и действие — по центру строки. */
	:global(.ins-rows.signer-rows .ins-row) {
		align-items: center;
		box-sizing: border-box;
		min-height: 36px;
	}
	/* Файлы выпуска — вложенные строки под этапом: отступ на ширину значка
	   и зазора, чтобы название файла встало под названием этапа и было
	   видно, что строки относятся к «Файлам выпуска». */
	:global(.ins-rows .ins-row.ins-file) {
		padding-left: 26px;
	}
</style>
