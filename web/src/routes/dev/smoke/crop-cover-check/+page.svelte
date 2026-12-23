<!-- Smoke-превью клампа окна кадрирования обложки (репродукция дефекта
     «Кадрирование работает неправильно», 23.12): настоящий AvatarCrop обложки
     3:2 на горизонтальном снимке 1600×900. При дефекте после панорамы вверх
     картинка не покрывает окно — сверху видна полоса подложки. -->
<script lang="ts">
	import AvatarCrop from '$ui/overlays/AvatarCrop.svelte';
	import { COVER_ASPECT, COVER_OUTPUT_HEIGHT, COVER_OUTPUT_WIDTH } from '$lib/media/crop';

	// Горизонтальный «пейзаж»: небо и земля с подписями ВЕРХ/НИЗ, чтобы
	// смещение кадра было видно без привязки к реальной фотографии.
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900">
<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="#BBD5E8"/><stop offset="1" stop-color="#EFE3C8"/></linearGradient></defs>
<rect width="1600" height="900" fill="url(#sky)"/>
<rect y="620" width="1600" height="280" fill="#7C8B5B"/>
<circle cx="1180" cy="250" r="90" fill="#F2C879"/>
<rect x="180" y="470" width="220" height="150" fill="#8A6A48"/>
<polygon points="180,470 290,380 400,470" fill="#6E5136"/>
<text x="800" y="70" font-family="sans-serif" font-size="54" text-anchor="middle" fill="#2B2724">ВЕРХ</text>
<text x="800" y="870" font-family="sans-serif" font-size="54" text-anchor="middle" fill="#F4F0E9">НИЗ</text>
</svg>`;
	const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
</script>

<AvatarCrop
	{src}
	color="terracotta"
	shape="square"
	aspect={COVER_ASPECT}
	outWidth={COVER_OUTPUT_WIDTH}
	outHeight={COVER_OUTPUT_HEIGHT}
	hint="Обложка карточки: 3:2"
	onrect={() => {}}
	oncancel={() => {}}
/>
