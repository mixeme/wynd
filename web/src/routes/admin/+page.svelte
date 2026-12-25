<script lang="ts">
	import AboutFooter from '$ui/data/AboutFooter.svelte';
	import Meter from '$ui/forms/Meter.svelte';
	import Panel from '$ui/admin/Panel.svelte';
	import { onMount, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import AdminSection from '$ui/admin/AdminSection.svelte';
	import Chip from '$ui/forms/Chip.svelte';
	import ChipGroup from '$ui/forms/ChipGroup.svelte';
	import Hint from '$ui/forms/Hint.svelte';
	import Loading from '$ui/Loading.svelte';
	import Icon from '$ui/Icon.svelte';
	import Input from '$ui/forms/Input.svelte';
	import SizeField from '$ui/forms/SizeField.svelte';
	import QuotaRequestRow from '$ui/admin/QuotaRequestRow.svelte';
	import SectionLabel from '$ui/data/SectionLabel.svelte';
	import DataTable from '$ui/admin/DataTable.svelte';
	import StackBar from '$ui/admin/StackBar.svelte';
	import StackLegend from '$ui/admin/StackLegend.svelte';
	import CheckRow from '$ui/admin/CheckRow.svelte';
	import Button from '$ui/forms/Button.svelte';
	import AdminWideLayout from '$lib/layouts/AdminWideLayout.svelte';
	import { authErrorHint } from '$lib/auth/auth';
	import { fetchInstance } from '$lib/auth/auth';
	import { getAdminSession } from '$lib/idb/db';
	import { formatBytes } from '$lib/format/bytes';
	import { WORD, plural } from '$lib/format/plural';
	import { formatAdminDay } from '$lib/format/time';
	import { loadSourceUrl } from '$lib/instance/source.svelte';
	import { CIRCLE_COLOR_ORDER, CIRCLE_COLORS, type CircleColor } from '$lib/theme/colors';
	import {
		clearReadyArchives,
		fetchQuotaRequests,
		fetchStorage,
		resolveQuotaRequest,
		serverCaption,
		setCircleQuota,
		setArchiveRetention,
		setDefaultCircleQuota,
		setStorageQuotaBytes,
		setStorageQuotaDiskPercent,
		type AdminStorageCircle,
		type QuotaRequest
	} from '$lib/admin/admin';

	const GB = 1024 * 1024 * 1024;
	const DEFAULT_CHIPS = [
		{ key: 'none', label: 'Нет', bytes: null as number | null },
		{ key: '5', label: '5 ГБ', bytes: 5 * GB },
		{ key: '10', label: '10 ГБ', bytes: 10 * GB },
		{ key: 'custom', label: 'Своё…', bytes: null as number | null }
	] as const;

	let used = $state(0);
	let quota = $state(0);
	let quotaInput = $state('');
	let quotaPercentInput = $state('');
	let defaultQuota = $state<number | null>(null);
	let defaultChip = $state<'none' | '5' | '10' | 'custom'>('none');
	let defaultCustomBytes = $state(5 * GB);
	let circles = $state<AdminStorageCircle[]>([]);
	let requests = $state<QuotaRequest[]>([]);
	let server = $state('');
	let serverVersion = $state('');
	let error = $state('');
	let loading = $state(true);
	let circleQuotaBytes = $state(0);
	let circleQuotaHint = $state('');
	let defaultCustomHint = $state('');
	let instanceQuotaHint = $state('');
	const quotaGbHintText = 'Квота — целые гигабайты';
	// Квоты кругов — в мегабайтах или гигабайтах (поле с чипами «МБ / ГБ»).
	const circleQuotaHintText = 'Квота — больше нуля, до 1024 ГБ';
	const quotaPercentHintText = 'Процент диска — целое число от 1 до 100';
	const instanceQuotaExplainHint =
		'Действует одно из двух. Упрётся — писать нельзя ни в один круг.';

	const selectedCircleId = $derived(page.url.searchParams.get('circle') ?? '');
	const selectedCircle = $derived(circles.find((c) => c.id === selectedCircleId));
	const pendingForCircle = $derived(
		selectedCircleId ? requests.find((r) => r.circle_id === selectedCircleId) : undefined
	);

	const usedPct = $derived(quota > 0 ? Math.min(100, (used / quota) * 100) : 0);
	const free = $derived(Math.max(0, quota - used));
	// Готовые архивы на шкале (9.7) — штриховкой: в потолке они есть, но это
	// не круг.
	const ARCHIVE_HATCH = 'repeating-linear-gradient(135deg,#C9C0B2 0 6px,#DFD8CD 6px 12px)';
	let archivesBytes = $state(0);
	let archivesCount = $state(0);
	let retentionInput = $state('72');
	let retentionHint = $state('');
	let clearing = $state(false);
	const circlesBytes = $derived(circles.reduce((sum, c) => sum + c.media_bytes, 0));
	const barSegments = $derived([
		...circles
			.filter((c) => c.media_bytes > 0 && quota > 0)
			.map((c) => ({
				width: `${Math.max(0.4, (c.media_bytes / quota) * 100)}%`,
				color: colorForCircle(c)
			})),
		...(archivesBytes > 0 && quota > 0
			? [{ width: `${Math.max(0.4, (archivesBytes / quota) * 100)}%`, color: ARCHIVE_HATCH }]
			: [])
	]);

	async function saveRetention() {
		retentionHint = '';
		const hours = Number(String(retentionInput).trim());
		if (!Number.isInteger(hours) || hours < 1 || hours > 8760) {
			retentionHint = 'Срок — целое число часов, от 1 до 8760 (год).';
			return;
		}
		try {
			await setArchiveRetention(hours);
		} catch (err) {
			retentionHint = authErrorHint(err);
		}
	}

	async function clearArchives() {
		clearing = true;
		try {
			await clearReadyArchives();
			await load();
		} catch (err) {
			retentionHint = authErrorHint(err);
		} finally {
			clearing = false;
		}
	}

	function colorFor(id: string): string {
		const hash = id.split('').reduce((a, c) => a + c.charCodeAt(0), 0);
		const name = CIRCLE_COLOR_ORDER[hash % CIRCLE_COLOR_ORDER.length];
		return CIRCLE_COLORS[name].cssVar;
	}

	function colorForCircle(c: AdminStorageCircle): string {
		if (c.color in CIRCLE_COLORS) {
			return CIRCLE_COLORS[c.color as CircleColor].cssVar;
		}
		return colorFor(c.id);
	}

	// Просьба о месте — цветом самого круга, как в таблице (раньше — цветом от хеша id).
	function requestColor(id: string | undefined): string {
		if (!id) return 'var(--line)';
		const c = circles.find((x) => x.id === id);
		return c ? colorForCircle(c) : colorFor(id);
	}

	function circleName(id: string): string {
		return circles.find((c) => c.id === id)?.name ?? id.slice(0, 8);
	}

	function effectiveQuotaBytes(c: AdminStorageCircle): number | null {
		if (c.quota_custom) return c.quota_bytes;
		return defaultQuota;
	}

	function formatQuota(bytes: number): string {
		const gb = bytes / GB;
		if (Math.abs(gb - Math.round(gb)) < 1e-9) return `${Math.round(gb)} ГБ`;
		return formatBytes(bytes);
	}

	function parsePercentInt(raw: string): number | null {
		const n = Number(raw.trim().replace(',', '.'));
		if (!Number.isInteger(n) || n < 1 || n > 100) return null;
		return n;
	}

	function syncInstanceQuotaFields(storage: {
		storage_quota_bytes: number;
		storage_quota_disk_percent: number | null;
	}) {
		if (storage.storage_quota_disk_percent != null) {
			quotaInput = '';
			quotaPercentInput = String(storage.storage_quota_disk_percent);
			return;
		}
		quotaPercentInput = '';
		quotaInput = String(Math.round(storage.storage_quota_bytes / GB));
	}

	function parseGbInt(raw: string, max?: number): number | null {
		const n = Number(raw.trim().replace(',', '.'));
		if (!Number.isInteger(n) || n < 1) return null;
		if (max != null && n > max) return null;
		return n;
	}

	function defaultLabel(): string {
		if (defaultQuota == null) return 'нет';
		return formatQuota(defaultQuota);
	}

	function syncDefaultChip(bytes: number | null) {
		if (bytes == null) {
			defaultChip = 'none';
			return;
		}
		if (bytes === 5 * GB) {
			defaultChip = '5';
			return;
		}
		if (bytes === 10 * GB) {
			defaultChip = '10';
			return;
		}
		defaultChip = 'custom';
		defaultCustomBytes = bytes;
	}

	function syncCircleField(c: AdminStorageCircle | undefined, pending?: QuotaRequest) {
		if (!c) {
			circleQuotaBytes = 0;
			return;
		}
		if (pending) {
			circleQuotaBytes = pending.requested_bytes;
			return;
		}
		if (c.quota_custom && c.quota_bytes != null) {
			circleQuotaBytes = c.quota_bytes;
			return;
		}
		circleQuotaBytes = effectiveQuotaBytes(c) ?? 0;
	}

	async function load() {
		loading = true;
		error = '';
		try {
			const [storage, list, caption] = await Promise.all([
				fetchStorage(),
				fetchQuotaRequests(),
				serverCaption()
			]);
			used = storage.used_bytes;
			quota = storage.quota_bytes;
			syncInstanceQuotaFields(storage);
			defaultQuota = storage.default_circle_quota_bytes;
			syncDefaultChip(storage.default_circle_quota_bytes);
			circles = storage.circles ?? [];
			archivesBytes = storage.archives_bytes ?? 0;
			archivesCount = storage.archives_count ?? 0;
			retentionInput = String(storage.archive_retention_hours ?? 72);
			requests = list;
			server = caption;
			syncCircleField(selectedCircle, pendingForCircle);

			// Версия сервера — из /api/v1/instance, а не из вшитой в
			// клиента сборки (она может быть старше, чем сам сервер).
			const session = await getAdminSession();
			if (session?.origin) {
				try {
					const info = await fetchInstance(session.origin);
					serverVersion = info.version ?? '';
				} catch {
					serverVersion = '';
				}
			}
		} catch (err) {
			error = authErrorHint(err);
		} finally {
			loading = false;
		}
	}

	async function saveQuotaGb() {
		const gb = parseGbInt(quotaInput);
		if (gb == null) {
			instanceQuotaHint = quotaGbHintText;
			return;
		}
		instanceQuotaHint = '';
		try {
			await setStorageQuotaBytes(gb * GB);
			await load();
		} catch (err) {
			error = authErrorHint(err);
		}
	}

	async function saveQuotaPercent() {
		const pct = parsePercentInt(quotaPercentInput);
		if (pct == null) {
			instanceQuotaHint = quotaPercentHintText;
			return;
		}
		instanceQuotaHint = '';
		try {
			await setStorageQuotaDiskPercent(pct);
			await load();
		} catch (err) {
			error = authErrorHint(err);
		}
	}

	async function saveDefaultQuota(bytes: number | null) {
		try {
			await setDefaultCircleQuota(bytes);
			await load();
		} catch (err) {
			error = authErrorHint(err);
		}
	}

	async function pickDefaultChip(key: 'none' | '5' | '10' | 'custom') {
		defaultChip = key;
		if (key === 'custom') return;
		const chip = DEFAULT_CHIPS.find((c) => c.key === key);
		await saveDefaultQuota(chip?.bytes ?? null);
	}

	function quotaBytesOk(bytes: number): boolean {
		return bytes > 0 && bytes <= 1024 * GB;
	}

	async function saveDefaultCustom() {
		if (!quotaBytesOk(defaultCustomBytes)) {
			defaultCustomHint = circleQuotaHintText;
			return;
		}
		defaultCustomHint = '';
		await saveDefaultQuota(defaultCustomBytes);
	}

	function toggleCircle(id: string) {
		const params = new URLSearchParams(page.url.searchParams.toString());
		if (params.get('circle') === id) {
			params.delete('circle');
		} else {
			params.set('circle', id);
		}
		const q = params.toString();
		void goto(q ? `/admin?${q}` : '/admin', { replaceState: true, reset: false });
	}

	async function saveCircleQuota(mode: 'default' | 'none' | 'gb') {
		if (!selectedCircle) return;
		try {
			if (mode === 'default') {
				await setCircleQuota(selectedCircle.id, { custom: false });
			} else if (mode === 'none') {
				await setCircleQuota(selectedCircle.id, { custom: true, quota_bytes: null });
			} else {
				if (!quotaBytesOk(circleQuotaBytes)) {
					circleQuotaHint = circleQuotaHintText;
					return;
				}
				circleQuotaHint = '';
				await setCircleQuota(selectedCircle.id, { custom: true, quota_bytes: circleQuotaBytes });
			}
			await load();
		} catch (err) {
			error = authErrorHint(err);
		}
	}

	async function onReject(id: string) {
		try {
			await resolveQuotaRequest(id, false);
			await load();
		} catch (err) {
			error = authErrorHint(err);
		}
	}

	function giveQuota(req: QuotaRequest) {
		// Круга ещё нет — править нечего: «Дать» одобряет просьбу, квоту круг
		// получит, когда оживёт.
		if (!req.circle_id) {
			void (async () => {
				try {
					await resolveQuotaRequest(req.id, true);
					await load();
				} catch (err) {
					error = authErrorHint(err);
				}
			})();
			return;
		}
		const params = new URLSearchParams(page.url.searchParams.toString());
		params.set('circle', req.circle_id);
		void goto(`/admin?${params.toString()}`, { reset: false });
	}

	$effect(() => {
		syncCircleField(selectedCircle, pendingForCircle);
		circleQuotaHint = '';
	});

	onMount(async () => {
		// Ссылка на исходники в футере — от этого же сервера (LIC-2).
		loadSourceUrl();
		await load();
		// Письмо администратору о просьбе о месте ведёт сюда: /admin#requests.
		if (location.hash === '#requests') {
			await tick();
			document.getElementById('requests')?.scrollIntoView({ block: 'start' });
		}
	});
</script>

<AdminWideLayout app active="Хранилище" {server}>
	<AdminSection title="Хранилище">
		{#if loading}
			<Loading compact />
		{:else if error}
			<Hint>{error}</Hint>
		{:else}
			<StackBar
				threshold="90%"
				segments={barSegments.length
					? barSegments
					: [{ width: `${usedPct}%`, color: 'var(--ink)' }]}
			/>
			<div class="note {archivesBytes > 0 ? 'm-8-0-8' : 'm-8-0-16'}">
				{formatBytes(used)} из {formatBytes(quota)} · свободно {formatBytes(free)}
			</div>
			{#if archivesBytes > 0}
				<!-- 9.7: круги и готовые архивы отдельно. -->
				<StackLegend
					items={[
						{
							label: `круги — ${formatBytes(circlesBytes)}`,
							swatch:
								'linear-gradient(90deg,var(--terracotta) 0 25%,var(--olive) 25% 50%,var(--indigo) 50% 75%,var(--ochre) 75%)'
						},
						{ label: `готовые архивы — ${formatBytes(archivesBytes)}`, swatch: ARCHIVE_HATCH }
					]}
				/>
			{/if}
			<div class="flex-mid gap-14 wrap mt-16">
				<span class="ttl flab">Предел сервера</span>
				<Input
					admin
					class="w88"
					placeholder="40"
					bind:value={quotaInput}
					onchange={() => void saveQuotaGb()}
				/>
				<span class="note">ГБ</span>
				<span class="note">или</span>
				<Input
					admin
					class="w88"
					placeholder="80"
					bind:value={quotaPercentInput}
					onchange={() => void saveQuotaPercent()}
				/>
				<span class="note">% диска</span>
			</div>
			<Hint class="mt-8">{instanceQuotaExplainHint}</Hint>
			{#if instanceQuotaHint}
				<Hint class="mt-8">{instanceQuotaHint}</Hint>
			{/if}
			<div class="flex-top gap-14 mt-16">
				<span class="ttl flab pt-8">Квота круга по умолчанию</span>
				<div>
					<ChipGroup class="m-0">
						{#each DEFAULT_CHIPS as chip (chip.key)}
							<Chip
								selected={defaultChip === chip.key}
								onclick={() => void pickDefaultChip(chip.key)}
							>
								{chip.label}
							</Chip>
						{/each}
					</ChipGroup>
					{#if defaultChip === 'custom'}
						<SizeField
							admin
							class="mt-8"
							bind:bytes={defaultCustomBytes}
							onchange={() => void saveDefaultCustom()}
						/>
						{#if defaultCustomHint}
							<Hint class="mt-8">{defaultCustomHint}</Hint>
						{/if}
					{/if}
					<div class="fine mt-8">Для новых кругов и тех, у кого в таблице не «своя».</div>
				</div>
			</div>
			{#if circles.length}
				<DataTable class="mt-16">
					<thead>
						<tr>
							<th class="w-34p">Круг</th>
							<th>Записей</th>
							<th>Занято</th>
							<th>Квота</th>
							<th></th>
						</tr>
					</thead>
					<tbody>
						{#each circles as c (c.id)}
							{@const tint = colorForCircle(c)}
							{@const eff = effectiveQuotaBytes(c)}
							{@const fill = eff && eff > 0 ? Math.min(100, (c.media_bytes / eff) * 100) : 0}
							<tr
								class:bg-ct={selectedCircleId === c.id}
								class="pointer"
								onclick={() => toggleCircle(c.id)}
							>
								<td class="n"><span class="dot" style="background:{tint}"></span>{c.name}</td>
								<td>{c.posts}</td>
								<td>{formatBytes(c.media_bytes)}</td>
								<td>
									{#if c.quota_custom && c.quota_bytes == null}
										<span class="faint">без квоты · своя</span>
									{:else if c.quota_custom && c.quota_bytes != null}
										<Meter inline value={fill} color={tint} />
										{formatQuota(c.quota_bytes)}
										<span class="faint normal"> своя</span>
									{:else if eff != null}
										<Meter inline value={fill} color={tint} />
										{formatQuota(eff)}
									{:else}
										<span class="faint">без квоты</span>
									{/if}
								</td>
								<td class="chev"><Icon name="chevr" size="sm" /></td>
							</tr>
						{/each}
					</tbody>
				</DataTable>
			{/if}
			{#if selectedCircle}
				<Panel class="mt-16">
					<div class="ttl">
						{selectedCircle.name}{selectedCircle.quota_custom ? ' · своя квота' : ''}
					</div>
					<div class="note m-4-0-8">
						владелец · {selectedCircle.owner_email}
					</div>
					<div class="flex-mid gap-10 wrap">
						<SizeField
							admin
							bind:bytes={circleQuotaBytes}
							onchange={() => void saveCircleQuota('gb')}
						/>
						<ChipGroup class="m-0">
							<Chip onclick={() => void saveCircleQuota('default')}>
								Как умолчание · {defaultLabel()}
							</Chip>
							{#if pendingForCircle}
								<Chip selected onclick={() => void saveCircleQuota('gb')}>
									{formatQuota(pendingForCircle.requested_bytes)}
								</Chip>
							{/if}
							<Chip onclick={() => void saveCircleQuota('none')}>Без квоты</Chip>
						</ChipGroup>
					</div>
					{#if circleQuotaHint}
						<Hint class="mt-8">{circleQuotaHint}</Hint>
					{/if}
					<div class="fine mt-8">
						Занято {formatBytes(selectedCircle.media_bytes)}. Если поставить меньше, писать в круг
						станет нельзя, пока владелец не освободит место.
					</div>
				</Panel>
			{/if}
			{#if !selectedCircleId}
				<div id="requests"><SectionLabel class="mt-16 mx-0">Просят больше</SectionLabel></div>
				{#if requests.length === 0}
					<Hint>Запросов нет.</Hint>
				{:else}
					{#each requests as req (req.id)}
						{@const circle = circles.find((c) => c.id === req.circle_id)}
						{@const prev = circle ? effectiveQuotaBytes(circle) : null}
						<QuotaRequestRow
							circleColor={requestColor(req.circle_id)}
							circleName={req.circle_id
								? circleName(req.circle_id)
								: `${req.circle_name ?? 'Круг'} — оживляют из архива`}
							requested={formatQuota(req.requested_bytes)}
							previous={prev != null ? formatQuota(prev) : undefined}
							requester={req.requester_email}
							date={formatAdminDay(req.created_at)}
							onapprove={() => giveQuota(req)}
							onreject={() => void onReject(req.id)}
						/>
					{/each}
				{/if}
				<div class="faint lh-16 sz-11 mt-16">
					Отказ ничего не ломает: место освободит владелец круга.
				</div>
				<!-- 9.9: готовые полные архивы кругов — срок хранения и аварийная очистка. -->
				<SectionLabel class="mt-16 mx-0">Готовые архивы</SectionLabel>
				<CheckRow
					name="Хранить готовый архив"
					description="Скачанный архив сервер удаляет сразу. Не скачанный — через это время после сборки."
				>
					{#snippet actions()}
						<span class="flex-mid gap-10">
							<Input
								admin
								class="w88"
								bind:value={retentionInput}
								onchange={() => void saveRetention()}
							/>
							<span class="note">ч</span>
						</span>
					{/snippet}
				</CheckRow>
				<CheckRow
					name={`${formatBytes(archivesBytes)} · ${plural(archivesCount, WORD.file)}`}
					description="Ждут, пока владельцы скачают; в квоты кругов не входят. Удаление круги не трогает: владелец соберёт архив снова."
				>
					{#snippet actions()}
						<Button
							variant="ghost"
							loading={clearing}
							loadingLabel="Удаляем архивы…"
							disabled={archivesCount === 0}
							onclick={() => void clearArchives()}
						>
							Удалить все
						</Button>
					{/snippet}
				</CheckRow>
				{#if retentionHint}
					<Hint class="mt-8">{retentionHint}</Hint>
				{/if}
			{/if}
			<!-- Про незашифрованное хранение — здесь, где диск (C44, слово владельца 2026-10-19). -->
			<div class="fine mt-16 lh-16 top-line pt-14 mw-620">
				Записи и медиа хранятся на этом диске незашифрованными.
			</div>
		{/if}
	</AdminSection>
	<AboutFooter class="mt-16" serverVersion={serverVersion} />
</AdminWideLayout>
