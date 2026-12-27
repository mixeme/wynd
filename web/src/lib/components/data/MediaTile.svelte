<script lang="ts">
	import Icon from '$ui/Icon.svelte';
	import IconButton from '$ui/forms/IconButton.svelte';
	import { coverRectStyle, isCoverRect, type CoverRect } from '$lib/media/crop';
	import { formatBytes } from '$lib/format/bytes';
	import { formatDuration } from '$lib/media/record';

	type MediaKind = 'photo' | 'video';

	type Feed = {
		variant: 'feed';
		src?: string;
		/**
		 * Кадра ролика нет, но файл уже на устройстве: плитка показывает сам
		 * ролик на паузе. На Firefox Android только так виден кадр (C107).
		 */
		videoSrc?: string;
		kind?: MediaKind;
		count?: number;
		locationLabel?: string;
		/** Кадр обложки (4.3): лента рисует этот квадрат снимка. */
		crop?: CoverRect;
		/** Длительность ролика в углу (4.16а); нет — только значок. */
		durationMs?: number;
		/** Пока файл не пришёл: ход скачивания или «не загрузилось». */
		loading?: { received: number; total: number };
		failed?: boolean;
		onclick?: () => void;
	};

	type Grid = {
		variant: 'grid';
		src?: string;
		kind?: MediaKind;
		count?: number;
		durationMs?: number;
		onclick: () => void;
	};

	type Album = {
		variant: 'album';
		src?: string;
		kind?: MediaKind;
		durationMs?: number;
		coverLabel?: string;
		selected?: boolean;
		onclick: () => void;
	};

	type HeaderMini = {
		variant: 'headerMini';
		src?: string;
		kind?: MediaKind;
		'aria-label': string;
		onclick: () => void;
	};

	type Compose = {
		variant: 'compose';
		src?: string;
		/** Ролик без кадра: плитка рисует сам ролик на паузе (C107). */
		videoSrc?: string;
		kind?: MediaKind;
		isCover?: boolean;
		/** Кадр обложки: плитка показывает то, что увидит лента. */
		crop?: CoverRect;
		/** Метка на плитке-обложке — дверь в кадр (4.2 → 4.3). */
		coverMark?: string;
		fileName?: string;
		/** Ролик или звук ещё сжимается (4.2а): плитка приглушена, поверх —
		 *  сколько сжато (0…1); null — ждёт своей очереди, без числа. */
		progress?: number | null;
		onclick: () => void;
		onremove?: () => void;
	};

	let props: Feed | Grid | Album | HeaderMini | Compose = $props();

	// Ролик в плитке — картинка его кадра и значок посередине (5.5): сам ролик качается и
	// играет только по касанию. Десяток видеоэлементов в ленте вешал телефон
	// (план 49). Кадра нет — плитка пустая, со значком; у ролика, который ещё
	// на устройстве, вместо кадра рисуется сам ролик (C107).
	const isVideo = $derived(props.kind === 'video');
	// Длительность в правом нижнем углу (4.16а, план 46, C47); у роликов,
	// отправленных раньше, её нет — тогда только значок.
	const duration = $derived.by(() => {
		if (!isVideo) return '';
		const ms =
			props.variant === 'feed' || props.variant === 'grid' || props.variant === 'album'
				? props.durationMs
				: undefined;
		return ms && ms > 0 ? formatDuration(ms) : '';
	});

	// Плитка без файла должна говорить, что происходит: на медленной связи
	// полосатая заглушка выглядела как ошибка. У ролика без кадра грузить
	// нечего — он молчит.
	const loadLabel = $derived.by(() => {
		if (props.variant !== 'feed' || props.src) return '';
		const l = props.loading;
		if (isVideo && !l) return '';
		if (props.failed) return 'не загрузилось';
		if (l?.total) return `загрузка · ${formatBytes(l.received)} из ${formatBytes(l.total)}`;
		return 'загрузка…';
	});
	const loadPct = $derived.by(() => {
		if (props.variant !== 'feed' || props.src || !props.loading?.total) return 0;
		return Math.min(100, (props.loading.received / props.loading.total) * 100);
	});

	const cropStyle = $derived.by(() => {
		const crop = props.variant === 'feed' || props.variant === 'compose' ? props.crop : undefined;
		return isCoverRect(crop) ? coverRectStyle(crop) : undefined;
	});

	function onFeedClick(e: MouseEvent) {
		if (props.variant !== 'feed' || !props.onclick) return;
		e.stopPropagation();
		props.onclick();
	}

	// Ролик без кадра на паузе показывает первый кадр: браузер рисует его, как
	// только известно начало файла. Ноль — чёрный кадр у многих записей.
	function firstFrame(video: HTMLVideoElement) {
		const seek = () => {
			if (video.readyState < 1) return;
			video.currentTime = 0.1;
		};
		if (video.readyState >= 1) seek();
		else video.addEventListener('loadedmetadata', seek, { once: true });
		return {
			destroy() {
				video.removeEventListener('loadedmetadata', seek);
			}
		};
	}
</script>

<!-- Правый нижний угол: длительность ролика и число снимков записи — рядом,
     одной строкой, а не друг на друге. -->
{#snippet corner(count: number | undefined)}
	{#if duration}
		<span class="tile-br">
			<span class="cnt">{duration}</span>
			{#if count != null}
				<span class="cnt">{count}</span>
			{/if}
		</span>
	{:else if count != null}
		<span class="cnt">{count}</span>
	{/if}
{/snippet}

{#if props.variant === 'feed'}
	<div
		class="pic sq"
		role="presentation"
		style={!props.src ? 'background:var(--tint)' : undefined}
		onclick={onFeedClick}
	>
		{#if props.src}
			{#if cropStyle}
				<img
					loading="lazy"
					decoding="async"
					draggable="false"
					class="cropped"
					src={props.src}
					alt=""
					style:width={cropStyle.width}
					style:height={cropStyle.height}
					style:left={cropStyle.left}
					style:top={cropStyle.top}
				/>
			{:else}
				<img draggable="false" loading="lazy" decoding="async" src={props.src} alt="" />
			{/if}
		{:else if props.videoSrc && isVideo}
			<!-- Кадр файла в canvas на Firefox Android пуст; сам ролик браузер
			     рисует — плитка показывает его первый кадр (C107). -->
			<video
				class="tile-video"
				src={props.videoSrc}
				muted
				playsinline
				preload="metadata"
				use:firstFrame
			></video>
		{/if}
		{#if loadLabel}
			<span class="tile-load">{loadLabel}</span>
			{#if loadPct > 0}
				<span class="tile-load-bar"><i style:width="{loadPct}%"></i></span>
			{/if}
		{:else if props.locationLabel}
			<span class="tagr"><Icon name="loc" size="xs" />{props.locationLabel}</span>
		{/if}
		{#if isVideo}
			<Icon name="play" class="vid-mark" />
		{/if}
		{@render corner(
			props.count != null && (props.src || isVideo ? props.count > 1 : true)
				? props.count
				: undefined
		)}
	</div>
{:else if props.variant === 'grid'}
	<button type="button" class="pic" onclick={() => props.onclick()}>
		{#if props.src}
			<img draggable="false" loading="lazy" decoding="async" src={props.src} alt="" />
		{/if}
		{#if isVideo}
			<Icon name="play" class="vid-mark" />
		{/if}
		{@render corner(props.count != null && props.count > 1 ? props.count : undefined)}
	</button>
{:else if props.variant === 'album'}
	<button type="button" class="cell" class:on={props.selected} onclick={() => props.onclick()}>
		{#if props.src}
			<img draggable="false" src={props.src} alt="" />
		{/if}
		{#if isVideo}
			<Icon name="play" class="vid-mark" />
		{/if}
		{@render corner(undefined)}
		{#if props.coverLabel}
			<span class="cov">{props.coverLabel}</span>
		{/if}
		{#if props.selected}
			<span class="mark">✓</span>
		{/if}
	</button>
{:else if props.variant === 'headerMini'}
	<button
		type="button"
		class="pic sq mini"
		aria-label={props['aria-label']}
		onclick={() => props.onclick()}
	>
		{#if props.src}
			<img draggable="false" src={props.src} alt="" />
		{/if}
		{#if isVideo}
			<Icon name="play" class="vid-mark" />
		{/if}
	</button>
{:else}
	{@const busy = props.variant === 'compose' && props.progress !== undefined}
	<div class="thumb" class:cover={props.isCover} class:busy>
		<button type="button" class="thumb-body" onclick={() => props.onclick()}>
			{#if props.src}
				{#if cropStyle}
					<img
						draggable="false"
						class="cropped"
						src={props.src}
						alt=""
						style:width={cropStyle.width}
						style:height={cropStyle.height}
						style:left={cropStyle.left}
						style:top={cropStyle.top}
					/>
				{:else}
					<img draggable="false" src={props.src} alt="" />
				{/if}
			{:else if props.videoSrc && isVideo}
				<!-- Кадра файла в canvas на Firefox Android нет — плитка рисует
				     сам ролик на паузе (C107). -->
				<video
					class="tile-video"
					src={props.videoSrc}
					muted
					playsinline
					preload="metadata"
					use:firstFrame
				></video>
			{:else if props.fileName && !isVideo}
				<span class="file">{props.fileName}</span>
			{/if}
			{#if isVideo}
				<Icon name="play" class="vid-mark" />
			{/if}
			{#if props.variant === 'compose' && props.coverMark}
				<span class="cnt thumb-mark">{props.coverMark}</span>
			{/if}
			{#if props.variant === 'compose' && props.progress !== undefined}
				<span class="thumb-busy"
					>{props.progress === null ? '' : `${Math.round(props.progress * 100)} %`}</span
				>
			{/if}
		</button>
		{#if props.onremove}
			<IconButton
				name="x"
				size="sm"
				label="Убрать"
				class="thumb-rm"
				onclick={() => props.onremove!()}
			/>
		{/if}
	</div>
{/if}
