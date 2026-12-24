<script lang="ts">
	import Avatar from '$ui/data/Avatar.svelte';
	import FilePicker from '$ui/forms/FilePicker.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import Loading from '$ui/Loading.svelte';
	import AvatarCrop from '$ui/overlays/AvatarCrop.svelte';
	import Dialog from '$ui/overlays/Dialog.svelte';
	import IconButton from '$ui/forms/IconButton.svelte';
	import Lightbox from '$ui/overlays/Lightbox.svelte';
	import Scrim from '$ui/overlays/Scrim.svelte';
	import type { MemberProfile } from '$lib/circles/settings';
	import { copyText } from '$lib/clipboard';
	import { COVER_ASPECT, COVER_OUTPUT_HEIGHT, COVER_OUTPUT_WIDTH } from '$lib/media/crop';
	import type { CroppedImage } from '$lib/media/crop';
	import { CIRCLE_COLORS } from '$lib/theme/colors';
	import type { CircleColor } from '$lib/theme/colors';

	// Карточка профиля участника (план профиля): открывается из ленты по клику
	// на имя/фото автора. Только вид — данные, фото и обложку грузит экран.
	let {
		profile,
		color,
		avatarUrl,
		coverUrl,
		loading = false,
		error = '',
		ondismiss,
		/** Откадрированная обложка своей карточки: экран загружает файл и сохраняет. */
		oncover,
		/** На время сохранения обложки кнопка занята. */
		saving = false
	}: {
		profile?: MemberProfile | null;
		color: CircleColor;
		avatarUrl?: string;
		coverUrl?: string;
		loading?: boolean;
		error?: string;
		ondismiss: () => void;
		oncover?: (crop: CroppedImage) => void;
		saving?: boolean;
	} = $props();

	let photoUrl = $state('');
	let coverPicker: FilePicker | undefined = $state();
	let cropFile = $state<File | null>(null);
	// Тап по адресу почты копирует его (замечание владельца 24.12); «Адрес
	// скопирован» висит недолго и гаснет сам.
	let emailCopied = $state(false);
	let emailCopiedTimer: ReturnType<typeof setTimeout> | undefined;

	async function copyEmail() {
		if (!profile?.email) return;
		try {
			await copyText(profile.email);
			emailCopied = true;
			clearTimeout(emailCopiedTimer);
			emailCopiedTimer = setTimeout(() => (emailCopied = false), 2000);
		} catch {
			/* буфер недоступен — адрес остаётся видимым текстом */
		}
	}

	// Цвет круга задаётся темой экрана (.ph), но карточка — оверлей поверх
	// страницы: своего --c у неё нет, и кнопка .btn.c оставалась белой
	// надписью без фона. Ставим --c на корень диалога от цвета круга
	// (fallback на цвет по умолчанию, если круга ещё нет).
	const accent = $derived(color ? CIRCLE_COLORS[color].hex : CIRCLE_COLORS['slate'].hex);

	// Дата вступления — полная, с днём: «сентябрь» без числа не отвечает на
	// вопрос «когда» (замечание владельца 24.12).
	const joinedLabel = $derived(
		profile
			? new Date(profile.joined_at).toLocaleDateString('ru-RU', {
					year: 'numeric',
					month: 'long',
					day: 'numeric'
				})
			: ''
	);
	const lastLabel = $derived(
		profile?.last_post_at
			? new Date(profile.last_post_at).toLocaleDateString('ru-RU', {
					year: 'numeric',
					month: 'long',
					day: 'numeric'
				})
			: ''
	);
	// «г.» не отрывается от года при переносе (замечание владельца 24.12):
	// неразрывный пробел внутри «2026 г.» держит их вместе.
	const nbsp = '\u00A0';
	const withYearSign = (s: string) => s.replace(/ (\d{4}) г\.$/, `${nbsp}$1${nbsp}г.`);

	function picked([f]: File[]) {
		cropFile = f ?? null;
	}

	function cropped(crop: CroppedImage) {
		cropFile = null;
		oncover?.(crop);
	}
</script>

<Scrim onclick={ondismiss} />
<Dialog
	label="Профиль"
	center
	initialFocus="container"
	{ondismiss}
	class="profile-dlg"
	style={`--c:${accent}`}
>
	<div class="profile-top">
		<IconButton name="x" label="Закрыть" onclick={ondismiss} />
	</div>
	{#if loading}
		<div class="profile-pad"><Loading compact /></div>
	{:else if error && !profile}
		<div class="profile-pad"><Hint class="bad">{error}</Hint></div>
	{:else if profile}
		<div class="profile-sheet">
			<div class="profile-cover-wrap">
				<button
					type="button"
					class="profile-cover"
					onclick={() => (coverUrl ? (photoUrl = coverUrl) : (coverPicker?.open(), null))}
				>
					{#if coverUrl}
						<img draggable="false" src={coverUrl} alt="" />
					{:else}
						<span class="profile-cover-empty"></span>
					{/if}
				</button>
				{#if profile.is_self && oncover}
					{#if coverUrl}
						<button
							type="button"
							class="profile-cover-change"
							disabled={saving}
							onclick={() => void coverPicker?.open()}
							>{saving ? 'Меняем обложку…' : 'Сменить обложку'}</button
						>
					{:else}
						<button
							type="button"
							class="profile-cover-add"
							disabled={saving}
							onclick={() => void coverPicker?.open()}
							>{saving ? 'Меняем обложку…' : 'Добавить обложку'}</button
						>
					{/if}
				{/if}
			</div>
			<div class="profile-body">
				<button
					type="button"
					class="profile-av"
					onclick={() => (avatarUrl ? (photoUrl = avatarUrl) : null)}
				>
					<Avatar
						initial={profile.name[0] ?? ''}
						{color}
						src={avatarUrl}
						style="width:76px;height:76px;font-size:26px"
					/>
				</button>
				<div class="profile-info">
					<div class="profile-name">{profile.name}</div>
					{#if profile.email}
						<button
							type="button"
							class="profile-email"
							title="Скопировать адрес"
							onclick={() => void copyEmail()}
						>
							{profile.email}
						</button>
					{/if}
					{#if joinedLabel}
						<div class="profile-sub">В круге с {withYearSign(joinedLabel)}</div>
					{/if}
					<div class="profile-sub">
						{profile.post_count}
						{profile.post_count === 1 ? 'запись' : 'записей'}
						{#if lastLabel}
							· последняя {withYearSign(lastLabel)}{/if}
					</div>
					{#if emailCopied}<div class="profile-sub profile-copied">Адрес скопирован</div>{/if}
					{#if error}<Hint class="bad">{error}</Hint>{/if}
				</div>
			</div>
		</div>
	{/if}
</Dialog>

<FilePicker bind:this={coverPicker} accept="image/*" onfiles={picked} />

{#if cropFile}
	<AvatarCrop
		file={cropFile}
		{color}
		shape="square"
		aspect={COVER_ASPECT}
		outWidth={COVER_OUTPUT_WIDTH}
		outHeight={COVER_OUTPUT_HEIGHT}
		hint="Обложка карточки: 3:2"
		ondone={cropped}
		oncancel={() => (cropFile = null)}
	/>
{/if}

{#if photoUrl}
	<Lightbox fixed onclose={() => (photoUrl = '')}>
		{#snippet media()}
			<img draggable="false" src={photoUrl} alt="" />
		{/snippet}
	</Lightbox>
{/if}

<style>
	.profile-pad {
		padding: 20px;
	}
	.profile-sheet {
		display: flex;
		flex-direction: column;
	}
	.profile-cover {
		display: block;
		position: relative;
		width: 100%;
		padding: 0;
		border: none;
		background: none;
		overflow: hidden;
		/* Пропорция на контейнере: у самой картинки своя внутренняя, и
		   aspect-ratio на <img> не срабатывает. */
		aspect-ratio: 3 / 2;
	}
	.profile-cover img,
	.profile-cover-empty {
		position: absolute;
		inset: 0;
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
		border-radius: 0;
		background: var(--line);
	}
	.profile-cover-wrap {
		position: relative;
		width: 100%;
		aspect-ratio: 3 / 2;
		overflow: hidden;
	}
	.profile-cover-add {
		position: absolute;
		inset: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		background: rgba(33, 30, 28, 0.55);
		color: #fff;
		font-size: 17px;
		font-weight: 600;
		border: none;
		padding: 0;
		margin: 0;
		cursor: pointer;
		border-radius: 0;
	}
	.profile-cover-change {
		position: absolute;
		right: 10px;
		bottom: 10px;
		background: rgba(33, 30, 28, 0.75);
		color: #fff;
		font-size: 12.5px;
		padding: 4px 8px;
		border-radius: 10px;
		border: none;
		cursor: pointer;
		pointer-events: auto;
	}
	.profile-body {
		display: flex;
		/* Аватар и текстовый блок выровнены по центрам (замечание владельца
		   24.12); круг фиксированный 76 px, при переносе строк блок просто
		   вырастает вниз и вверх без петли «ширина ↔ высота». */
		align-items: center;
		gap: 12px;
		padding: 12px 16px 16px;
	}
	.profile-top {
		display: flex;
		justify-content: flex-end;
		padding: 6px 8px 0;
	}
	/* Аватар фиксированный 76 px — высота блока текста без переноса (замер
	   настоящего размещения: строки 20 + 15,5×3 + зазоры 3×3 = 75,5 px;
	   прежние 88 px были сняты с smoke-маршрута, где карточка стояла внутри
	   .ph и метрики строк были завышены). Решение владельца 24.12: переменный
	   по размеру круг — плохая идея; при переносе блок выше круга — спокойное
	   расхождение вместо петли «ширина ↔ высота» от CSS-stretch. */
	.profile-av {
		width: 76px;
		height: 76px;
		padding: 0;
		border: none;
		background: none;
		flex-shrink: 0;
	}
	.profile-info {
		display: flex;
		flex-direction: column;
		gap: 3px;
		min-width: 0;
	}
	.profile-name {
		font-size: 17px;
		font-weight: 600;
		color: var(--ink);
	}
	.profile-email {
		font-size: 12.5px;
		color: var(--ink);
		font-variant-numeric: tabular-nums;
		padding: 0;
		border: none;
		background: none;
		text-align: left;
		cursor: pointer;
	}
	.profile-copied {
		color: var(--c);
	}
	.profile-sub {
		font-size: 12.5px;
		color: var(--muted);
	}
</style>
