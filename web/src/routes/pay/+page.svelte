<script lang="ts">
	import { navigateBack } from '$lib/navigation/up';
	import FilePicker from '$ui/forms/FilePicker.svelte';
	import AttachmentRow from '$ui/data/AttachmentRow.svelte';
	import { goto } from '$app/navigation';
	import { goToLogin } from '$lib/navigation/afterLogin';
	import { onMount } from 'svelte';
	import AddPhotoButton from '$ui/forms/AddPhotoButton.svelte';
	import Button from '$ui/forms/Button.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import Loading from '$ui/Loading.svelte';
	import Label from '$ui/forms/Label.svelte';
	import TextArea from '$ui/forms/TextArea.svelte';
	import FormLayout from '$lib/layouts/FormLayout.svelte';
	import { authErrorHint } from '$lib/auth/auth';
	import { fetchCompression, uploadBlob } from '$lib/journal/posts';
	import { compressImage, fileToQueueBuffer, isImageFile } from '$lib/media/compress';
	import { fetchPayStatus, submitPayRequest } from '$lib/pay/pay';
	import { initSession, loadSessions } from '$lib/session/session.svelte';
	import { sessionForParam } from '$lib/pay/closed.svelte';
	import { page } from '$app/state';
	import type { QueueFile } from '$lib/idb/db';

	// undefined — сессия ещё не загружена. Свой сервер — '' (не «нет адреса»).
	let origin = $state<string | undefined>();
	let comment = $state('');
	let file = $state<QueueFile | undefined>();
	let fileLabel = $state('');
	let loading = $state(false);
	let pageLoading = $state(true);
	let redirecting = $state(false);
	let error = $state('');
	let maxBytes = $state(0);
	let photoPicker: FilePicker | undefined = $state();

	const canSubmit = $derived(Boolean(file));

	async function onFilesSelected(picked: File) {
		if (origin === undefined) return;
		if (!isImageFile(picked)) {
			error = 'Нужно изображение';
			return;
		}
		const compression = await fetchCompression(origin);
		let data: QueueFile = isImageFile(picked)
			? await compressImage(picked, compression)
			: await fileToQueueBuffer(picked);
		if (data.size > maxBytes) {
			error = 'Файл слишком большой';
			return;
		}
		file = data;
		fileLabel = `${picked.name} · ${Math.round(data.size / 1024)} КБ`;
		error = '';
	}

	async function submit() {
		if (!file || origin === undefined) return;
		loading = true;
		error = '';
		try {
			const blobId = await uploadBlob(origin, file);
			await submitPayRequest(origin, { blob_id: blobId, comment: comment.trim() });
			// Шлюзу нужен уже новый статус: после возврата сразу «Ждём ответа»,
			// а не прошлая заявка. Заодно он ложится в кеш статусов.
			await fetchPayStatus(origin).catch(() => undefined);
			// Запись /pay заменяется, а не остаётся под «Ждём ответа» (C166):
			// иначе «Назад» шагает на /pay, тот видит pending и снова уводит
			// на улицу — вспышка экрана оплаты и растущая история, а к экранам
			// позади неё не вернуться.
			void goto('/circles', { replaceState: true });
		} catch (err) {
			error = authErrorHint(err);
			loading = false;
		}
	}

	onMount(async () => {
		try {
			await initSession();
			const sessions = await loadSessions();
			if (!sessions.length) {
				goToLogin();
				return;
			}
			// Заявка — серверу из адреса (`?server=`, 10.17), без него — первому.
			const session = sessionForParam(sessions, page.url.searchParams.get('server'));
			if (!session) {
				redirecting = true;
				goto('/circles');
				return;
			}
			origin = session.origin;
			const status = await fetchPayStatus(origin);
			if (!status.has_requisites || status.pending) {
				redirecting = true;
				// Заявка уже отправлена или платить некуда: /pay в истории не
				// держим по той же причине, что и после отправки (C166).
				void goto('/circles', { replaceState: true });
				return;
			}
			const compression = await fetchCompression(origin);
			maxBytes = compression?.attachment_max_bytes ?? 104_857_600;
		} catch (err) {
			error = authErrorHint(err);
		} finally {
			if (!redirecting) pageLoading = false;
		}
	});
</script>

<FormLayout app title="Я оплатил" onback={navigateBack}>
	{#if pageLoading}
		<Loading />
	{:else}
		<Hint>
			Администратор увидит снимок экрана и решит, на сколько продлить доступ. Комментарий не
			обязателен.
		</Hint>
		<Label>Снимок экрана</Label>
		{#if file}
			<AttachmentRow
				icon="photo"
				strong
				class="mx-16"
				filename={fileLabel.split(' · ')[0]}
				size="{fileLabel.split(' · ')[1] || ''} · как вложение записи"
			/>
		{/if}
		<AddPhotoButton onclick={() => photoPicker?.open()} />
		<FilePicker
			bind:this={photoPicker}
			accept="image/*"
			capture="environment"
			onfiles={([picked]) => void onFilesSelected(picked)}
		/>
		<Hint>Фото из галереи или с камеры.</Hint>
		<Label>Комментарий</Label>
		<TextArea variant="field" active bind:value={comment} />
		<Button disabled={!canSubmit || loading} onclick={() => void submit()}>Отправить заявку</Button>
		{#if error}
			<Hint class="mt-8">{error}</Hint>
		{/if}
	{/if}
</FormLayout>
