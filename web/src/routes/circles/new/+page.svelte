<script lang="ts">
	import { navigateBack } from '$lib/navigation/up';
	import EditWindowPicker from '$ui/forms/EditWindowPicker.svelte';
	import { goto } from '$app/navigation';
	import { getContext } from 'svelte';
	import Button from '$ui/forms/Button.svelte';
	import ColorSwatches from '$ui/forms/ColorSwatches.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import Input from '$ui/forms/Input.svelte';
	import Label from '$ui/forms/Label.svelte';
	import TextButton from '$ui/forms/TextButton.svelte';
	import ServerRow from '$ui/data/ServerRow.svelte';
	import FormLayout from '$lib/layouts/FormLayout.svelte';
	import { loadSourceUrl, sourceUrl } from '$lib/instance/source.svelte';
	import {
		NEW_CIRCLE_CTX,
		type NewCircleContext,
		type NewCircleEditWindow
	} from '$lib/circles/new-circle';

	const form = getContext<NewCircleContext>(NEW_CIRCLE_CTX);

	const selectedSession = $derived(form.sessions.find((s) => s.origin === form.selectedOrigin));

	// Ссылка «запустите свой» ведёт на исходники выбранного сервера (LIC-2).
	$effect(() => {
		loadSourceUrl(form.selectedOrigin);
	});

	let windowBeforeDiary: NewCircleEditWindow = '1h';

	function toggleDiaryMode() {
		if (!form.diaryMode) {
			windowBeforeDiary = form.editWindow;
			form.diaryMode = true;
			form.editWindow = 'chronicle';
		} else {
			form.diaryMode = false;
			form.editWindow = windowBeforeDiary;
		}
	}

	function openServerPick() {
		goto('/circles/new/server', { replaceState: true });
	}

	// Круг заводится на следующем шаге, когда известно имя создателя: так в
	// журнале нового круга нет строки «почта теперь Имя» (1.4 для создателя).
	function onSubmit() {
		form.error = '';
		if (!form.name.trim() || !selectedSession) {
			form.error = 'Введите название круга';
			return;
		}
		// All creation steps share one history entry. Completion replaces it
		// with the circle; Back must not reopen an already completed form.
		goto('/circles/new/you', { replaceState: true });
	}
</script>

<FormLayout color={form.color} app title="Новый круг" onback={navigateBack}>
	<Label>Сервер</Label>
	{#if selectedSession}
		<ServerRow
			card
			top={4}
			name={form.serverCards[selectedSession.origin]?.info?.name ||
				selectedSession.name ||
				form.serverSubtitle(selectedSession)}
			subtitle={form.serverSubtitle(selectedSession)}
			detail={form.serverDetail(selectedSession) ?? (!form.ready ? 'Загружаем круги…' : undefined)}
			gdpr={form.serverCards[selectedSession.origin]?.info?.allow_name_erasure}
			connection={form.serverCards[selectedSession.origin]?.connection}
			reserveCaption
			variant="select"
			onclick={openServerPick}
		/>
	{/if}
	<Hint class="mt-0">
		Сервер хранит данные незашифрованными. Выбирайте сервер, которому доверяете, или
		<a class="under" href={sourceUrl(form.selectedOrigin)}>запустите свой</a>.
	</Hint>
	<Label>Название</Label>
	<Input active type="text" bind:value={form.name} />
	<Label>Цвет</Label>
	<ColorSwatches bind:value={form.color} />
	<Label>Окно правок</Label>
	<EditWindowPicker
		value={form.editWindow}
		bind:customHours={form.customHours}
		onpick={(key) => (form.editWindow = key)}
	/>
	<Hint>
		{#if form.diaryMode}
			Дневник, который нельзя переписать задним числом, — сильная штука. Поэтому здесь предложена
			«Летопись», но она не обязательна.
		{:else}
			«Летопись» — набело и навсегда. Правило можно поменять потом, но подействует только на новые
			записи.
		{/if}
	</Hint>
	<Button variant="colored" onclick={onSubmit}>
		{form.diaryMode ? 'Завести дневник' : 'Создать и позвать'}
	</Button>
	{#if !form.diaryMode}
		<Hint class="mt-16" centered>
			<TextButton onclick={toggleDiaryMode}>Или круг только для себя, как дневник</TextButton>
		</Hint>
	{:else}
		<Hint class="mt-16" centered>
			<TextButton onclick={toggleDiaryMode}>Или круг, куда можно позвать</TextButton>
		</Hint>
	{/if}
	{#if form.error}
		<Hint class="mt-8">{form.error}</Hint>
	{/if}
</FormLayout>
