<script lang="ts">
	import { closePanel } from '$lib/navigation/up';
	import EditWindowPicker from '$ui/forms/EditWindowPicker.svelte';
	import ConfirmDialog from '$ui/overlays/ConfirmDialog.svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { getContext, onMount } from 'svelte';
	import Avatar from '$ui/data/Avatar.svelte';
	import TextButton from '$ui/forms/TextButton.svelte';
	import FilePicker from '$ui/forms/FilePicker.svelte';
	import AvatarCrop from '$ui/overlays/AvatarCrop.svelte';
	import Chip from '$ui/forms/Chip.svelte';
	import ChipGroup from '$ui/forms/ChipGroup.svelte';
	import ColorSwatches from '$ui/forms/ColorSwatches.svelte';
	import DangerZone from '$ui/forms/DangerZone.svelte';
	import FieldDisplay from '$ui/forms/FieldDisplay.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import Loading from '$ui/Loading.svelte';
	import Input from '$ui/forms/Input.svelte';
	import Label from '$ui/forms/Label.svelte';
	import MemberRow from '$ui/data/MemberRow.svelte';
	import Meter from '$ui/forms/Meter.svelte';
	import SettingsRow from '$ui/data/SettingsRow.svelte';
	import Switch from '$ui/forms/Switch.svelte';
	import { saveSharePlace } from '$lib/journal/place-pref';
	import FormLayout from '$lib/layouts/FormLayout.svelte';
	import { splitLayout } from '$lib/session/layout.svelte';
	import { authErrorHint } from '$lib/auth/auth';
	import {
		customHoursFromSec,
		deleteCircle,
		editWindowFromSec,
		editWindowToSec,
		fetchCircleInvites,
		fetchQuota,
		isValidCustomHours,
		loadSettingsBundle,
		loadSettingsBundleCached,
		patchCircle,
		type CircleSettings,
		type EditWindowKey,
		type MemberInfo,
		type SettingsBundle
	} from '$lib/circles/settings';
	import { paintFromSnapshots } from '$lib/journal/snapshot-first';
	import { notifySummary } from '$lib/settings/notify-mute';
	import { formatBytes } from '$lib/format/bytes';
	import { formatCutoffDate, formatSessionDay, pluralPeople, pluralPosts } from '$lib/format/time';
	import { CIRCLE_CTX, type CircleContext } from '$lib/journal/context';
	import { getMediaUrl, revokeMediaUrl, seedMediaUrl } from '$lib/media/objectUrl';
	import { uploadBlob } from '$lib/journal/posts';
	import type { CroppedImage } from '$lib/media/crop';
	import { resolveMediaUrls } from '$lib/media/batch';
	import { setCircleColor, circleInitial } from '$lib/circles/meta';
	import type { CircleColor } from '$lib/theme/colors';
	import { CIRCLE_COLORS } from '$lib/theme/colors';

	const circle = getContext<CircleContext>(CIRCLE_CTX);
	// На широком экране пункты, ведущие на отдельные экраны, стоят в левой
	// колонке; в правой главной форме они не повторяются.
	const wide = $derived(splitLayout());

	let name = $state('');
	let savedName = $state('');
	let color = $state<CircleColor>('olive');
	// Цвет, который уже на сервере: эффект ниже сохраняет только выбор
	// человека, а не применённый снимок или ответ сети (C105).
	let appliedColor: CircleColor = 'olive';
	let editWindow = $state<EditWindowKey>('1h');
	let customHours = $state(24);
	let canSettings = $state(false);
	let isOwner = $state(false);
	let inviteWho = $state<'all' | 'owner'>('all');
	let inviteKindDefault = $state<'single' | 'multi'>('single');
	let members = $state<MemberInfo[]>([]);
	let avatarUrls = $state<Record<string, string>>({});
	let circlePhotoUrl = $state('');
	let photoBlobId = $state('');
	let cropFile = $state<File | undefined>();
	let photoPicker: FilePicker | undefined = $state();
	let usedBytes = $state(0);
	let quotaBytes = $state<number | undefined>();
	// Место владельцу видно и без квоты (сервер без лимита): занято и вход в
	// архив с очисткой нужны всегда, шкала и «из N» — только при квоте.
	let quotaLoaded = $state(false);
	let loading = $state(true);
	let error = $state('');
	let colorReady = $state(false);
	let ownerLeaveOpen = $state(false);
	let deleteOpen = $state(false);
	let deleteConfirm = $state('');
	let deleteError = $state('');
	let deleteLoading = $state(false);
	let deletePostCount = $state<number | null>(null);
	let deleteUsedBytes = $state<number | null>(null);
	let liveCount = $state(0);
	let nameHint = $state('');
	const customHoursHintText = 'Укажите целое число часов от 1 до 8760';
	let customHoursHint = $state('');

	const activeMembers = $derived(members.filter((m) => m.status === 'active'));
	const previewMembers = $derived(activeMembers.slice(0, 3));
	const soloCircle = $derived(activeMembers.length === 1);

	function memberSubtitle(m: MemberInfo): string {
		if (m.identity_id === circle.identityId) {
			return 'это вы';
		}
		const parts: string[] = [];
		if (m.is_owner) parts.push('владелец');
		else if (m.can_settings) parts.push('может менять настройки');
		return parts.join(' · ');
	}

	function memberColor(m: MemberInfo, index: number): string {
		const palette = Object.values(CIRCLE_COLORS);
		return palette[index % palette.length].cssVar;
	}

	function memberSrc(m: MemberInfo): string | undefined {
		if (m.identity_id === circle.identityId && circle.avatarUrl) return circle.avatarUrl;
		return avatarUrls[m.identity_id];
	}

	async function loadCirclePhoto(blobId?: string) {
		if (blobId) {
			if (blobId !== photoBlobId) revokeMediaUrl(circle.origin, blobId);
			circlePhotoUrl = await getMediaUrl(circle.origin, blobId);
			photoBlobId = blobId;
		} else {
			circlePhotoUrl = '';
			photoBlobId = '';
		}
	}

	async function loadAvatars(list: MemberInfo[]) {
		const byBlob = new Map<string, string[]>();
		for (const m of list) {
			if (!m.avatar_blob_id || avatarUrls[m.identity_id]) continue;
			if (m.identity_id === circle.identityId && circle.avatarUrl) continue;
			byBlob.set(m.avatar_blob_id, [...(byBlob.get(m.avatar_blob_id) ?? []), m.identity_id]);
		}
		if (byBlob.size === 0) return;
		const next = { ...avatarUrls };
		await resolveMediaUrls(circle.origin, [...byBlob.keys()], (blobId, url) => {
			for (const identityId of byBlob.get(blobId) ?? []) next[identityId] = url;
			avatarUrls = { ...next };
		});
	}

	// Подпись под «Уведомлениями» — что включено сейчас (владелец, 2026-10-15).
	let notifyLine = $state('');
	// Свежий ответ сети уже на экране — поздний снимок его не перетирает (C100).
	let freshApplied = false;
	let cachedRequested = false;
	// Снимок нарисован: сеть уточняет форму, но не прячет её загрузкой и
	// ошибкой (C105).
	let cachedShown = false;
	let errorHint = $state('');

	/** Настройки и участники в форму: общая часть снимка и ответа сети. */
	function applySettings(settings: CircleSettings, list: MemberInfo[]) {
		name = settings.name;
		savedName = settings.name;
		color = circle.color;
		appliedColor = color;
		editWindow = editWindowFromSec(settings.edit_window_sec);
		customHoursHint = '';
		if (editWindow === 'custom' && settings.edit_window_sec != null) {
			const parsed = customHoursFromSec(settings.edit_window_sec);
			if (parsed === null) {
				customHours = Math.round(settings.edit_window_sec / 3600);
				customHoursHint = customHoursHintText;
			} else {
				customHours = parsed;
			}
		}
		canSettings = settings.can_settings ?? false;
		isOwner = settings.is_owner ?? false;
		inviteWho = settings.invite_who ?? 'all';
		inviteKindDefault = settings.invite_kind_default ?? 'single';
		members = list;
		void loadCirclePhoto(settings.circle_avatar_blob_id);
	}

	/**
	 * То, что раньше доезжало отдельными ответами после первого кадра: квота —
	 * блок «Место», уведомления — подпись строки. Оба меняли высоту уже
	 * нарисованного экрана и сдвигали возвращённую прокрутку (C125).
	 */
	function applyExtras(bundle: SettingsBundle) {
		if (bundle.quota) {
			usedBytes = bundle.quota.used_bytes;
			quotaBytes = bundle.quota.quota_bytes;
			quotaLoaded = true;
		}
		if (bundle.notify) notifyLine = notifySummary(bundle.notify, formatSessionDay);
	}

	// Снимок настроек и участников — первый кадр (C100): экран не ждёт сети,
	// свежесть и приглашения приходят ответом следом.
	async function loadCached() {
		if (cachedRequested) return;
		cachedRequested = true;
		const painted = await paintFromSnapshots(
			() => freshApplied,
			async () => {
				const bundle = await loadSettingsBundleCached(circle.origin, circle.circleId);
				if (!bundle) return undefined;
				return () => {
					applySettings(bundle.settings, bundle.members);
					applyExtras(bundle);
					void loadAvatars(bundle.members.filter((m) => m.status === 'active').slice(0, 3));
					void loadCirclePhoto(bundle.settings.circle_avatar_blob_id);
				};
			}
		);
		if (!painted) return;
		cachedShown = true;
		loading = false;
		colorReady = true;
	}

	async function load() {
		// Снимок уже нарисован — держим форму на экране, загрузку не показываем.
		if (!cachedShown) loading = true;
		error = '';
		try {
			const bundle = await loadSettingsBundle(circle.origin, circle.circleId);
			freshApplied = true;
			applySettings(bundle.settings, bundle.members);
			applyExtras(bundle);
			try {
				await loadAvatars(bundle.members.filter((m) => m.status === 'active').slice(0, 3));
			} catch {
				/* фото не обязательны: остаётся буква */
			}
			liveCount = 0;
			if (inviteWho === 'all' || isOwner) {
				try {
					liveCount = (await fetchCircleInvites(circle.origin, circle.circleId)).length;
				} catch {
					/* list is optional on this screen */
				}
			}
		} catch (err) {
			// Форма из снимка остаётся видимой: причина — подсказкой над ней
			// (C105). Без снимка ошибка заменяет экран, как раньше.
			const hint = authErrorHint(err);
			if (cachedShown) errorHint = hint;
			else error = hint;
		} finally {
			loading = false;
			colorReady = true;
		}
	}

	$effect(() => {
		if (!colorReady) return;
		// Применённый цвет (снимок или ответ сети) не сохраняем повторно:
		// раньше открытие настроек слало PATCH, а офлайн — ещё и ошибку на
		// весь экран поверх формы (C105).
		const c = color;
		if (c === appliedColor) return;
		void onColorChange(c);
	});

	async function onCropDone(crop: CroppedImage) {
		try {
			const blobId = await uploadBlob(circle.origin, crop);
			await patchCircle(circle.origin, circle.circleId, { avatar_blob_id: blobId });
			circlePhotoUrl = seedMediaUrl(circle.origin, blobId, crop.data, crop.type);
			photoBlobId = blobId;
			circle.circlePhotoBlobId = blobId;
			circle.circlePhotoUrl = circlePhotoUrl;
			cropFile = undefined;
			await circle.refresh();
		} catch (err) {
			throw new Error(authErrorHint(err));
		}
	}

	function onPhotoSelected(file: File) {
		if (file.type && !file.type.startsWith('image/')) {
			error = 'Нужно фото';
			return;
		}
		error = '';
		cropFile = file;
	}

	function onCropCancel() {
		cropFile = undefined;
	}

	async function clearPhoto() {
		try {
			if (photoBlobId) revokeMediaUrl(circle.origin, photoBlobId);
			await patchCircle(circle.origin, circle.circleId, { avatar_blob_id: '' });
			circlePhotoUrl = '';
			photoBlobId = '';
			circle.circlePhotoBlobId = '';
			circle.circlePhotoUrl = '';
			await circle.refresh();
		} catch (err) {
			error = authErrorHint(err);
		}
	}

	async function saveName() {
		if (!canSettings) return;
		const trimmed = name.trim();
		if (!trimmed) {
			nameHint = 'Укажите название';
			return;
		}
		nameHint = '';
		try {
			await patchCircle(circle.origin, circle.circleId, { name: trimmed });
			name = trimmed;
			savedName = trimmed;
			circle.name = trimmed;
		} catch (err) {
			error = authErrorHint(err);
		}
	}

	async function onColorChange(c: CircleColor) {
		appliedColor = c;
		color = c;
		circle.color = c;
		circle.colorHex = CIRCLE_COLORS[c].cssVar;
		await setCircleColor(circle.origin, circle.circleId, c);
		if (canSettings) {
			try {
				await patchCircle(circle.origin, circle.circleId, { color: c });
			} catch (err) {
				// Форма из снимка остаётся: причина — подсказкой (C105).
				const hint = authErrorHint(err);
				if (cachedShown) errorHint = hint;
				else error = hint;
			}
		}
	}

	async function onEditWindow(key: EditWindowKey) {
		if (!canSettings) return;
		editWindow = key;
		if (key === 'custom' && !isValidCustomHours(customHours)) {
			customHoursHint = customHoursHintText;
			return;
		}
		customHoursHint = '';
		try {
			await patchCircle(circle.origin, circle.circleId, {
				edit_window_sec: editWindowToSec(key, customHours)
			});
		} catch (err) {
			error = authErrorHint(err);
		}
	}

	async function onCustomHoursChange() {
		if (!canSettings || editWindow !== 'custom') return;
		if (!isValidCustomHours(customHours)) {
			customHoursHint = customHoursHintText;
			return;
		}
		customHoursHint = '';
		try {
			await patchCircle(circle.origin, circle.circleId, {
				edit_window_sec: editWindowToSec('custom', customHours)
			});
		} catch (err) {
			error = authErrorHint(err);
		}
	}

	async function onInviteWho(who: 'all' | 'owner') {
		if (!canSettings) return;
		inviteWho = who;
		try {
			await patchCircle(circle.origin, circle.circleId, { invite_who: who });
		} catch (err) {
			error = authErrorHint(err);
		}
	}

	async function onInviteKindDefault(kind: 'single' | 'multi') {
		if (!canSettings) return;
		inviteKindDefault = kind;
		try {
			await patchCircle(circle.origin, circle.circleId, { invite_kind_default: kind });
		} catch (err) {
			error = authErrorHint(err);
		}
	}

	const canInvite = $derived(inviteWho === 'all' || isOwner);

	const deleteImpactHint = $derived.by(() => {
		if (deletePostCount === null || deleteUsedBytes === null) return '';
		return `${pluralPosts(deletePostCount)}, ${formatBytes(deleteUsedBytes)} фотографий и весь журнал ${pluralPeople(activeMembers.length)} исчезнут с сервера. Восстановить будет нечем.`;
	});

	function clearDeleteUrlParam() {
		const url = new URL(page.url.href);
		if (!url.searchParams.has('delete')) return;
		url.searchParams.delete('delete');
		const next = url.search ? `${url.pathname}${url.search}` : url.pathname;
		goto(next, { replaceState: true });
	}

	function closeDeleteDialog() {
		deleteOpen = false;
		deleteConfirm = '';
		deleteError = '';
		clearDeleteUrlParam();
	}

	async function openDeleteDialog() {
		if (!isOwner) return;
		deleteConfirm = '';
		deleteError = '';
		deleteOpen = true;
		if (deletePostCount !== null && deleteUsedBytes !== null) return;
		try {
			const quota = await fetchQuota(circle.origin, circle.circleId);
			deletePostCount = quota.post_count;
			deleteUsedBytes = quota.used_bytes;
		} catch (err) {
			deleteError = authErrorHint(err);
		}
	}

	async function onDeleteCircle() {
		if (deleteConfirm !== savedName.trim()) {
			deleteError = 'Введите название круга точно';
			return;
		}
		deleteLoading = true;
		deleteError = '';
		try {
			await deleteCircle(circle.origin, circle.circleId, deleteConfirm);
			goto('/circles');
		} catch (err) {
			deleteError = authErrorHint(err);
			deleteLoading = false;
		}
	}

	function goBack() {
		void closePanel();
	}

	async function onLeave() {
		if (isOwner) {
			ownerLeaveOpen = true;
			return;
		}
		goto(`/circles/${circle.circleId}/settings/leave`);
	}

	function onDangerItem(label: string) {
		if (label === 'Передать владение') {
			goto(`/circles/${circle.circleId}/settings/members?transfer=1`);
		} else if (label === 'Покинуть круг') {
			void onLeave();
		} else if (label === 'Перенести на другой сервер') {
			goto(`/circles/${circle.circleId}/move`);
		} else if (label === 'Удалить круг и все записи') {
			void openDeleteDialog();
		}
	}

	$effect(() => {
		if (loading || !isOwner || deleteOpen) return;
		if (page.url.searchParams.get('delete') !== '1') return;
		void openDeleteDialog();
	});

	// Место со снимков (B3) — личная настройка в круге, хранится на сервере
	// и приходит на все устройства. Пишется по нажатию; отказ — положение
	// возвращается, причина в строке ошибки.
	async function savePlace(on: boolean) {
		try {
			circle.sharePlace = await saveSharePlace(circle.origin, circle.circleId, on);
		} catch (err) {
			circle.sharePlace = !on;
			error = authErrorHint(err);
		}
	}

	onMount(() => {
		void (async () => {
			await loadCached();
			await load();
		})();
	});
</script>

<!-- Свой архив — любому, в любой момент (A7, решение владельца 2026-10-14):
     в архивацию — до отсечки, иначе всё, что человек видел в круге. -->
{#snippet ownArchive(divided: 'top' | 'bottom' | 'both')}
	<SettingsRow
		title="Скачать свой архив"
		subtitle={circle.archiveCycle?.active
			? `всё, что вы видели до ${formatCutoffDate(circle.archiveCycle.cutoff_date)}${circle.archiveCycle.personal_archive_bytes ? ` · ${formatBytes(circle.archiveCycle.personal_archive_bytes)}` : ''}`
			: 'всё, что вы видели в круге: лента и фото'}
		{divided}
		onclick={() => goto(`/circles/${circle.circleId}/archive`)}
	/>
{/snippet}

<FormLayout app color={circle.color} title="Настройки круга" onback={goBack}>
	{#if loading}
		<Loading />
	{:else if error}
		<Hint class="gutter">{error}</Hint>
	{:else}
		{#if errorHint}<Hint class="gutter">{errorHint}</Hint>{/if}
		<Avatar
			initial={circleInitial(circle.name)}
			color={circle.colorHex}
			src={circlePhotoUrl}
			size="lg"
		/>
		<Hint centered class="mt-8">
			<TextButton onclick={() => photoPicker?.open()}>сменить фото</TextButton>
		</Hint>
		{#if circlePhotoUrl}
			<Hint class="mt-8" centered>
				<TextButton onclick={() => void clearPhoto()}>убрать фото</TextButton>
			</Hint>
		{/if}
		<FilePicker
			bind:this={photoPicker}
			accept="image/*"
			onfiles={([file]) => onPhotoSelected(file)}
		/>
		<Label class="mt-16">Название</Label>
		{#if canSettings}
			<Input active bind:value={name} onchange={() => void saveName()} />
			{#if nameHint}
				<Hint class="mt-8">{nameHint}</Hint>
			{/if}
		{:else}
			<FieldDisplay value={name} />
		{/if}

		<Label>Цвет</Label>
		<ColorSwatches bind:value={color} />

		{#if canSettings}
			<Label>Окно правок</Label>
			<EditWindowPicker
				value={editWindow}
				bind:customHours
				onpick={(key) => void onEditWindow(key)}
				oncustomchange={() => void onCustomHoursChange()}
			/>
			{#if editWindow === 'custom' && customHoursHint}
				<Hint class="mt-8">{customHoursHint}</Hint>
			{/if}
			<Hint>Новое правило подействует только на новые записи.</Hint>

			<!-- Заголовок раздела говорит, о чём выбор (владелец, 2026-10-15): кто
			     может создавать приглашения и какие. -->
			<Label>Создать приглашения</Label>
			{#if !soloCircle}
				<ChipGroup>
					<Chip selected={inviteWho === 'all'} onclick={() => void onInviteWho('all')}
						>Могут все</Chip
					>
					<Chip selected={inviteWho === 'owner'} onclick={() => void onInviteWho('owner')}>
						Только владелец
					</Chip>
				</ChipGroup>
			{/if}
			<ChipGroup class={soloCircle ? undefined : 'mt-8'}>
				<Chip
					selected={inviteKindDefault === 'single'}
					onclick={() => void onInviteKindDefault('single')}
				>
					Одноразовые
				</Chip>
				<Chip
					selected={inviteKindDefault === 'multi'}
					onclick={() => void onInviteKindDefault('multi')}
				>
					Многоразовые
				</Chip>
			</ChipGroup>
		{/if}

		{#if canInvite && !wide}
			<SettingsRow
				title="Пригласить"
				class="mt-16"
				divided="top"
				onclick={() => goto(`/circles/${circle.circleId}/settings/invite`)}
			/>
			<SettingsRow
				title="Живые ссылки"
				value={liveCount > 0 ? String(liveCount) : undefined}
				onclick={() => goto(`/circles/${circle.circleId}/settings/invites`)}
			/>
		{/if}
		{#if !wide}
			<SettingsRow
				title="Кто вы в этом круге"
				value={circle.identityName}
				onclick={() => goto(`/circles/${circle.circleId}/settings/identity`)}
			/>
			<SettingsRow
				title="Уведомления"
				subtitle={soloCircle ? undefined : notifyLine}
				onclick={() => goto(`/circles/${circle.circleId}/settings/notify`)}
			/>
		{/if}
		<SettingsRow title="Место со снимков" subtitle="точка на карте круга" divided="bottom">
			{#snippet control()}
				<Switch
					checked={circle.sharePlace}
					label="Место со снимков"
					onchange={(on) => void savePlace(on)}
				/>
			{/snippet}
		</SettingsRow>

		{#if isOwner && quotaLoaded}
			<Label class="mt-16">Место</Label>
			{#if quotaBytes}
				<Meter value={usedBytes / (1024 * 1024 * 1024)} max={quotaBytes / (1024 * 1024 * 1024)} />
				<Hint class="mt-8"
					>{formatBytes(usedBytes)} из {formatBytes(quotaBytes)} · квоту задал администратор</Hint
				>
			{:else}
				<Hint class="mt-8">{formatBytes(usedBytes)} · ограничение не задано</Hint>
			{/if}
			<!-- C43 (6.3): у владельца про архив одна строка; сроки идущей
			     архивации — внутри (6.16), своя копия — с баннера в ленте. -->
			{#if !wide}
				<SettingsRow
					class="mt-8"
					title="Архив и очистка"
					subtitle={circle.archiveCycle?.active
						? `идёт архивация: всё до ${formatCutoffDate(circle.archiveCycle.cutoff_date)} удалится ${formatSessionDay(circle.archiveCycle.deadline)}`
						: 'освободить место, сохранить круг в файл'}
					divided="both"
					onclick={() => goto(`/circles/${circle.circleId}/quota`)}
				/>
			{/if}
		{/if}
		{#if !wide}
			{@render ownArchive('bottom')}
			<!-- A9 (6.41): отделиться может любой — рядом со своим архивом, не в
			     «Необратимо»: в этом круге ничего не меняется. -->
			{#if !soloCircle}
				<SettingsRow
					title="Отделиться"
					subtitle="новый круг с тем, что вы видели, — и с теми, кого позовёте"
					divided="bottom"
					onclick={() => goto(`/circles/${circle.circleId}/split`)}
				/>
			{/if}

			<Label class="mt-16">Участники · {activeMembers.length}</Label>
			{#each previewMembers as m, i (m.identity_id)}
				<MemberRow
					initial={circleInitial(m.name)}
					name={m.name}
					subtitle={memberSubtitle(m)}
					color={memberColor(m, i)}
					src={memberSrc(m)}
					class={i === 0 ? 'pt-2' : undefined}
				/>
			{/each}
			<SettingsRow
				title={activeMembers.length > 3 ? `ещё ${activeMembers.length - 3}` : 'Все участники'}
				link
				onclick={() => goto(`/circles/${circle.circleId}/settings/members`)}
			/>
		{/if}

		{#if !soloCircle || isOwner}
			<div class="mt-16">
				<DangerZone
					items={[
						...(!soloCircle && isOwner ? ['Передать владение'] : []),
						...(!soloCircle ? ['Покинуть круг'] : []),
						// 6.32: круг живёт дальше в другом месте, новый сервер забирает его сам.
						// На широком экране перенос стоит в левом меню.
						...(isOwner
							? [...(wide ? [] : ['Перенести на другой сервер']), 'Удалить круг и все записи']
							: [])
					]}
					onitem={onDangerItem}
				/>
			</div>
		{/if}
	{/if}
</FormLayout>

{#if ownerLeaveOpen}
	<ConfirmDialog
		title="Сначала передайте владение"
		confirmLabel="Передать"
		onconfirm={() => {
			ownerLeaveOpen = false;
			goto(`/circles/${circle.circleId}/settings/members?transfer=1`);
		}}
		oncancel={() => (ownerLeaveOpen = false)}
	>
		<Hint>Пока вы владелец «{circle.name}», уйти нельзя.</Hint>
	</ConfirmDialog>
{/if}

{#if deleteOpen}
	<ConfirmDialog
		title="Удалить «{savedName}»?"
		confirmLabel="Удалить"
		loading={deleteLoading}
		onconfirm={() => void onDeleteCircle()}
		oncancel={closeDeleteDialog}
	>
		{#if deleteImpactHint}
			<Hint class="mb-16">{deleteImpactHint}</Hint>
		{/if}
		<Label class="m-0-0-8">Напишите имя круга</Label>
		<Input active bind:value={deleteConfirm} />
		{#if deleteError}
			<Hint class="mt-8">{deleteError}</Hint>
		{/if}
	</ConfirmDialog>
{/if}

{#if cropFile}
	<AvatarCrop file={cropFile} color={circle.color} ondone={onCropDone} oncancel={onCropCancel} />
{/if}
