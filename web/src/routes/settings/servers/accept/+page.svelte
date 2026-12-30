<script lang="ts">
	import { loadServerCard, type ServerCardState } from '$lib/instance/serverCard';
	let serverCard = $state<ServerCardState>({ connection: 'checking' });
	import { closePanel } from '$lib/navigation/up';
	import { goto, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import Button from '$ui/forms/Button.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import Input from '$ui/forms/Input.svelte';
	import SizeField from '$ui/forms/SizeField.svelte';
	import Label from '$ui/forms/Label.svelte';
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
		createReviveTask,
		type RevivePendingSummary,
		reviverIsStranger,
		reviveTaskFailureText,
		reviveUploadBackgroundSupported,
		unlock,
		type LoadedArchive,
		type OpenedFile,
		type ReviveResult,
		type ReviveRoom
	} from '$lib/archive/revive';
	import { fetchIncomingMove, moveErrorText, type IncomingMoveView } from '$lib/circles/movein';
	import {
		clearHeldReviveSource,
		heldReviveSource,
		initReviveAndroidBackground,
		liveUploadProgress,
		refreshReviveTasks,
		reviveAndroidBackground,
		reviveTaskLists,
		runBackgroundReviveUpload,
		saveHeldReviveSource,
		syncNativeRevive,
		tasksForOrigin
	} from '$lib/archive/reviveActive.svelte';

	// «Принять круг» (7.19) и оживление из архива (7.27–7.34).
	// Файл и пароль читаются только в формах подготовки. Как только задача
	// создана (просьба о месте или оживление), все её состояния рисуются одной
	// карточкой в «Задачах» — отдельных экранов состояний задачи нет (C253).
	const MB = 1024 * 1024;
	// У сервера на своём адресе origin — пустая строка: не проверять как истину.
	let origin = $state(page.url.searchParams.get('origin') ?? '');
	let choosingServer = $state(false);
	let preparing = $state(true);
	let placeRequestId = $state<string | undefined>();
	$effect(() => {
		loadSourceUrl(origin);
	});

	type Step = 'choose' | 'password' | 'review' | 'who';
	let step = $state<Step>('choose');
	let accountId = $state('');
	let pendingSummary = $state<RevivePendingSummary | undefined>();
	let serverName = $state('');
	const host = $derived(displayHost(origin));
	let freeRoom = $state<ReviveRoom | undefined>();
	let incomingMove = $state<IncomingMoveView | null>(null);
	let file = $state<File | undefined>();
	let opened = $state<OpenedFile | undefined>();
	let password = $state('');
	let passwordWrong = $state(false);
	let archive = $state<LoadedArchive | undefined>();
	let room = $state<ReviveRoom | undefined>();
	let sendInvites = $state(false);
	let busy = $state(false);
	let busyNote = $state('');
	let error = $state('');
	let picker = $state<FilePicker | undefined>();
	let placeBytes = $state(0);
	let readingNote = $state('');
	let myEmail = $state('');
	let askOwner = $state(false);
	let newName = $state('');
	let newGender = $state<'' | 'm' | 'f'>('');
	let greeting = $state('');
	let newAvatar = $state<CroppedImage | undefined>();
	let invitable = $state(0);

	// Зачем открывается выбор файла: новая подготовка, «Место дали» (сразу
	// оживить после чтения) или докачка прерванной задачи загрузки.
	type PickMode = 'prepare' | 'approved' | 'resume';
	let pickMode = $state<PickMode>('prepare');
	let resumeTaskId = $state<string | undefined>();

	const stranger = $derived(!!archive && reviverIsStranger(archive, myEmail));
	const people = $derived(
		(archive?.people ?? []).slice(0, 5).map((name, i) => ({
			name,
			initial: circleInitial(name),
			color: memberAvatarColor(i)
		}))
	);
	const morePeople = $derived(Math.max(0, (archive?.people.length ?? 0) - people.length));
	const need = $derived(archive?.circleBytes ?? 0);
	const circleName = $derived(String(archive?.manifest.circle_name ?? ''));
	const circleColorToken = $derived(archive?.circleColor ?? '');
	const circleColor = $derived(
		circleColorToken in CIRCLE_COLORS ? (circleColorToken as CircleColor) : undefined
	);

	onMount(async () => {
		void loadServerCard(origin).then((next) => (serverCard = next));
		const sessions = await loadSessions();
		const s = sessions.find((x) => x.origin === origin);
		serverName = s?.name ?? '';
		myEmail = s?.email ?? '';
		accountId = s?.account_id ?? '';
		const saved = readRevivePendingSummary(revivePendingStorageKey(origin, accountId));
		const [roomRes, moveRes] = await Promise.all([
			fetchReviveRoom(origin, saved?.circleBytes ?? 0).catch(() => undefined),
			fetchIncomingMove(origin).catch(() => undefined),
			refreshReviveTasks(origin),
			initReviveAndroidBackground(),
			syncNativeRevive(origin)
		]);
		freeRoom = roomRes;
		incomingMove = moveRes?.move ?? null;
		pendingSummary = summaryMatchesRequest(saved, freeRoom?.request) ? saved : undefined;
		if (saved && !pendingSummary) {
			clearRevivePendingSummary(revivePendingStorageKey(origin, accountId));
		} else if (pendingSummary?.circleBytes) {
			placeBytes = Math.ceil(pendingSummary.circleBytes / MB) * MB;
		}
		preparing = false;
		if (step === 'choose') {
			maybeAutoStartApproved(freeRoom?.request);
			if (!autoStartingPlace) void restoreArchive();
		}
	});

	// Пока человек смотрит «Принять круг», карточки задач сами получают
	// изменения с сервера: ответ администратора, переход в сбор и готовность.
	$effect(() => {
		if (step !== 'choose' || preparing) return;
		const currentOrigin = origin;
		const timer = setInterval(() => {
			void refreshReviveTasks(currentOrigin);
			void syncNativeRevive(currentOrigin);
			fetchReviveRoom(currentOrigin, 0)
				.then((roomNext) => {
					if (origin !== currentOrigin) return;
					freeRoom = roomNext;
					const saved = readRevivePendingSummary(revivePendingStorageKey(origin, accountId));
					const matched = summaryMatchesRequest(saved, roomNext.request) ? saved : undefined;
					pendingSummary = matched;
					if (saved && !matched) {
						clearRevivePendingSummary(revivePendingStorageKey(origin, accountId));
					}
					maybeAutoStartApproved(roomNext.request);
				})
				.catch(() => undefined);
		}, 3000);
		return () => clearInterval(timer);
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
			pickMode = 'prepare';
			await openArchiveFile(restored.file);
		} catch {
			await androidArchiveForget();
		}
	}

	function openPicker(mode: PickMode, taskId?: string) {
		if (preparing) return;
		pickMode = mode;
		resumeTaskId = taskId;
		error = '';
		picker?.open();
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
		readingNote = 'Читаем файл…';
		try {
			opened = await openFile(f);
			if (opened.encrypted) {
				step = 'password';
			} else {
				await load(opened.src, (note) => (readingNote = note));
			}
		} catch {
			error = 'Это не файл архива круга Wynd.';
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

		const mode = pickMode;
		const resumeId = resumeTaskId;
		pickMode = 'prepare';
		resumeTaskId = undefined;

		if (mode === 'resume' && resumeId) {
			const task = tasksForOrigin(origin).find((t) => t.id === resumeId);
			if (task) {
				const arc = archive;
				step = 'choose';
				void runBackgroundReviveUpload(origin, task, arc, {
					sendInvites: false,
					nativeBackground: !(opened?.encrypted === true)
				});
				return;
			}
		}
		if (mode === 'approved' && room.fits) {
			await launchRevive(false);
			return;
		}
		if (!room.fits && room.request?.status === 'pending') {
			// Просьба о месте уже висит на сервере — её состояние живёт на карточке.
			saveHeldReviveSource(origin, {
				archive,
				sendInvites,
				encrypted: opened?.encrypted === true,
				requestId: room.request.id,
				operationKey: room.request.operation_key ?? archiveOperationKey(archive)
			});
			clearPreparedArchive();
			step = 'choose';
			return;
		}
		step = 'review';
	}

	function clearPreparedArchive() {
		archive = undefined;
		opened = undefined;
		file = undefined;
		room = undefined;
	}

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
			saveHeldReviveSource(origin, {
				archive,
				sendInvites,
				encrypted: opened?.encrypted === true,
				requestId: placeRequestId,
				operationKey: archiveOperationKey(archive)
			});
			freeRoom = await fetchReviveRoom(origin, archive.circleBytes);
			// Задача создана — её состояние теперь на карточке в «Задачах».
			clearPreparedArchive();
			step = 'choose';
		} catch (err) {
			error = authErrorHint(err);
		} finally {
			busy = false;
		}
	}

	// Повторная просьба после отказа — прямо на карточке, без выбора файла.
	async function reaskPlace(request: NonNullable<ReviveRoom['request']>) {
		const minBytes = pendingSummary?.circleBytes ?? 0;
		if (minBytes && placeBytes < minBytes) {
			error = `Попросите не меньше ${formatBytes(minBytes)} — столько нужно кругу`;
			return;
		}
		busy = true;
		error = '';
		try {
			await requestRevivePlace(origin, placeBytes, request.circle_name, request.operation_key);
			freeRoom = await fetchReviveRoom(origin, 0);
		} catch (err) {
			error = authErrorHint(err);
		} finally {
			busy = false;
		}
	}

	function startRevive() {
		if (stranger && archive?.owner) {
			askOwner = true;
			return;
		}
		void launchRevive();
	}

	function notOwner() {
		askOwner = false;
		error = '';
		step = 'who';
	}

	async function launchRevive(asNew = false) {
		if (!archive) return;
		const name = newName.trim();
		if (asNew && !name) {
			error = 'Введите имя';
			return;
		}
		await launchReviveWith(archive, {
			sendInvites,
			...(asNew
				? {
						newMember: { name, gender: newGender, body: greeting.trim() || undefined },
						newAvatar
					}
				: {}),
			back: asNew ? 'who' : 'review'
		});
	}

	async function launchReviveWith(
		arc: LoadedArchive,
		options: {
			sendInvites: boolean;
			newMember?: { name: string; gender: '' | 'm' | 'f'; body?: string };
			newAvatar?: CroppedImage;
			nativeBackground?: boolean;
			back: Step;
		}
	) {
		const nativeBackground = options.nativeBackground ?? !(opened?.encrypted === true);
		error = '';
		askOwner = false;
		busy = true;
		const launchOrigin = origin;
		try {
			const task = await createReviveTask(launchOrigin, {
				circle_name: String(arc.manifest.circle_name),
				circle_color: arc.circleColor,
				total_bytes: arc.bytes,
				operation_key: archiveOperationKey(arc)
			});
			reviveTaskLists[launchOrigin] = [
				...(reviveTaskLists[launchOrigin] ?? []).filter((t) => t.id !== task.id),
				task
			];
			clearRevivePendingSummary(revivePendingStorageKey(launchOrigin, accountId));
			pendingSummary = undefined;
			clearHeldReviveSource(launchOrigin);
			// Сразу на карточку задачи: заливка продолжается в модуле фоном, даже
			// если человек уйдёт с «Принять круг» на другой экран приложения.
			clearPreparedArchive();
			step = 'choose';
			void runBackgroundReviveUpload(launchOrigin, task, arc, {
				sendInvites: options.sendInvites,
				nativeBackground,
				...(options.newMember ? { newMember: options.newMember } : {}),
				onDone: async (circleId) => {
					if (options.newMember && options.newAvatar) {
						await setIdentityAvatar(launchOrigin, circleId, options.newAvatar).catch(() => false);
					}
				}
			});
		} catch (err) {
			error = authErrorHint(err);
			if (options.back !== 'choose') step = options.back;
		} finally {
			busy = false;
		}
	}

	// Место дали, а выбранный архив ещё в памяти модуля: запускаем заливку без
	// повторного выбора файла. Кнопка выбора файла остаётся только на случай,
	// когда само приложение (вкладка) перезапускали.
	let autoStartingPlace = $state(false);
	let strangerAskedFor: object | undefined;

	function maybeAutoStartApproved(req: ReviveRoom['request'] | undefined): void {
		if (!req || req.status !== 'approved' || autoStartingPlace || step !== 'choose') return;
		const held = heldReviveSource(origin);
		if (!held) return;
		if (req.id && held.requestId && req.id !== held.requestId) return;
		if (req.operation_key && held.operationKey && req.operation_key !== held.operationKey) return;
		if (String(held.archive.manifest.circle_name) !== req.circle_name) return;
		if (
			tasksForOrigin(origin).some(
				(t) =>
					t.circle_name === req.circle_name &&
					(t.status === 'uploading' || t.status === 'collecting')
			)
		) {
			clearHeldReviveSource(origin);
			return;
		}
		if (
			reviverIsStranger(held.archive, myEmail) &&
			held.archive.owner &&
			strangerAskedFor === held
		) {
			return;
		}
		void startHeldRevive(req.id, held);
	}

	async function startHeldRevive(
		requestId?: string,
		expected = heldReviveSource(origin)
	): Promise<void> {
		if (!expected || busy || autoStartingPlace) return;
		autoStartingPlace = true;
		const currentOrigin = origin;
		try {
			const freshRoom = await fetchReviveRoom(currentOrigin, expected.archive.circleBytes).catch(
				() => undefined
			);
			if (heldReviveSource(currentOrigin) !== expected || origin !== currentOrigin) return;
			if (!freshRoom?.fits) {
				error = freshRoom
					? noRoomText(formatBytes(expected.archive.circleBytes), freshRoom, formatBytes)
					: '';
				return;
			}
			const arc = expected.archive;
			if (reviverIsStranger(arc, myEmail) && arc.owner) {
				// Чужой круг: кто оживляет — владелец архива или новый участник — решает человек.
				strangerAskedFor = expected;
				archive = arc;
				room = freshRoom;
				sendInvites = expected.sendInvites;
				placeRequestId = requestId ?? expected.requestId;
				askOwner = true;
				return;
			}
			await launchReviveWith(arc, {
				sendInvites: expected.sendInvites,
				nativeBackground: !expected.encrypted,
				back: 'choose'
			});
		} finally {
			autoStartingPlace = false;
		}
	}

	function doneAllHere(r: ReviveResult): boolean {
		return r.invited === 0 && r.not_joined === 0 && (r.already_here ?? 0) > 0;
	}

	function doneText(r: ReviveResult): string {
		const nums = `${plural(r.posts, WORD.post)}, ${plural(r.names, WORD.name)}, ${formatBytes(r.bytes)}`;
		return r.verified
			? `${nums} — сверено с файлом архива, ничего не потерялось.`
			: `${nums} — с файлом архива сошлось не всё.`;
	}

	async function changeServer(session: SessionRecord) {
		if (session.origin === origin) {
			choosingServer = false;
			return;
		}
		// Отзыв просьбы — только с формы подготовки (не с живой задачи в «Задачах»).
		const requestId =
			step === 'review' && archive
				? (placeRequestId ?? operationPlaceRequest(room, archiveOperationKey(archive), circleName))
				: undefined;
		if (requestId) {
			await withdrawOperationPlace(origin, requestId);
			clearRevivePendingSummary(revivePendingStorageKey(origin, accountId));
			placeRequestId = undefined;
		}
		const nextNeed = archive ? need : 0;
		const [nextRoom, nextMoveRes] = await Promise.all([
			fetchReviveRoom(session.origin, nextNeed),
			fetchIncomingMove(session.origin).catch(() => undefined),
			refreshReviveTasks(session.origin)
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
		const saved = readRevivePendingSummary(revivePendingStorageKey(origin, accountId));
		pendingSummary = summaryMatchesRequest(saved, nextRoom.request) ? saved : undefined;
		if (archive) room = nextRoom;
		invitable = nextInvitable;
		if (!invitable) sendInvites = false;
		placeBytes = Math.ceil(need / MB) * MB;
		error = '';
		if (step !== 'review' && step !== 'password') step = 'choose';
		const url = new URL(page.url.href);
		url.searchParams.set('origin', origin);
		replaceState(url, {});
		choosingServer = false;
	}

	function day(iso: string | undefined): string {
		return iso ? formatSessionDay(iso) : '';
	}

	function colorCss(token: string | undefined): string | undefined {
		return token && token in CIRCLE_COLORS ? CIRCLE_COLORS[token as CircleColor].cssVar : undefined;
	}

	type CardTone = 'pending' | 'active' | 'done' | 'bad';
	type CardBase = {
		key: string;
		kind: string;
		title: string;
		initial: string;
		color?: string;
		statusLabel: string;
		tone: CardTone;
		text: string;
		progress?: number;
	};
	type TaskCardVM =
		| (CardBase & { type: 'move'; actionLabel: string; onaction: () => void })
		| (CardBase & {
				type: 'place';
				state: 'pending' | 'approved' | 'rejected';
				minBytes?: number;
				hasHeld?: boolean;
		  })
		| (CardBase & {
				type: 'revive';
				action?: 'resume' | 'open-circle';
				actionLabel?: string;
				circleId?: string;
				result?: ReviveResult;
		  });

	// Все задачи принятия на этом сервере — одной карточкой, все состояния на ней.
	// Просьбу места переноса не дублируем карточкой архива.
	const taskCards = $derived.by((): TaskCardVM[] => {
		const list: TaskCardVM[] = [];
		const openMove = () =>
			void goto(`/settings/servers/accept/move?origin=${encodeURIComponent(origin)}`);
		const m = incomingMove;
		const mColor = colorCss(m?.circle.color);
		const movePendingCard =
			!!m && m.status === 'draft' && !m.fits && m.request?.status === 'pending';
		if (m && (m.status === 'pulling' || m.status === 'reviving')) {
			list.push({
				type: 'move',
				key: `move-${m.id}`,
				kind: 'Перенос с другого сервера',
				title: m.circle.name,
				initial: circleInitial(m.circle.name),
				color: mColor,
				statusLabel: 'Идёт перенос',
				tone: 'active',
				text:
					m.status === 'reviving'
						? `Файлы скачаны с ${displayHost(m.source_url)} — сервер собирает и проверяет круг. Приложение можно закрыть.`
						: `Скачиваем с ${displayHost(m.source_url)}: ${formatBytes(m.pulled_bytes)} из ${formatBytes(m.circle.bytes)}. Перенос идёт в фоне.`,
				progress:
					m.status === 'reviving'
						? 1
						: m.circle.bytes
							? Math.min(1, m.pulled_bytes / m.circle.bytes)
							: 0,
				actionLabel: 'Открыть перенос',
				onaction: openMove
			});
		} else if (movePendingCard && m?.request) {
			list.push({
				type: 'move',
				key: `move-req-${m.request.id ?? m.id}`,
				kind: 'Перенос с другого сервера',
				title: m.circle.name,
				initial: circleInitial(m.circle.name),
				color: mColor,
				statusLabel: 'Место попросили',
				tone: 'pending',
				text: `${day(m.request.created_at)} вы попросили ${formatBytes(m.request.requested_bytes)}. Ответ придёт письмом; ссылка действует до ${day(m.expires_at)}.`,
				actionLabel: 'Открыть перенос',
				onaction: openMove
			});
		} else if (m && m.status === 'failed') {
			list.push({
				type: 'move',
				key: `move-failed-${m.id}`,
				kind: 'Перенос с другого сервера',
				title: m.circle.name,
				initial: circleInitial(m.circle.name),
				color: mColor,
				statusLabel: 'Не удался перенос',
				tone: 'bad',
				text: moveErrorText(m.error),
				actionLabel: 'Открыть перенос',
				onaction: openMove
			});
		}

		const req = freeRoom?.request;
		if (
			req &&
			(req.status === 'pending' || req.status === 'approved' || req.status === 'rejected')
		) {
			const shownByMove =
				(!!m && m.status === 'draft' && !!req.id && m.request?.id === req.id) ||
				(!!req.operation_key &&
					!!m?.operation_key &&
					req.operation_key === m.operation_key &&
					movePendingCard);
			// Если по кругу уже есть задача оживления (в любом статусе: идёт заливка,
			// сбор, готово или не удалось), жизненный цикл ведёт её карточка — карточку
			// просьбы с повторным «Выбрать архив» рядом не показываем.
			const hasTask = (reviveTaskLists[origin] ?? []).some(
				(t) => t.circle_name === req.circle_name
			);
			if (!shownByMove && !hasTask) {
				const summaryOk = summaryMatchesRequest(pendingSummary, req);
				const color = summaryOk ? colorCss(pendingSummary?.circleColor) : undefined;
				const heldForCircle = (() => {
					const held = heldReviveSource(origin);
					if (!held || String(held.archive.manifest.circle_name) !== req.circle_name) return false;
					if (req.id && held.requestId && req.id !== held.requestId) return false;
					return true;
				})();
				if (req.status === 'pending') {
					list.push({
						type: 'place',
						state: 'pending',
						key: `req-${req.id ?? req.circle_name}`,
						kind: 'Оживление из архива',
						title: req.circle_name,
						initial: circleInitial(req.circle_name),
						color,
						statusLabel: 'Место попросили',
						tone: 'pending',
						text: heldForCircle
							? `${day(req.created_at)} вы попросили у администратора ${formatBytes(req.requested_bytes)} для этого круга. Ответ придёт письмом. Как только место дадут, загрузка начнётся сама — файл выбирать заново не нужно.`
							: `${day(req.created_at)} вы попросили у администратора ${formatBytes(req.requested_bytes)} для этого круга. Ответ придёт письмом. Приложение перезапускали — когда место дадут, понадобится один раз выбрать тот же файл архива.`
					});
				} else if (req.status === 'approved') {
					list.push({
						type: 'place',
						state: 'approved',
						key: `req-${req.id ?? req.circle_name}`,
						kind: 'Оживление из архива',
						title: req.circle_name,
						initial: circleInitial(req.circle_name),
						color,
						statusLabel: 'Место дали',
						tone: 'done',
						hasHeld: heldForCircle,
						text: heldForCircle
							? `Место ${formatBytes(req.requested_bytes)} выделено — можно оживить круг без повторного выбора файла.`
							: `Место ${formatBytes(req.requested_bytes)} выделено. Приложение перезапускали — выберите тот же файл архива: загрузка начнётся сразу, уже залитое повторно не пойдёт.`
					});
				} else {
					list.push({
						type: 'place',
						state: 'rejected',
						key: `req-${req.id ?? req.circle_name}`,
						kind: 'Оживление из архива',
						title: req.circle_name,
						initial: circleInitial(req.circle_name),
						color,
						statusLabel: 'В месте отказали',
						tone: 'bad',
						text: `${day(req.resolved_at ?? req.created_at)} администратор отказал в ${formatBytes(req.requested_bytes)} для этого круга.${summaryOk && pendingSummary?.circleBytes ? ` Кругу нужно ${formatBytes(pendingSummary.circleBytes)} — можно попросить меньше или выбрать другой сервер.` : ' Можно попросить меньше или выбрать другой сервер.'}`,
						minBytes: summaryOk ? pendingSummary?.circleBytes : undefined
					});
				}
			}
		}

		for (const t of tasksForOrigin(origin)) {
			if (t.status === 'done' && !t.result) continue;
			const live = liveUploadProgress[t.id];
			const uploaded = live ? live.uploaded : t.uploaded_bytes;
			const totalBytes = live ? live.total : t.total_bytes;
			const base: CardBase = {
				key: `rt-${t.id}`,
				kind: 'Оживление из архива',
				title: t.circle_name,
				initial: circleInitial(t.circle_name),
				color: colorCss(t.circle_color),
				statusLabel: '',
				tone: 'pending',
				text: ''
			};
			if (t.status === 'uploading') {
				const stalled = !live || Boolean(live.stalled);
				const bg =
					live?.background ??
					(reviveAndroidBackground.supported || reviveUploadBackgroundSupported());
				const prog = totalBytes ? Math.min(1, uploaded / totalBytes) : 0;
				list.push({
					...base,
					type: 'revive',
					statusLabel: stalled ? 'Загрузка приостановлена' : 'Загружаем',
					tone: stalled ? 'pending' : 'active',
					text: stalled
						? live?.nativeInterrupted
							? `${formatBytes(uploaded)} из ${formatBytes(totalBytes)} уже на сервере. Выберите тот же файл, чтобы продолжить — уже залитое повторно не пойдёт.`
							: `${formatBytes(uploaded)} из ${formatBytes(totalBytes)} уже на сервере. Приложение перезапускали — выберите тот же файл, уже залитое повторно не пойдёт.`
						: bg
							? `${formatBytes(uploaded)} из ${formatBytes(totalBytes)} на сервере. Приложение можно закрыть — загрузка продолжится.`
							: `${formatBytes(uploaded)} из ${formatBytes(totalBytes)} на сервере. Можно перейти на другой экран, но не закрывайте приложение — загрузка прервётся.`,
					progress: prog,
					action: stalled ? 'resume' : undefined,
					actionLabel: stalled ? 'Выбрать файл и продолжить' : undefined
				});
			} else if (t.status === 'collecting') {
				list.push({
					...base,
					type: 'revive',
					statusLabel: 'Сервер собирает',
					tone: 'active',
					text: 'Файлы на сервере — сервер собирает и проверяет круг. Приложение можно закрыть, сборка продолжится.'
				});
			} else if (t.status === 'done' && t.result) {
				// Полный состав утверждённого итога «Круг на месте» (7.33/7.34, 7.25):
				// сверка с числом имён, строка приглашений с переходом в участников,
				// напоминание о совпадении по почте и «Открыть круг».
				list.push({
					...base,
					type: 'revive',
					statusLabel: 'Готово',
					tone: 'done',
					text: doneText(t.result),
					action: 'open-circle',
					actionLabel: 'Открыть круг',
					circleId: t.result.circle_id,
					result: t.result
				});
			} else if (t.status === 'failed') {
				list.push({
					...base,
					type: 'revive',
					statusLabel: 'Не удалось',
					tone: 'bad',
					text: reviveTaskFailureText(t.error),
					action: 'resume',
					actionLabel: 'Выбрать файл и повторить'
				});
			}
		}
		return list;
	});
</script>

{#snippet placeAsk(label: string)}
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
		shell={!circleColor || step === 'choose'}
		color={step === 'choose' ? undefined : circleColor}
		app
		title={step === 'who' ? circleName : step === 'choose' ? 'Принять круг' : 'Оживить круг'}
		onback={() => {
			if (step === 'who') {
				step = 'review';
				return;
			}
			pickMode = 'prepare';
			resumeTaskId = undefined;
			// Загрузка созданной задачи идёт в модуле — «Назад» её не обрывает.
			if (step === 'password' || step === 'review') void androidArchiveForget();
			void closePanel();
		}}
	>
		<FilePicker bind:this={picker} accept=".wynd" onfiles={(files) => void pick(files)} />
		{#if step === 'choose'}
			{#if preparing}
				<Loading />
			{:else}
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
				{#if taskCards.length}
					<Label>Задачи</Label>
					{#each taskCards as card (card.key)}
						{#if card.type === 'move'}
							<AcceptTaskCard
								kind={card.kind}
								title={card.title}
								initial={card.initial}
								color={card.color}
								statusLabel={card.statusLabel}
								tone={card.tone}
								text={card.text}
								progress={card.progress}
							>
								{#snippet actions()}
									<Button variant="colored" onclick={() => card.type === 'move' && card.onaction()}>
										{card.actionLabel}
									</Button>
								{/snippet}
							</AcceptTaskCard>
						{:else if card.type === 'place' && card.state === 'approved'}
							<AcceptTaskCard
								kind={card.kind}
								title={card.title}
								initial={card.initial}
								color={card.color}
								statusLabel={card.statusLabel}
								tone={card.tone}
								text={card.text}
							>
								{#snippet actions()}
									{#if card.hasHeld}
										<Button
											variant="colored"
											loading={autoStartingPlace}
											onclick={() => void startHeldRevive()}>Оживить круг</Button
										>
									{:else}
										<Button variant="colored" onclick={() => openPicker('approved')}
											>Выбрать архив</Button
										>
									{/if}
								{/snippet}
							</AcceptTaskCard>
						{:else if card.type === 'place' && card.state === 'rejected'}
							<AcceptTaskCard
								kind={card.kind}
								title={card.title}
								initial={card.initial}
								color={card.color}
								statusLabel={card.statusLabel}
								tone={card.tone}
								text={card.text}
							>
								{#snippet children()}
									{#if card.minBytes}
										<Label>Сколько попросить</Label>
										<SizeField bind:bytes={placeBytes} />
									{/if}
								{/snippet}
								{#snippet actions()}
									<Button
										variant="colored"
										loading={busy}
										loadingLabel="Спрашиваем…"
										onclick={() => {
											const req = freeRoom?.request;
											if (req) void reaskPlace(req);
										}}>Попросить ещё раз</Button
									>
								{/snippet}
							</AcceptTaskCard>
						{:else if card.type === 'revive' && card.action === 'resume'}
							<AcceptTaskCard
								kind={card.kind}
								title={card.title}
								initial={card.initial}
								color={card.color}
								statusLabel={card.statusLabel}
								tone={card.tone}
								text={card.text}
								progress={card.progress}
							>
								{#snippet actions()}
									<Button variant="colored" onclick={() => openPicker('resume', card.key.slice(3))}>
										{card.actionLabel}
									</Button>
								{/snippet}
							</AcceptTaskCard>
						{:else if card.type === 'revive' && card.action === 'open-circle' && card.circleId && card.result}
							<AcceptTaskCard
								kind={card.kind}
								title={card.title}
								initial={card.initial}
								color={card.color}
								statusLabel={card.statusLabel}
								tone={card.tone}
								text={card.text}
							>
								{#snippet children()}
									{#if doneAllHere(card.result!)}
										<SettingsRow
											title="Все уже на этом сервере"
											subtitle="круг уже в их списке кругов — письма не нужны"
											chevron={false}
											divided="top"
										/>
									{:else if card.result!.invited > 0}
										<SettingsRow
											title="Приглашения отправлены"
											value={String(card.result!.invited)}
											chevron={false}
											divided="top"
										/>
									{:else}
										<SettingsRow
											title="Приглашения не отправлены"
											subtitle="позвать можно сейчас или позже — в участниках круга"
											divided="top"
											onclick={() =>
												card.circleId &&
												goto(
													`/circles/${card.circleId}/settings/members?back=${encodeURIComponent(page.url.pathname + page.url.search)}`
												)}
										/>
									{/if}
									{#if !doneAllHere(card.result!)}
										<Hint>Кто войдёт сюда той же почтой, попадёт в своё имя.</Hint>
									{/if}
								{/snippet}
								{#snippet actions()}
									<Button
										variant="colored"
										onclick={() => card.circleId && goto('/circles/' + card.circleId)}
									>
										{card.actionLabel}
									</Button>
								{/snippet}
							</AcceptTaskCard>
						{:else}
							<AcceptTaskCard
								kind={card.kind}
								title={card.title}
								initial={card.initial}
								color={card.color}
								statusLabel={card.statusLabel}
								tone={card.tone}
								text={card.text}
								progress={card.progress}
							/>
						{/if}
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
					onclick={() => openPicker('prepare')}
				/>
				<Hint>Круг будет перенесён полностью. Вы станете его владельцем.</Hint>
				{#if readingNote}
					<Hint class="ink">{readingNote}</Hint>
				{/if}
			{/if}
		{:else if step === 'password' && file}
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
				<Hint class="ink">Вашей почты среди участников этого круга нет.</Hint>
			{/if}
			{#if room.fits}
				{#if invitable === 0}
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
				<Button
					class="mt-16"
					variant="colored"
					onclick={startRevive}
					loading={busy}
					loadingLabel="Начинаем…"
				>
					Оживить круг
				</Button>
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
			<Button
				variant="colored"
				loading={busy}
				loadingLabel="Начинаем…"
				onclick={() => void launchRevive(true)}
			>
				Оживить круг
			</Button>
		{/if}
		{#if error}
			<Hint class="mt-8">{error}</Hint>
		{/if}
	</FormLayout>
{/if}

{#if askOwner && archive?.owner}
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
			<Button onclick={() => void launchRevive()}>Да, это я</Button>
		</div>
	</Dialog>
{/if}
