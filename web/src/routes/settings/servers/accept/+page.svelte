<script lang="ts">
	import { loadServerCard, type ServerCardState } from '$lib/instance/serverCard';
	let serverCard = $state<ServerCardState>({ connection: 'checking' });
	import { closePanel } from '$lib/navigation/up';
	import { goto, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { onDestroy, onMount } from 'svelte';
	import Button from '$ui/forms/Button.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import Input from '$ui/forms/Input.svelte';
	import SizeField from '$ui/forms/SizeField.svelte';
	import Label from '$ui/forms/Label.svelte';
	import Meter from '$ui/forms/Meter.svelte';
	import Switch from '$ui/forms/Switch.svelte';
	import FilePicker from '$ui/forms/FilePicker.svelte';
	import CircleRow from '$ui/data/CircleRow.svelte';
	import ServerRow from '$ui/data/ServerRow.svelte';
	import ReceivingServerPicker from '$ui/data/ReceivingServerPicker.svelte';
	import type { SessionRecord } from '$lib/idb/db';
	import SettingsRow from '$ui/data/SettingsRow.svelte';
	import StatusCard from '$ui/data/StatusCard.svelte';
	import AcceptTaskCard from '$ui/data/AcceptTaskCard.svelte';
	import Loading from '$ui/Loading.svelte';
	import MemberRow from '$ui/data/MemberRow.svelte';
	import IdentityForm from '$ui/forms/IdentityForm.svelte';
	import PeopleStrip from '$ui/forms/PeopleStrip.svelte';
	import Dialog from '$ui/overlays/Dialog.svelte';
	import Scrim from '$ui/overlays/Scrim.svelte';
	import FormLayout from '$lib/layouts/FormLayout.svelte';
	import { memberAvatarColor } from '$lib/auth/invites';
	import { setIdentityAvatar } from '$lib/circles/settings';
	import type { CroppedImage } from '$lib/media/crop';
	import { loadSourceUrl, sourceUrl } from '$lib/instance/source.svelte';
	import { authErrorHint } from '$lib/auth/auth';
	import { displayHost } from '$lib/auth/origin';
	import { circleInitial } from '$lib/circles/meta';
	import { CIRCLE_COLORS, type CircleColor } from '$lib/theme/colors';
	import { formatBytes } from '$lib/format/bytes';
	import { WORD, plural } from '$lib/format/plural';
	import { formatAdminDayYear, formatEntryDate, formatSessionDay } from '$lib/format/time';
	import { loadSessions } from '$lib/session/session.svelte';
	import {
		androidArchiveAvailable,
		androidArchiveFile,
		androidArchiveForget,
		androidArchiveStatus
	} from '$lib/android/archive';
	import { WrongPasswordError } from '$lib/archive/wyndfile';
	import {
		fetchInvitable,
		fetchReviveRoom,
		noRoomText,
		roomCaption,
		loadArchive,
		openFile,
		requestRevivePlace,
		withdrawOperationPlace,
		archiveOperationKey,
		operationPlaceRequest,
		revivePendingStorageKey,
		revivePendingSummaryFromArchive,
		readRevivePendingSummary,
		saveRevivePendingSummary,
		clearRevivePendingSummary,
		summaryMatchesRequest,
		type RevivePendingSummary,
		reviverIsStranger,
		unlock,
		uploadArchiveFiles,
		fetchReviveTasks,
		createReviveTask,
		startReviveTask,
		type ReviveTask,
		type LoadedArchive,
		type OpenedFile,
		type ReviveResult,
		type ReviveRoom
	} from '$lib/archive/revive';
	import { fetchIncomingMove, moveErrorText, type IncomingMoveView } from '$lib/circles/movein';

	// «Принять круг» (7.19) и оживление из архива (7.27–7.32, 7.33, 7.34).
	// Файл и пароль живут только на этом экране. Незавершённые задачи принятия
	// (7.31 и перенос по ссылке) показаны карточками в «Задачах» (C253).
	// Просим столько, сколько нужно кругу, с запасом до мегабайта: при
	// округлении до гигабайта «попросить меньше» после отказа было нельзя.
	const MB = 1024 * 1024;
	// У сервера на своём адресе origin — пустая строка: не проверять как истину.
	let origin = $state(page.url.searchParams.get('origin') ?? '');
	let choosingServer = $state(false);
	let preparing = $state(true);
	let placeRequestId = $state<string | undefined>();
	// Ссылка «запустите свой» ведёт на исходники этого сервера (LIC-2).
	$effect(() => {
		loadSourceUrl(origin);
	});

	// 'who' — 7.29в: почты нет в архиве, на «Аня — это вы?» ответили «Нет».
	type Step =
		| 'choose'
		| 'pending'
		| 'task-upload'
		| 'password'
		| 'review'
		| 'who'
		| 'upload'
		| 'collecting'
		| 'done';
	let step = $state<Step>('choose');
	let accountId = $state('');
	let pendingRoom = $state<ReviveRoom | undefined>();
	let pendingSummary = $state<RevivePendingSummary | undefined>();
	let openingPending = $state(false);
	let serverName = $state('');
	const host = $derived(displayHost(origin));
	let freeRoom = $state<ReviveRoom | undefined>();
	let incomingMove = $state<IncomingMoveView | null>(null);
	let reviveTasks = $state<ReviveTask[]>([]);
	let activeReviveTask = $state<ReviveTask | undefined>();
	let resumeUploadId = $state<string | undefined>();
	let file = $state<File | undefined>();
	let opened = $state<OpenedFile | undefined>();
	let password = $state('');
	let passwordWrong = $state(false);
	let archive = $state<LoadedArchive | undefined>();
	let room = $state<ReviveRoom | undefined>();
	let sendInvites = $state(false);
	let sent = $state(0);
	let total = $state(0);
	let result = $state<ReviveResult | undefined>();
	let busy = $state(false);
	let busyNote = $state('');
	let error = $state('');
	let picker = $state<FilePicker | undefined>();
	// Почта на этом сервере: есть ли она в архиве (7.29а, A12).
	let myEmail = $state('');
	let askOwner = $state(false);
	let newName = $state('');
	let newGender = $state<'' | 'm' | 'f'>('');
	let greeting = $state('');
	let newAvatar = $state<CroppedImage | undefined>();
	const stranger = $derived(!!archive && reviverIsStranger(archive, myEmail));
	// Кто уже здесь (7.29в) — по архиву: до пяти лиц и «ещё N».
	const people = $derived(
		(archive?.people ?? []).slice(0, 5).map((name, i) => ({
			name,
			initial: circleInitial(name),
			color: memberAvatarColor(i)
		}))
	);
	const morePeople = $derived(Math.max(0, (archive?.people.length ?? 0) - people.length));

	const need = $derived(archive?.circleBytes ?? 0);
	// Итог оживления (7.33) переживает уход в участники и шаг назад: архива в
	// памяти тогда уже нет, имя и цвет круга — из sessionStorage (владелец,
	// 2026-10-22: «Провалился в неё, а вернулся в настройки круга»).
	let doneCircle = $state<{ name: string; color: string } | undefined>();
	const circleName = $derived(String(archive?.manifest.circle_name ?? doneCircle?.name ?? ''));
	// Экран оживления — цветом самого круга, как 7.29: плитка и «Оживить круг».
	// Без него акцент — цвет текста, и в тёмной теме кнопка была светлой с
	// белой надписью (владелец, 2026-10-22: «Кнопки странного цвета»).
	const circleColorToken = $derived(
		archive?.circleColor ??
			(step === 'pending'
				? (pendingSummary?.circleColor ?? '')
				: step === 'task-upload'
					? (activeReviveTask?.circle_color ?? '')
					: (doneCircle?.color ?? ''))
	);
	const circleColor = $derived(
		circleColorToken in CIRCLE_COLORS ? (circleColorToken as CircleColor) : undefined
	);
	const pendingRequest = $derived(
		step === 'pending' && pendingRoom?.request?.status === 'pending'
			? pendingRoom.request
			: undefined
	);
	// Скольким уйдёт письмо — спрашиваем сервер: кто уже здесь, тому писать не
	// нужно. Ноль — переключателя нет (владелец, 2026-10-23: «Если письма не
	// нужны, то надо было переключатель убрать, чтобы не путать людей»).
	let invitable = $state(0);

	onMount(async () => {
		void loadServerCard(origin).then((next) => (serverCard = next));
		restoreDone();
		const sessions = await loadSessions();
		const s = sessions.find((x) => x.origin === origin);
		serverName = s?.name ?? '';
		myEmail = s?.email ?? '';
		accountId = s?.account_id ?? '';
		const saved = readRevivePendingSummary(revivePendingStorageKey(origin, accountId));
		const [roomRes, moveRes, tasksRes] = await Promise.all([
			fetchReviveRoom(origin, saved?.circleBytes ?? 0).catch(() => undefined),
			fetchIncomingMove(origin).catch(() => undefined),
			fetchReviveTasks(origin).catch(() => ({ tasks: [] as ReviveTask[] }))
		]);
		freeRoom = roomRes;
		incomingMove = moveRes?.move ?? null;
		reviveTasks = tasksRes.tasks ?? [];
		pendingSummary = summaryMatchesRequest(saved, freeRoom?.request) ? saved : undefined;
		if (saved && !pendingSummary)
			clearRevivePendingSummary(revivePendingStorageKey(origin, accountId));
		preparing = false;
		if (step === 'choose') {
			if (page.url.searchParams.get('pending')) await openPending();
			if (step === 'choose') void restoreArchive();
		}
	});

	/** Android помнит выбранный .wynd: после перезапуска не просим файл снова. */
	async function restoreArchive() {
		if (file || step !== 'choose' || !androidArchiveAvailable()) return;
		try {
			if (!(await androidArchiveStatus())) return;
			const restored = await androidArchiveFile();
			if (!restored) {
				await androidArchiveForget();
				return;
			}
			await openArchiveFile(restored.file);
		} catch {
			await androidArchiveForget();
		}
	}

	async function pick(files: File[]) {
		const f = files[0];
		if (!f) return;
		await openArchiveFile(f);
	}

	async function openArchiveFile(f: File) {
		error = '';
		file = f;
		placeRequestId = undefined;
		// Большой файл читается не сразу — экран не молчит (владелец, 2026-10-23:
		// «после выбора файла архива на экране долго ничего не происходит»).
		// Шаг назван строкой: с телефона видно, что тормозит — файл или сервер.
		readingNote = 'Читаем файл…';
		try {
			opened = await openFile(f);
			if (opened.encrypted) {
				step = 'password';
			} else {
				await load(opened.src, (note) => (readingNote = note));
			}
		} catch (err) {
			error = 'Это не файл архива круга Wynd.';
			console.warn('revive: open', err);
		} finally {
			readingNote = '';
		}
	}

	async function openEncrypted() {
		if (!opened || !password.trim()) return;
		busy = true;
		passwordWrong = false;
		busyNote = 'Открываем файл…';
		try {
			await load(await unlock(opened, password.trim()), (note) => (busyNote = note));
		} catch (err) {
			if (err instanceof WrongPasswordError) passwordWrong = true;
			else error = 'Файл не открылся: он повреждён или это не архив круга Wynd.';
		} finally {
			busy = false;
			busyNote = '';
		}
	}

	async function load(src: Parameters<typeof loadArchive>[0], setNote: (note: string) => void) {
		archive = await loadArchive(src);
		placeBytes = Math.ceil(archive.circleBytes / MB) * MB;
		setNote('Спрашиваем сервер о месте…');
		// Сбой связи — не «это не файл архива»: файл уже прочитан.
		try {
			room = await fetchReviveRoom(origin, archive.circleBytes);
		} catch (err) {
			error = authErrorHint(err);
			return;
		}
		invitable = await fetchInvitable(origin, archive.emails).catch(() =>
			Math.max(0, archive!.emails.length - 1)
		);
		if (invitable === 0) sendInvites = false;
		const resumeId = resumeUploadId;
		resumeUploadId = undefined;
		if (resumeId && archive) {
			const task = reviveTasks.find((t) => t.id === resumeId) ?? activeReviveTask;
			if (task) {
				await runTaskUpload(task);
				return;
			}
		}
		step = 'review';
	}

	let placeBytes = $state(0);
	// Все, кроме оживившего, уже на этом сервере: писать некому.
	const allHere = $derived(
		!!result && result.invited === 0 && result.not_joined === 0 && (result.already_here ?? 0) > 0
	);
	let readingNote = $state('');

	async function askPlace() {
		if (!archive) return;
		if (placeBytes < need) {
			error = `Попросите не меньше ${formatBytes(need)} — столько нужно кругу`;
			return;
		}
		busy = true;
		error = '';
		try {
			placeRequestId = (
				await requestRevivePlace(origin, placeBytes, circleName, archiveOperationKey(archive))
			).id;
			pendingSummary = revivePendingSummaryFromArchive(placeRequestId, archive);
			saveRevivePendingSummary(revivePendingStorageKey(origin, accountId), pendingSummary);
			room = await fetchReviveRoom(origin, archive.circleBytes);
		} catch (err) {
			error = authErrorHint(err);
		} finally {
			busy = false;
		}
	}

	async function changeServer(session: SessionRecord) {
		if (session.origin === origin) {
			choosingServer = false;
			return;
		}
		const oldPendingKey = revivePendingStorageKey(origin, accountId);
		const requestName = pendingRoom?.request?.circle_name || circleName;
		const requestId =
			placeRequestId ??
			operationPlaceRequest(
				pendingRoom ?? room,
				archive ? archiveOperationKey(archive) : pendingSummary?.operationKey,
				requestName
			);
		if (requestId) {
			await withdrawOperationPlace(origin, requestId);
			clearRevivePendingSummary(oldPendingKey);
			placeRequestId = undefined;
			room = await fetchReviveRoom(origin, need);
		}
		const nextNeed = archive ? need : 0;
		const [nextRoom, nextMoveRes, nextTasksRes] = await Promise.all([
			fetchReviveRoom(session.origin, nextNeed),
			fetchIncomingMove(session.origin).catch(() => undefined),
			fetchReviveTasks(session.origin).catch(() => ({ tasks: [] as ReviveTask[] }))
		]);
		const nextInvitable = archive ? await fetchInvitable(session.origin, archive.emails) : 0;
		const card = await loadServerCard(session.origin);
		origin = session.origin;
		serverName = session.name;
		myEmail = session.email;
		accountId = session.account_id ?? '';
		serverCard = card;
		freeRoom = nextRoom;
		incomingMove = nextMoveRes?.move ?? null;
		reviveTasks = nextTasksRes.tasks ?? [];
		activeReviveTask = undefined;
		resumeUploadId = undefined;
		if (archive) room = nextRoom;
		invitable = nextInvitable;
		if (!invitable) sendInvites = false;
		placeBytes = Math.ceil(need / MB) * MB;
		error = '';
		if (step === 'pending') {
			step = 'choose';
			pendingRoom = undefined;
			const saved = readRevivePendingSummary(revivePendingStorageKey(origin, accountId));
			pendingSummary = summaryMatchesRequest(saved, nextRoom.request) ? saved : undefined;
		}
		const url = new URL(page.url.href);
		url.searchParams.set('origin', origin);
		url.searchParams.delete('pending');
		replaceState(url, {});
		choosingServer = false;
	}

	/** C253: открыть ожидающую просьбу (7.31) с сервера, не выбирая .wynd. */
	async function openPending() {
		if (openingPending) return;
		openingPending = true;
		error = '';
		try {
			let saved =
				pendingSummary ?? readRevivePendingSummary(revivePendingStorageKey(origin, accountId));
			const next = await fetchReviveRoom(origin, saved?.circleBytes ?? 0);
			freeRoom = next;
			if (next.request?.status !== 'pending') {
				if (saved) clearRevivePendingSummary(revivePendingStorageKey(origin, accountId));
				pendingSummary = undefined;
				pendingRoom = undefined;
				step = 'choose';
				const url = new URL(page.url.href);
				url.searchParams.delete('pending');
				replaceState(url, {});
				return;
			}
			if (!summaryMatchesRequest(saved, next.request)) saved = undefined;
			pendingSummary = saved;
			pendingRoom = next;
			room = next;
			step = 'pending';
			const url = new URL(page.url.href);
			url.searchParams.set('pending', next.request.id);
			replaceState(url, {});
		} catch (err) {
			error = authErrorHint(err);
		} finally {
			openingPending = false;
		}
	}

	function backFromPending() {
		step = 'choose';
		pendingRoom = undefined;
		const url = new URL(page.url.href);
		url.searchParams.delete('pending');
		replaceState(url, {});
	}

	// asNew — 7.29в: почты в архиве нет — сначала «Аня — это вы?»
	// (7.29б); владельца с почтой в архиве нет — спросить не о ком.
	function startRevive() {
		if (stranger && archive?.owner) {
			askOwner = true;
			return;
		}
		void revive();
	}

	function notOwner() {
		askOwner = false;
		error = '';
		step = 'who';
	}

	// C253: загрузка файлов и сбор круга — серверная задача оживления. Её можно
	// покинуть и открыть из «Задач» на «Принять круг»: уже залитые файлы сервер
	// пропускает, а сбор идёт на сервере в фоне и при закрытом приложении.
	async function revive(asNew = false) {
		if (!archive) return;
		error = '';
		askOwner = false;
		const name = newName.trim();
		if (asNew && !name) {
			error = 'Введите имя';
			return;
		}
		const back = asNew ? 'who' : 'review';
		step = 'upload';
		sent = 0;
		total = archive.bytes;
		try {
			const task = await createReviveTask(origin, {
				circle_name: circleName,
				circle_color: archive.circleColor,
				total_bytes: archive.bytes
			});
			activeReviveTask = task;
			reviveTasks = [...reviveTasks.filter((t) => t.id !== task.id), task];
			await runTaskUpload(
				task,
				asNew ? { name, gender: newGender, body: greeting.trim() || undefined } : undefined
			);
		} catch (err) {
			error = authErrorHint(err);
			step = back;
		}
	}

	async function runTaskUpload(
		task: ReviveTask,
		newMember?: { name: string; gender: '' | 'm' | 'f'; body?: string }
	) {
		if (!archive) return;
		const back = newMember ? 'who' : 'review';
		step = 'upload';
		sent = task.uploaded_bytes;
		total = task.total_bytes || archive.bytes;
		try {
			const map = await uploadArchiveFiles(origin, archive, (s, t) => {
				sent = s;
				total = t;
				const updated = { ...task, uploaded_bytes: s, total_bytes: t };
				activeReviveTask = updated;
				reviveTasks = reviveTasks.map((item) => (item.id === task.id ? updated : item));
			});
			step = 'collecting';
			const collecting = await startReviveTask(origin, task.id, {
				blob_map: map,
				send_invites: sendInvites,
				...(newMember ? { new_member: newMember } : {})
			});
			activeReviveTask = { ...task, ...collecting, status: 'collecting' };
			reviveTasks = reviveTasks
				.filter((item) => item.id !== task.id)
				.concat({ ...activeReviveTask });
			void pollReviveTask(task.id, Boolean(newMember));
		} catch (err) {
			error = authErrorHint(err);
			step = back;
			fetchReviveTasks(origin)
				.then((res) => (reviveTasks = res.tasks ?? []))
				.catch(() => undefined);
		}
	}

	function openReviveTask(task: ReviveTask) {
		error = '';
		activeReviveTask = task;
		resumeUploadId = undefined;
		doneCircle = { name: task.circle_name, color: task.circle_color ?? '' };
		if (task.status === 'collecting') {
			step = 'collecting';
			void pollReviveTask(task.id);
		} else {
			step = 'task-upload';
		}
	}

	let taskPollTimer: ReturnType<typeof setTimeout> | undefined;
	onDestroy(() => {
		if (taskPollTimer) clearTimeout(taskPollTimer);
	});

	async function pollReviveTask(taskId: string, applyAvatar = false) {
		if (taskPollTimer) clearTimeout(taskPollTimer);
		try {
			const res = await fetchReviveTasks(origin);
			reviveTasks = res.tasks ?? [];
			const t = reviveTasks.find((item) => item.id === taskId);
			if (!t || t.status === 'failed') {
				error =
					t?.error || 'Круг не удалось оживить. Попробуйте ещё раз или выберите другой сервер.';
				step = 'choose';
				activeReviveTask = undefined;
				return;
			}
			activeReviveTask = t;
			if (t.status === 'collecting') {
				if (step === 'collecting') {
					taskPollTimer = setTimeout(() => void pollReviveTask(taskId, applyAvatar), 2000);
				}
				return;
			}
			if (t.status === 'done' && t.result && (step === 'collecting' || step === 'choose')) {
				result = t.result;
				doneCircle = { name: t.circle_name, color: t.circle_color ?? '' };
				step = 'done';
				clearRevivePendingSummary(revivePendingStorageKey(origin, accountId));
				pendingSummary = undefined;
				if (applyAvatar && newAvatar) {
					await setIdentityAvatar(origin, result.circle_id, newAvatar).catch(() => false);
				}
				keepDone();
				void androidArchiveForget();
			}
		} catch {
			if (step === 'collecting') {
				taskPollTimer = setTimeout(() => void pollReviveTask(taskId, applyAvatar), 3000);
			}
		}
	}

	const DONE_KEY = 'wynd:revive-done';

	function keepDone() {
		if (!result) return;
		try {
			sessionStorage.setItem(
				DONE_KEY,
				JSON.stringify({ result, name: circleName, color: archive?.circleColor ?? '' })
			);
		} catch {
			/* без хранилища итог живёт, пока открыт экран */
		}
		void goto(doneUrl(result.circle_id), { replaceState: true, reset: false });
	}

	// Адрес итога: тот же экран с ?done=, сервер (?origin=) не теряется.
	function doneUrl(circleId: string): string {
		const here = new URL(page.url.href);
		here.searchParams.set('done', circleId);
		return here.pathname + here.search;
	}

	function restoreDone() {
		const id = page.url.searchParams.get('done');
		if (!id) return;
		try {
			const saved = JSON.parse(sessionStorage.getItem(DONE_KEY) ?? 'null');
			if (saved?.result?.circle_id !== id) return;
			result = saved.result;
			doneCircle = { name: String(saved.name ?? ''), color: String(saved.color ?? '') };
			step = 'done';
		} catch {
			/* нечего вернуть — экран с начала */
		}
	}

	function day(iso: string | undefined): string {
		return iso ? formatSessionDay(iso) : '';
	}

	// C253: незавершённые задачи принятия круга на этом сервере — карточками,
	// в любом числе. Просьбу места переноса и общую просьбу одного круга не
	// показываем дважды: просьба переноса уже входит в карточку переноса.
	type AcceptTaskView = {
		key: string;
		kind: string;
		title: string;
		initial: string;
		color?: string;
		statusLabel: string;
		tone: 'pending' | 'active';
		text: string;
		progress?: number;
		actionLabel: string;
		onaction: () => void;
	};
	const acceptTasks = $derived.by((): AcceptTaskView[] => {
		const list: AcceptTaskView[] = [];
		const openMove = () =>
			void goto(`/settings/servers/accept/move?origin=${encodeURIComponent(origin)}`);
		const m = incomingMove;
		const mColor =
			m && m.circle.color in CIRCLE_COLORS
				? CIRCLE_COLORS[m.circle.color as CircleColor].cssVar
				: undefined;
		const movePendingCard =
			!!m && m.status === 'draft' && !m.fits && m.request?.status === 'pending';
		if (m && (m.status === 'pulling' || m.status === 'reviving')) {
			list.push({
				key: `move-${m.id}`,
				kind: 'Перенос с другого сервера',
				title: m.circle.name,
				initial: circleInitial(m.circle.name),
				color: mColor,
				statusLabel: 'Идёт перенос',
				tone: 'active',
				text:
					m.status === 'reviving'
						? `Файлы скачаны с ${displayHost(m.source_url)} — сервер проверяет и собирает круг. Перенос продолжается, даже если закрыть приложение.`
						: `Скачиваем с ${displayHost(m.source_url)}: ${formatBytes(m.pulled_bytes)} из ${formatBytes(m.circle.bytes)}. Перенос продолжается, даже если закрыть приложение.`,
				progress:
					m.status === 'reviving'
						? 1
						: m.circle.bytes
							? Math.min(1, m.pulled_bytes / m.circle.bytes)
							: 0,
				actionLabel: 'Открыть задачу',
				onaction: openMove
			});
		} else if (movePendingCard && m?.request) {
			list.push({
				key: `move-req-${m.request.id ?? m.id}`,
				kind: 'Перенос с другого сервера',
				title: m.circle.name,
				initial: circleInitial(m.circle.name),
				color: mColor,
				statusLabel: 'Место попросили',
				tone: 'pending',
				text: `${day(m.request.created_at)} вы попросили ${formatBytes(m.request.requested_bytes)}. Ответ придёт письмом; ссылка действует до ${day(m.expires_at)}.`,
				actionLabel: 'Открыть задачу',
				onaction: openMove
			});
		} else if (m && m.status === 'failed') {
			list.push({
				key: `move-failed-${m.id}`,
				kind: 'Перенос с другого сервера',
				title: m.circle.name,
				initial: circleInitial(m.circle.name),
				color: mColor,
				statusLabel: 'Не удался',
				tone: 'pending',
				text: moveErrorText(m.error),
				actionLabel: 'Открыть задачу',
				onaction: openMove
			});
		}
		const req = freeRoom?.request;
		if (req?.status === 'pending') {
			const shownByMove =
				movePendingCard &&
				((!!req.id && req.id === m?.request?.id) ||
					(!!req.operation_key && !!m?.operation_key && req.operation_key === m.operation_key));
			if (!shownByMove) {
				const color =
					pendingSummary && pendingSummary.circleColor in CIRCLE_COLORS
						? CIRCLE_COLORS[pendingSummary.circleColor as CircleColor].cssVar
						: undefined;
				list.push({
					key: `revive-req-${req.id ?? req.circle_name}`,
					kind: 'Оживление из архива',
					title: req.circle_name,
					initial: circleInitial(req.circle_name),
					color,
					statusLabel: 'Место попросили',
					tone: 'pending',
					text: `${day(req.created_at)} вы попросили у администратора ${formatBytes(req.requested_bytes)} для этого круга. Ответ придёт письмом.`,
					actionLabel: 'Открыть задачу',
					onaction: () => void openPending()
				});
			}
		}
		for (const t of reviveTasks) {
			if (t.status !== 'uploading' && t.status !== 'collecting') continue;
			const taskColor =
				t.circle_color && t.circle_color in CIRCLE_COLORS
					? CIRCLE_COLORS[t.circle_color as CircleColor].cssVar
					: undefined;
			const uploading = t.status === 'uploading';
			list.push({
				key: `revive-task-${t.id}`,
				kind: 'Оживление из архива',
				title: t.circle_name,
				initial: circleInitial(t.circle_name),
				color: taskColor,
				statusLabel: uploading ? 'Загружаем' : 'Сервер собирает',
				tone: 'active',
				text: uploading
					? `На сервере уже ${formatBytes(t.uploaded_bytes)} из ${formatBytes(t.total_bytes)}. Для продолжения понадобится файл архива.`
					: 'Файлы уже на сервере — круг собирается и проверяется. Приложение можно закрыть, сборка продолжится.',
				progress:
					uploading && t.total_bytes ? Math.min(1, t.uploaded_bytes / t.total_bytes) : undefined,
				actionLabel: 'Открыть задачу',
				onaction: () => openReviveTask(t)
			});
		}
		return list;
	});
</script>

{#snippet placeAsk(label: string)}
	<!-- Сколько попросить — человек выбирает сам (владелец, 2026-10-17): после
	     отказа можно попросить меньше. Сначала — вес круга с запасом до МБ. -->
	<Label class="mt-16">Сколько попросить</Label>
	<SizeField bind:bytes={placeBytes} />
	<Button
		class="mt-16"
		variant="colored"
		loading={busy}
		loadingLabel="Спрашиваем…"
		onclick={() => void askPlace()}
	>
		{label}
	</Button>
{/snippet}

{#if choosingServer}
	<ReceivingServerPicker {origin} onselect={changeServer} onback={() => (choosingServer = false)} />
{:else}
	<FormLayout
		shell={!circleColor}
		color={circleColor}
		app
		title={step === 'done' || step === 'who'
			? circleName
			: step === 'choose'
				? 'Принять круг'
				: 'Оживить круг'}
		onback={() => {
			if (step === 'who') {
				step = 'review';
				return;
			}
			if (step === 'pending') {
				backFromPending();
				return;
			}
			if (step === 'task-upload') {
				resumeUploadId = undefined;
				step = 'choose';
				return;
			}
			// Явный уход — отказ от выбранного файла; native не должен
			// открывать его при следующем заходе.
			if (step === 'password' || step === 'review') void androidArchiveForget();
			void closePanel();
		}}
	>
		<FilePicker bind:this={picker} accept=".wynd" onfiles={(files) => void pick(files)} />
		{#if step === 'choose'}
			{#if preparing}
				<!-- Первый кадр = конечный: ждём задачи с сервера, чтобы блок «Задачи»
				     не вставал над меню после отрисовки (быстрый ответ без спиннера). -->
				<Loading />
			{:else}
				<!-- 7.19: две дороги — перенос по ссылке (план 53) и оживление из файла. -->
				<ServerRow
					name={serverCard.info?.name || serverName || host}
					subtitle={host}
					detail={freeRoom ? roomCaption(freeRoom, formatBytes) : undefined}
					gdpr={serverCard.info?.allow_name_erasure}
					connection={serverCard.connection}
					variant="select"
					card
					top={10}
					onclick={!busy && !readingNote ? () => (choosingServer = true) : undefined}
				/>
				{#if acceptTasks.length}
					<Label>Задачи</Label>
					{#each acceptTasks as task (task.key)}
						<AcceptTaskCard
							kind={task.kind}
							title={task.title}
							initial={task.initial}
							color={task.color}
							statusLabel={task.statusLabel}
							tone={task.tone}
							text={task.text}
							progress={task.progress}
							actionLabel={task.actionLabel}
							onaction={task.onaction}
						/>
					{/each}
				{/if}
				<SettingsRow
					class="mt-16"
					title="Перенести с другого сервера"
					subtitle="по ссылке переноса — сервер скачает круг сам"
					divided="top"
					onclick={() => goto(`/settings/servers/accept/move?origin=${encodeURIComponent(origin)}`)}
				/>
				<SettingsRow
					title="Оживить из архива"
					subtitle="из файла круга на этом устройстве"
					divided="both"
					onclick={() => picker?.open()}
				/>
				<Hint>Круг будет перенесён полностью. Вы станете его владельцем.</Hint>
				{#if readingNote}
					<Hint class="ink">{readingNote}</Hint>
				{/if}
			{/if}
		{:else if step === 'pending' && pendingRequest}
			<!-- 7.31 после ухода и возврата: просьба читается с сервера, файл не нужен. -->
			<Label>Сервер</Label>
			<ServerRow
				name={serverCard.info?.name || serverName || host}
				subtitle={host}
				detail={pendingRoom ? roomCaption(pendingRoom, formatBytes) : undefined}
				gdpr={serverCard.info?.allow_name_erasure}
				connection={serverCard.connection}
				variant="select"
				card
				top={4}
				onclick={!busy && !preparing && !openingPending ? () => (choosingServer = true) : undefined}
			/>
			<Hint>
				Сервер хранит данные незашифрованными. Выбирайте сервер, которому доверяете, или
				<a class="under" href={sourceUrl(origin)}>запустите свой</a>.
			</Hint>
			<Label class="mt-16">{pendingSummary ? 'Архив' : 'Круг'}</Label>
			{#if pendingSummary}
				<CircleRow
					initial={circleInitial(pendingSummary.circleName)}
					name={pendingSummary.circleName}
					preview={`${plural(pendingSummary.posts, WORD.post)} · ${plural(pendingSummary.members, WORD.member)} · ${formatBytes(pendingSummary.circleBytes)}`}
					time=""
				/>
				<Hint>
					Архив собран {formatAdminDayYear(pendingSummary.snapshotAt)} на сервере {displayHost(
						pendingSummary.server
					)}.{#if pendingSummary.lastEntry}{' '}Последняя запись — {formatEntryDate(
							pendingSummary.lastEntry
						)}.{/if}
				</Hint>
			{:else}
				<CircleRow
					initial={circleInitial(pendingRequest.circle_name)}
					name={pendingRequest.circle_name}
					preview={`просьба на ${formatBytes(pendingRequest.requested_bytes)}`}
					time=""
				/>
			{/if}
			<StatusCard
				title="Место попросили"
				text={`${day(pendingRequest.created_at)} вы попросили у администратора ${formatBytes(pendingRequest.requested_bytes)} для этого круга. Ответ администратора придёт письмом. Когда место дадут, здесь появится кнопка «Оживить круг».`}
			/>
			<Hint class="mt-16">
				Можно уйти и вернуться позже: просьба останется. Вернуться к ней можно в «Задачах» на
				«Принять круг». Файл понадобится, когда место дадут.
			</Hint>
		{:else if step === 'password' && file}
			<!-- 7.27 / 7.28: файл расшифровывается на этом устройстве. -->
			<Label>Файл архива</Label>
			<SettingsRow
				icon="file"
				title={file.name}
				subtitle={`${formatBytes(file.size)} · зашифрован`}
				chevron={false}
				divided="both"
			/>
			<Label class="mt-16">Пароль от файла</Label>
			<Input active bind:value={password} autocomplete="off" spellcheck="false" />
			{#if passwordWrong}
				<Hint class="ink">Пароль неверный</Hint>
			{:else}
				<Hint>
					Тот, что задали, когда собирали архив. Файл расшифровывается на этом устройстве, пароль на
					сервер не уходит.
				</Hint>
			{/if}
			<Button
				class="mt-16"
				variant="colored"
				loading={busy}
				loadingLabel="Открываем…"
				disabled={!password.trim()}
				onclick={() => void openEncrypted()}
			>
				Открыть файл
			</Button>
			{#if busyNote}
				<Hint class="mt-8">{busyNote}</Hint>
			{/if}
		{:else if step === 'review' && archive && room}
			<!-- 7.29 и, когда круг не помещается, 7.30 / 7.31 / 7.32. -->
			<Label>Сервер</Label>
			<ServerRow
				name={serverCard.info?.name || serverName || host}
				subtitle={host}
				detail={roomCaption(room, formatBytes)}
				gdpr={serverCard.info?.allow_name_erasure}
				connection={serverCard.connection}
				variant="select"
				card
				top={4}
				onclick={!busy && !readingNote && !preparing ? () => (choosingServer = true) : undefined}
			/>
			<Hint>
				Сервер хранит данные незашифрованными. Выбирайте сервер, которому доверяете, или
				<a class="under" href={sourceUrl(origin)}>запустите свой</a>.
			</Hint>
			<Label class="mt-16">Архив</Label>
			<CircleRow
				initial={circleInitial(circleName)}
				name={circleName}
				preview={`${plural(archive.posts, WORD.post)} · ${plural(archive.members, WORD.member)} · ${formatBytes(archive.circleBytes)}`}
				time=""
			/>
			<Hint>
				Архив собран {formatAdminDayYear(archive.manifest.snapshot_at)} на сервере {displayHost(
					archive.manifest.server
				)}.{#if archive.lastEntry}{' '}Последняя запись — {formatEntryDate(archive.lastEntry)}.{/if}
			</Hint>
			{#if stranger}
				<!-- 7.29а (A12): отдельной строкой в чернилах. -->
				<Hint class="ink">Вашей почты среди участников этого круга нет.</Hint>
			{/if}
			{#if room.fits}
				{#if invitable === 0}
					<!-- Писать некому — переключатель виден, но погашен (владелец, 2026-10-23). -->
					<Label class="mt-16">Участники</Label>
					<SettingsRow
						title="Разослать приглашения"
						subtitle={archive.emails.length > 1
							? 'все участники уже на этом сервере'
							: 'кроме вас, в круге никого нет'}
						divided="both"
					>
						{#snippet control()}
							<Switch checked={false} disabled label="Разослать приглашения" />
						{/snippet}
					</SettingsRow>
				{:else}
					<Label class="mt-16">Участники</Label>
					<SettingsRow
						title="Разослать приглашения"
						subtitle="письмо на почту каждому участнику"
						divided="both"
					>
						{#snippet control()}
							<Switch bind:checked={sendInvites} label="Разослать приглашения" />
						{/snippet}
					</SettingsRow>
					<Hint>
						Почты в архиве — на день, когда его собрали. Кто войдёт сюда той же почтой, попадёт в
						своё имя.
					</Hint>
				{/if}
				<Button class="mt-16" variant="colored" onclick={startRevive}>Оживить круг</Button>
			{:else if room.request?.status === 'pending'}
				<StatusCard
					title="Место попросили"
					text={`${day(room.request.created_at)} вы попросили у администратора ${formatBytes(room.request.requested_bytes)} для этого круга. Ответ администратора придёт письмом. Когда место дадут, здесь появится кнопка «Оживить круг».`}
				/>
				<Hint class="mt-16">
					Можно уйти и вернуться позже: просьба останется. Вернуться к ней можно в «Задачах» на
					«Принять круг». Файл понадобится, когда место дадут.
				</Hint>
			{:else if room.request?.status === 'rejected'}
				<StatusCard
					title="В месте отказали"
					text={`${day(room.request.resolved_at ?? room.request.created_at)} администратор отказал в ${formatBytes(room.request.requested_bytes)} для этого круга. Можно попросить меньше — кругу нужно ${formatBytes(need)} — или выбрать другой сервер.`}
				/>
				{@render placeAsk('Попросить ещё раз')}
			{:else}
				<StatusCard
					title="Круг сюда не помещается"
					text={noRoomText(formatBytes(need), room, formatBytes)}
				/>
				{@render placeAsk('Попросить место')}
			{/if}
		{:else if step === 'who' && archive}
			<!-- 7.29в (A12): вход в круг, как 1.4 — кто здесь по архиву, имя, фото,
		     пол, приветствие. Круг оживает, человек — новый участник и
		     владелец, видит круг с этого дня. -->
			{#if people.length}
				<Label class="mt-16">Кто уже здесь · {archive.people.length}</Label>
				<PeopleStrip {people} />
				{#if morePeople > 0}
					<Hint centered class="mt-8">ещё {morePeople}</Hint>
				{/if}
			{/if}
			<IdentityForm
				color={circleColor ?? 'terracotta'}
				bind:name={newName}
				bind:firstPost={greeting}
				bind:avatar={newAvatar}
				bind:gender={newGender}
				onerror={(message) => (error = message)}
			/>
			<Button variant="colored" onclick={() => void revive(true)}>Оживить круг</Button>
		{:else if step === 'task-upload' && activeReviveTask}
			<!-- Возврат к задаче загрузки из «Задач»: уже залитое на сервере видно
			     до выбора файла, повторно загруженное пропускается сервером. -->
			<Label>Загрузка архива</Label>
			<CircleRow
				initial={circleInitial(activeReviveTask.circle_name)}
				name={activeReviveTask.circle_name}
				preview={`файлы круга — ${formatBytes(activeReviveTask.total_bytes)}`}
				time=""
			/>
			<Label class="mt-16">На сервере сейчас</Label>
			<Meter
				value={activeReviveTask.total_bytes
					? Math.min(1, activeReviveTask.uploaded_bytes / activeReviveTask.total_bytes)
					: 0}
				max={1}
			/>
			<Hint class="mt-8">
				{formatBytes(activeReviveTask.uploaded_bytes)} из {formatBytes(
					activeReviveTask.total_bytes
				)}. Чтобы продолжить с этого места, выберите тот же файл архива.
			</Hint>
			<Button
				class="mt-16"
				variant="colored"
				onclick={() => {
					if (!activeReviveTask) return;
					resumeUploadId = activeReviveTask.id;
					picker?.open();
				}}>Выбрать файл и продолжить</Button
			>
		{:else if step === 'upload'}
			<Label>Загружаем круг</Label>
			<Meter value={total ? sent / total : 0} max={1} />
			<Hint class="mt-8">
				{formatBytes(sent)} из {formatBytes(total)} на сервере. Загруженные файлы остаются на сервере:
				вернуться к задаче можно в «Задачах» на «Принять круг» (понадобится файл архива).
			</Hint>
		{:else if step === 'collecting'}
			<!-- Сервер сверяет загруженные блобы с архивом, считает текстовые
				     байты (R4) и вставляет круг. Это может занять несколько минут. -->
			<StatusCard
				class="mt-16"
				title="Сервер собирает круг"
				text="Файлы на сервере — подождите, пока круг оживёт. Страницу можно не держать открытой."
			/>
		{:else if step === 'done' && result}
			<!-- 7.33 / 7.34. -->
			<StatusCard
				title="Круг на месте"
				text={result.verified
					? `${plural(result.posts, WORD.post)}, ${plural(result.names, WORD.name)}, ${formatBytes(result.bytes)} — сверено с файлом архива, ничего не потерялось.`
					: `${plural(result.posts, WORD.post)}, ${plural(result.names, WORD.name)}, ${formatBytes(result.bytes)} — с файлом архива сошлось не всё.`}
			/>
			{#if allHere}
				<!-- Все, кроме вас, уже на этом сервере: письма не нужны, круг у них в списке. -->
				<SettingsRow
					class="mt-16"
					title="Все уже на этом сервере"
					subtitle="круг уже в их списке кругов — письма не нужны"
					chevron={false}
					divided="both"
				/>
			{:else if result.invited > 0}
				<SettingsRow
					class="mt-16"
					title="Приглашения отправлены"
					value={String(result.invited)}
					chevron={false}
					divided="both"
				/>
			{:else}
				<SettingsRow
					class="mt-16"
					title="Приглашения не отправлены"
					subtitle="позвать можно сейчас или позже — в участниках круга"
					divided="both"
					onclick={() =>
						goto(
							`/circles/${result?.circle_id}/settings/members?back=${encodeURIComponent(doneUrl(result?.circle_id ?? ''))}`
						)}
				/>
			{/if}
			{#if !allHere}
				<Hint>Кто войдёт сюда той же почтой, попадёт в своё имя.</Hint>
			{/if}
			<Button class="mt-16" variant="colored" onclick={() => goto(`/circles/${result?.circle_id}`)}>
				Открыть круг
			</Button>
		{/if}
		{#if error}
			<Hint class="mt-8">{error}</Hint>
		{/if}
	</FormLayout>
{/if}

{#if askOwner && archive?.owner}
	<!-- 7.29б (A12): фон закрывает окно; «Нет» — на 7.29в, а не закрытие. -->
	<Scrim onclick={() => (askOwner = false)} />
	<Dialog label="{archive.owner.name} — это вы?" ondismiss={() => (askOwner = false)}>
		<div class="dlgq">{archive.owner.name} — это вы?</div>
		<MemberRow
			initial={circleInitial(archive.owner.name)}
			name={archive.owner.name}
			subtitle="владелец круга «{circleName}»"
			color={memberAvatarColor(0)}
		/>
		<div class="rowin ask">
			<Button variant="ghost" onclick={notOwner}>Нет</Button>
			<Button onclick={() => void revive()}>Да, это я</Button>
		</div>
	</Dialog>
{/if}
