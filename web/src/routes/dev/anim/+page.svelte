<script lang="ts">
	import PhoneFrame from '$ui/chrome/PhoneFrame.svelte';
	import Sheet from '$ui/overlays/Sheet.svelte';
	import Dialog from '$ui/overlays/Dialog.svelte';
	import Scrim from '$ui/overlays/Scrim.svelte';
	import CollapsibleRows from '$ui/data/CollapsibleRows.svelte';
	import SectionLabel from '$ui/data/SectionLabel.svelte';
	import SettingsRow from '$ui/data/SettingsRow.svelte';
	import ServerRow from '$ui/data/ServerRow.svelte';
	import Button from '$ui/forms/Button.svelte';

	// Smoke-страница внутриэкранных анимаций (план 82, шаг 2): лист и диалог
	// поверх затемнения, сворачивание строк под карточкой сервера. Обе темы
	// рядом — кадры для утверждения вёрстки. Тема ставится классом на .ph:
	// токены (--card, --ink, --line) наследуются в оверлеи по DOM.
	let sheetOpen = $state(false);
	let dialogOpen = $state(false);
	let rowsOpen = $state(false);
</script>

<div class="smoke-wrap">
	<h3>Внутриэкранные анимации — smoke</h3>
	<p class="mt-8">
		Лист, диалог и строки под карточкой сервера появляются за --anim-dur (160 мс); reduce-motion
		гасит. Нажмите кнопку, чтобы повторить.
	</p>

	<div class="frames">
		{#each [{ dark: false, name: 'светлая' }, { dark: true, name: 'тёмная' }] as theme (theme.name)}
			<div class="frame-col">
				<div class="frame-label">{theme.name}</div>
				<PhoneFrame shell app class={theme.dark ? 'dark' : ''} height="620px">
					<div class="frame-body">
						<ServerRow
							name="Дом Ани"
							subtitle="wynd.example.org"
							card
							top={10}
							expanded={rowsOpen}
							onclick={() => (rowsOpen = !rowsOpen)}
						/>
						<CollapsibleRows open={rowsOpen}>
							<SettingsRow
								icon="mail"
								title="anya@example.org"
								subtitle="3 круга"
								chevron={false}
							/>
							<SettingsRow icon="edit" title="Сменить почту" />
							<SettingsRow icon="key" title="Активные сессии" />
						</CollapsibleRows>

						<div class="btns">
							<Button onclick={() => (sheetOpen = !sheetOpen)}>Лист</Button>
							<Button onclick={() => (dialogOpen = !dialogOpen)}>Диалог</Button>
						</div>

						{#if sheetOpen}
							<Scrim onclick={() => (sheetOpen = false)} />
							<Sheet label="Реакции" ondismiss={() => (sheetOpen = false)}>
								<SectionLabel style="margin-top:2px">Реакция · 3</SectionLabel>
								<SettingsRow icon="mail" title="Аня" chevron={false} />
								<SettingsRow icon="mail" title="Миша" chevron={false} />
							</Sheet>
						{/if}
						{#if dialogOpen}
							<Scrim onclick={() => (dialogOpen = false)} />
							<Dialog label="Удалить запись?" ondismiss={() => (dialogOpen = false)}>
								<div class="dlgq">Удалить запись?</div>
								<p class="sub mt-8">Запись исчезнет у всех в круге.</p>
							</Dialog>
						{/if}
					</div>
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
		font-size: 12.5px;
		color: var(--muted);
	}
	.frame-body {
		position: relative;
		height: 100%;
		padding-bottom: 80px;
	}
	.btns {
		display: flex;
		gap: 8px;
		margin: 16px;
	}
</style>
