<script lang="ts">
	import PhoneFrame from '$ui/chrome/PhoneFrame.svelte';
	import ContextMenu from '$ui/overlays/ContextMenu.svelte';
	import PostCard from '$ui/data/PostCard.svelte';

	// Smoke-страница контекстного меню (план 80, шаг 1): меню живёт поверх
	// настоящего экрана, а не на пустом фоне. Обе темы рядом — кадры для
	// утверждения вёрстки.
	//
	// Меню рендерится ВНУТРИ .ph: токены темы (--card, --ink, --line) —
	// CSS-переменные и наследуются по DOM, а не по позиционированию, поэтому
	// `position: fixed` меню не мешает взять тёмные значения из .ph.dark.

	const items = [
		{ id: 'copy-text', label: 'Копировать текст' },
		{ id: 'copy-link', label: 'Копировать ссылку' }
	];

	const posts = [
		{
			who: 'Аня',
			what: 'Сегодня гуляли по набережной, потом зашли в кофейню на углу. Вечером обещали дождь.'
		},
		{ who: 'Слава', what: 'Взял билеты на субботу. Кто с нами?' }
	];

	// По экземпляру меню на тему: у каждого своё состояние.
	let lightOpen = $state(false);
	let lightX = $state(0);
	let lightY = $state(0);
	let darkOpen = $state(false);
	let darkX = $state(0);
	let darkY = $state(0);
	let lastPicked = $state('');

	function opener(
		open: (v: boolean) => void,
		setX: (v: number) => void,
		setY: (v: number) => void
	) {
		return (e: MouseEvent) => {
			e.preventDefault();
			setX(e.clientX);
			setY(e.clientY);
			open(true);
		};
	}
</script>

<div class="smoke-wrap">
	<h3>Контекстное меню — smoke</h3>
	<p class="mt-8">Правый щелчок по записи открывает меню. Выбрано: {lastPicked || '—'}</p>

	<div class="frames">
		{#each [{ dark: false, name: 'светлая' }, { dark: true, name: 'тёмная' }] as theme (theme.name)}
			<div class="frame-col">
				<div class="frame-label">{theme.name}</div>
				<!-- PhoneFrame с app красит тему по настройке приложения, а не
				     по пропу dark; для кадра тему ставим классом на сам .ph. -->
				<PhoneFrame shell app class={theme.dark ? 'dark' : ''} height="560px">
					<div class="frame-body">
						{#each posts as post (post.who)}
							<PostCard
								oncontextmenu={theme.dark
									? opener(
											(v) => (darkOpen = v),
											(v) => (darkX = v),
											(v) => (darkY = v)
										)
									: opener(
											(v) => (lightOpen = v),
											(v) => (lightX = v),
											(v) => (lightY = v)
										)}
							>
								{#snippet author()}
									<span class="who">{post.who}</span>
								{/snippet}
								{#snippet text()}
									<span>{post.what}</span>
								{/snippet}
							</PostCard>
						{/each}
					</div>
					{#if theme.dark}
						<ContextMenu
							{items}
							bind:open={darkOpen}
							x={darkX}
							y={darkY}
							onselect={(id) => (lastPicked = id)}
							ondismiss={() => (lastPicked = '')}
						/>
					{:else}
						<ContextMenu
							{items}
							bind:open={lightOpen}
							x={lightX}
							y={lightY}
							onselect={(id) => (lastPicked = id)}
							ondismiss={() => (lastPicked = '')}
						/>
					{/if}
				</PhoneFrame>
			</div>
		{/each}
	</div>
</div>

<style>
	.smoke-wrap {
		padding: 24px;
	}
	.frames {
		display: flex;
		gap: 24px;
		margin-top: 16px;
	}
	.frame-col {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.frame-label {
		font-size: 12px;
		opacity: 0.6;
	}
	.frame-body {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 16px;
	}
	.who {
		font-weight: 600;
	}
</style>
