<script lang="ts">
	import ComposeHeader from '$ui/chrome/ComposeHeader.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import { modal } from '$lib/a11y/modal';
	import {
		AVATAR_OUTPUT_PX,
		clampCropScale,
		clampCropTransform,
		coverRectFromTransform,
		cropAvatarBitmap,
		cropSize,
		cropWindow,
		decodeAvatarBitmap,
		initialCropTransform,
		pinchCropTransform,
		transformFromCoverRect,
		zoomCropAroundPoint,
		type CoverRect,
		type CropTransform,
		type CropViewport,
		type CroppedImage
	} from '$lib/media/crop';
	import type { CircleColor } from '$lib/theme/colors';

	// Два кадра одним экраном (6.13, 4.3). Аватар — круг, на диск квадратный
	// JPEG (ondone). Обложка записи — квадрат, новый файл не пишется: наружу
	// уходит кадр в долях снимка (onrect), снимок может прийти и по ссылке.
	let {
		file,
		src,
		color,
		shape = 'circle',
		rect,
		hint = 'Так вас увидят в круге. Сдвиньте снимок или разведите пальцы.',
		/** Пропорция окна: 1 — квадрат/круг (аватар), 1.5 — обложка профиля 3:2. */
		aspect = 1,
		/** Размер сохранённого JPEG. */
		outWidth = AVATAR_OUTPUT_PX,
		outHeight = AVATAR_OUTPUT_PX,
		ondone,
		onrect,
		oncancel
	}: {
		file?: File;
		src?: string;
		color: CircleColor;
		shape?: 'circle' | 'square';
		/** Начальный кадр обложки — каким его выбрали в прошлый раз. */
		rect?: CoverRect;
		hint?: string;
		aspect?: number;
		outWidth?: number;
		outHeight?: number;
		ondone?: (crop: CroppedImage) => void | Promise<void>;
		onrect?: (rect: CoverRect) => void | Promise<void>;
		oncancel: () => void;
	} = $props();

	let cropEl: HTMLDivElement | undefined = $state();
	let viewportEl: HTMLDivElement | undefined = $state();
	let previewEl: HTMLImageElement | undefined = $state();
	let viewportW = $state(0);
	let viewportH = $state(0);
	let imageW = $state(0);
	let imageH = $state(0);
	let transform = $state<CropTransform>({ scale: 1, centerX: 0, centerY: 0 });
	let objectUrl = $state('');
	let saving = $state(false);
	let ready = $state(false);
	let error = $state('');
	let seededFor = $state('');
	let viewportKey = $state('');

	let dragStart: { x: number; y: number; centerX: number; centerY: number } | undefined;
	let pinchStart:
		| {
				distance: number;
				scale: number;
				centerX: number;
				centerY: number;
				anchorX: number;
				anchorY: number;
		  }
		| undefined;

	const colorClass = $derived(color !== 'terracotta' ? color : undefined);
	const seedKey = $derived(file ? `${file.name}:${file.size}:${file.lastModified}` : (src ?? ''));

	const cropViewport = $derived.by((): CropViewport | undefined => {
		if (!viewportW || !viewportH) return undefined;
		if (aspect === 1) {
			const cropDiameter = Math.min(viewportW - 32, viewportH - 32, 300);
			return { width: viewportW, height: viewportH, cropDiameter };
		}
		// Широкое окно (обложка): вписываем в видимую часть, сохраняя пропорцию.
		let w = Math.min(viewportW - 32, 300 * aspect);
		let h = w / aspect;
		if (h > viewportH - 32) {
			h = viewportH - 32;
			w = h * aspect;
		}
		return { width: viewportW, height: viewportH, cropDiameter: h, cropWidth: w, cropHeight: h };
	});

	const cropRing = $derived.by(() => {
		if (!cropViewport) return undefined;
		return cropWindow(cropViewport);
	});

	const display = $derived.by(() => {
		if (!imageW || !imageH) return undefined;
		return {
			width: imageW * transform.scale,
			height: imageH * transform.scale,
			left: transform.centerX - (imageW * transform.scale) / 2,
			top: transform.centerY - (imageH * transform.scale) / 2
		};
	});

	$effect(() => {
		const own = file ? URL.createObjectURL(file) : '';
		const url = own || src || '';
		if (!url) return;
		objectUrl = url;
		ready = false;
		seededFor = '';
		error = '';
		let cancelled = false;
		const img = new Image();
		img.onload = () => {
			if (cancelled) return;
			imageW = img.naturalWidth;
			imageH = img.naturalHeight;
			ready = true;
		};
		img.onerror = () => {
			if (cancelled) return;
			error = 'Не удалось открыть фото';
			ready = false;
		};
		img.src = url;
		return () => {
			cancelled = true;
			if (own) URL.revokeObjectURL(own);
		};
	});

	$effect(() => {
		if (!ready || !cropViewport || !imageW || !imageH) return;
		if (seededFor === seedKey) return;
		transform = rect
			? transformFromCoverRect(imageW, imageH, cropViewport, rect)
			: initialCropTransform(imageW, imageH, cropViewport);
		seededFor = seedKey;
		viewportKey = `${viewportW}x${viewportH}`;
	});

	$effect(() => {
		if (!ready || !cropViewport || !imageW || !imageH || seededFor !== seedKey) return;
		const key = `${viewportW}x${viewportH}`;
		if (!viewportKey || key === viewportKey) return;
		viewportKey = key;
		transform = clampCropTransform(imageW, imageH, cropViewport, transform);
	});

	$effect(() => {
		if (!ready || saving) return;
		barButtons().at(-1)?.focus();
	});

	function applyTransform(next: CropTransform) {
		if (!cropViewport || !imageW || !imageH) return;
		const scale = clampCropScale(imageW, imageH, cropViewport, next.scale);
		transform = clampCropTransform(imageW, imageH, cropViewport, { ...next, scale });
	}

	function zoomAroundPoint(
		anchorX: number,
		anchorY: number,
		nextScale: number,
		base: CropTransform
	) {
		applyTransform(zoomCropAroundPoint(base, anchorX, anchorY, nextScale));
	}

	function touchMidpoint(touches: TouchList, rect: DOMRect) {
		return {
			x: (touches[0].clientX + touches[1].clientX) / 2 - rect.left,
			y: (touches[0].clientY + touches[1].clientY) / 2 - rect.top
		};
	}

	function onPointerDown(e: PointerEvent) {
		if (!viewportEl || e.button !== 0) return;
		viewportEl.setPointerCapture(e.pointerId);
		dragStart = {
			x: e.clientX,
			y: e.clientY,
			centerX: transform.centerX,
			centerY: transform.centerY
		};
	}

	function onPointerMove(e: PointerEvent) {
		if (!dragStart) return;
		applyTransform({
			...transform,
			centerX: dragStart.centerX + (e.clientX - dragStart.x),
			centerY: dragStart.centerY + (e.clientY - dragStart.y)
		});
	}

	function onPointerUp(e: PointerEvent) {
		if (dragStart) {
			viewportEl?.releasePointerCapture(e.pointerId);
			dragStart = undefined;
		}
	}

	function touchDistance(touches: TouchList): number {
		const dx = touches[0].clientX - touches[1].clientX;
		const dy = touches[0].clientY - touches[1].clientY;
		return Math.hypot(dx, dy);
	}

	function onTouchStart(e: TouchEvent) {
		if (e.touches.length === 2 && viewportEl) {
			const rect = viewportEl.getBoundingClientRect();
			const mid = touchMidpoint(e.touches, rect);
			pinchStart = {
				distance: touchDistance(e.touches),
				scale: transform.scale,
				centerX: transform.centerX,
				centerY: transform.centerY,
				anchorX: mid.x,
				anchorY: mid.y
			};
			dragStart = undefined;
		}
	}

	function onTouchMove(e: TouchEvent) {
		if (e.touches.length !== 2 || !pinchStart || !cropViewport || !viewportEl) return;
		if (pinchStart.distance === 0) return;
		e.preventDefault();
		const rect = viewportEl.getBoundingClientRect();
		const mid = touchMidpoint(e.touches, rect);
		const nextScale = clampCropScale(
			imageW,
			imageH,
			cropViewport,
			pinchStart.scale * (touchDistance(e.touches) / pinchStart.distance)
		);
		const distance =
			pinchStart.scale === 0
				? pinchStart.distance
				: pinchStart.distance * (nextScale / pinchStart.scale);
		applyTransform(
			pinchCropTransform(
				pinchStart,
				pinchStart.anchorX,
				pinchStart.anchorY,
				pinchStart.distance,
				mid.x,
				mid.y,
				distance
			)
		);
	}

	function onTouchEnd() {
		pinchStart = undefined;
	}

	function onWheel(e: WheelEvent) {
		if (!cropViewport || !viewportEl) return;
		e.preventDefault();
		const rect = viewportEl.getBoundingClientRect();
		const factor = e.deltaY < 0 ? 1.08 : 1 / 1.08;
		const nextScale = clampCropScale(imageW, imageH, cropViewport, transform.scale * factor);
		zoomAroundPoint(e.clientX - rect.left, e.clientY - rect.top, nextScale, transform);
	}

	function requestCancel() {
		if (saving) return;
		oncancel();
	}

	function barButtons(): HTMLButtonElement[] {
		return [...(cropEl?.querySelectorAll('.cbar button') ?? [])] as HTMLButtonElement[];
	}

	async function finish() {
		if (!cropViewport || saving || !ready) return;
		saving = true;
		error = '';
		if (onrect) {
			try {
				await onrect(coverRectFromTransform(imageW, imageH, cropViewport, transform));
			} finally {
				saving = false;
			}
			return;
		}
		try {
			const source = previewEl ?? file;
			if (!source || !ondone) return;
			const bitmap = await decodeAvatarBitmap(source);
			try {
					const crop = await cropAvatarBitmap(
						bitmap,
						cropViewport,
						transform,
						file?.name ?? 'avatar.jpg',
						outWidth,
						outHeight
					);
				await ondone(crop);
			} finally {
				bitmap.close();
			}
		} catch (err) {
			error = err instanceof Error && err.message ? err.message : 'Не удалось кадрировать фото';
		} finally {
			saving = false;
		}
	}
</script>

<div
	class="crop ph app {colorClass}"
	bind:this={cropEl}
	role="dialog"
	aria-modal="true"
	aria-label="Кадр"
	aria-busy={saving}
	use:modal={{ ondismiss: requestCancel, initialFocus: 'last' }}
>
	<ComposeHeader
		title="Кадр"
		publishLabel="Готово"
		canPublish={ready}
		publishing={saving}
		oncancel={requestCancel}
		onpublish={() => void finish()}
	/>

	<div
		class="viewport"
		role="img"
		aria-label="Кадрирование фото"
		bind:this={viewportEl}
		bind:clientWidth={viewportW}
		bind:clientHeight={viewportH}
		onpointerdown={onPointerDown}
		onpointermove={onPointerMove}
		onpointerup={onPointerUp}
		onpointercancel={onPointerUp}
		ontouchstart={onTouchStart}
		ontouchmove={onTouchMove}
		ontouchend={onTouchEnd}
		onwheel={onWheel}
	>
		{#if objectUrl && display}
			<img
				bind:this={previewEl}
				class="photo"
				src={objectUrl}
				alt=""
				draggable="false"
				style:left="{display.left}px"
				style:top="{display.top}px"
				style:width="{display.width}px"
				style:height="{display.height}px"
			/>
		{/if}
		{#if cropRing}
			<div
				class="ring"
				class:square={shape === 'square'}
				style:left="{cropRing.left}px"
				style:top="{cropRing.top}px"
				style:width="{cropRing.width}px"
				style:height="{cropRing.height}px"
			></div>
		{/if}
	</div>

	<Hint centered style="margin:14px 16px 22px">
		{#if error}
			{error}
		{:else}
			{hint}
		{/if}
	</Hint>
</div>

<style>
	/* Светлые токены задаёт сам: иначе оверлей наследует .ph.dark от PhoneFrame
	   (client-reference, «Кадр аватара (6.13)»). */
	.crop {
		--paper: #f4f0e9;
		--card: #fcfaf6;
		--ink: #2b2724;
		--muted: #7a7269;
		--faint: #a8a096;
		--line: #dfd8cd;
		position: fixed;
		inset: 0;
		z-index: 50;
		display: flex;
		flex-direction: column;
		width: auto;
		height: auto;
		min-height: 0;
		overflow: hidden;
		background: var(--paper);
		color: var(--ink);
		border: none;
		border-radius: 0;
	}

	.viewport {
		position: relative;
		flex: 1;
		overflow: hidden;
		touch-action: none;
		cursor: grab;
	}

	.viewport:active {
		cursor: grabbing;
	}

	.photo {
		position: absolute;
		user-select: none;
		pointer-events: none;
	}

	.ring {
		position: absolute;
		border-radius: 50%;
		border: 1px solid var(--ink);
		box-shadow: 0 0 0 9999px color-mix(in srgb, var(--paper) 88%, transparent);
		pointer-events: none;
	}

	/* Аватар в форме скруглённого квадрата (A16): рамка — как его покажут. */
	:global(body[data-avatars='square']) .ring:not(.square) {
		border-radius: 28%;
	}

	/* Обложка в ленте — квадрат со скруглением плитки, не круг (4.3). */
	.ring.square {
		border-radius: 12px;
	}
</style>
