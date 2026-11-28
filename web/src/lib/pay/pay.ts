import { WORD, plural } from '$lib/format/plural';
import { apiJson, normalizeOrigin } from '$lib/api/client';

export interface PayBanner {
	text: string;
	dismissible: boolean;
}

export interface PayStatus {
	required: boolean;
	expires_at: string | null;
	expired: boolean;
	pending: boolean;
	pending_at?: string | null;
	pending_comment?: string | null;
	pending_blob_filename?: string | null;
	requisites: string;
	has_requisites: boolean;
	banner: PayBanner | null;
	dismissed: boolean;
	reminder: boolean;
	reminder_days_left?: number | null;
	instance_name?: string;
}

// Последний полученный статус каждого сервера — на жизнь страницы, до
// перезагрузки. Шлюз оплаты встаёт по нему сразу при возврате на улочку
// (с «Я оплатил», из настроек, из поиска): круги закрытого сервера не
// показываются второй раз, пока едет свежий ответ. Свежий ответ поправит.
const statusCache = new Map<string, PayStatus>();

export function cachedPayStatus(origin: string): PayStatus | undefined {
	return statusCache.get(origin);
}

export async function fetchPayStatus(origin: string): Promise<PayStatus> {
	const status = await apiJson<PayStatus>(origin, '/pay/status');
	statusCache.set(origin, status);
	return status;
}

/**
 * Живое обновление статуса подписки (C165). Решение по заявке сервер несёт
 * рамкой event: notify с типом subscription — тем же правилом, что пуш;
 * шлюз («Доступ закрыт») и полосы оплаты перечитывают /pay/status сами,
 * без перезагрузки. Пока доступ закрыт, поток /sync сервер рвёт, и живого
 * кадра нет: перечитывание делает и первое после этого открытие потока.
 */
const payRefetches: Array<{ origin: string; refetch: () => void }> = [];

export function registerPayRefetch(origin: string, refetch: () => void): () => void {
	const entry = { origin: normalizeOrigin(origin), refetch };
	payRefetches.push(entry);
	return () => {
		const index = payRefetches.indexOf(entry);
		if (index >= 0) payRefetches.splice(index, 1);
	};
}

export function triggerPayRefetch(origin: string): void {
	const key = normalizeOrigin(origin);
	for (const entry of payRefetches) {
		if (entry.origin === key) entry.refetch();
	}
}

export async function submitPayRequest(
	origin: string,
	body: { blob_id: string; comment?: string }
): Promise<void> {
	await apiJson(origin, '/pay/requests', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body)
	});
}

export async function dismissPayBanner(origin: string): Promise<void> {
	await apiJson(origin, '/pay/banner/dismiss', { method: 'POST' });
}

export function formatPayDate(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return new Intl.DateTimeFormat('ru-RU', {
		day: 'numeric',
		month: 'long',
		year: 'numeric'
	})
		.format(d)
		.replace(/\s*г\.$/, ''); // «19 октября 2026», без «г.»: за датой в тексте и так стоит точка
}

export function formatPayDateTime(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	const now = new Date();
	const sameDay =
		d.getFullYear() === now.getFullYear() &&
		d.getMonth() === now.getMonth() &&
		d.getDate() === now.getDate();
	const time = new Intl.DateTimeFormat('ru-RU', {
		hour: '2-digit',
		minute: '2-digit'
	}).format(d);
	if (sameDay) return `сегодня, ${time}`;
	const yesterday = new Date(now);
	yesterday.setDate(yesterday.getDate() - 1);
	if (
		d.getFullYear() === yesterday.getFullYear() &&
		d.getMonth() === yesterday.getMonth() &&
		d.getDate() === yesterday.getDate()
	) {
		return `вчера, ${time}`;
	}
	return `${formatPayDate(iso)}, ${time}`;
}

export function pluralDays(n: number): string {
	return plural(n, WORD.day);
}

export const PAY_GATEWAY_I_PAID = 'Я оплатил';
export const PAY_GATEWAY_WAIT = 'Ждём ответа';

export function isPayGatewayBlocked(status: PayStatus | undefined): boolean {
	return Boolean(status?.required && status.expired && status.has_requisites);
}

export function isPayGatewayPending(status: PayStatus | undefined, blocked: boolean): boolean {
	return blocked && Boolean(status?.pending);
}

export function payGatewayExpiredHint(status: PayStatus): string {
	const name = status.instance_name || 'сервер';
	if (status.expires_at) {
		return `Подписка на «${name}» закончилась ${formatPayDate(status.expires_at)}. Круги на этом сервере не открываются, пока администратор не подтвердит оплату.`;
	}
	return `Подписки на «${name}» ещё не было. Круги на этом сервере не открываются, пока администратор не подтвердит оплату.`;
}

export function payGatewayPendingHint(status: PayStatus): string {
	const when = status.pending_at ? formatPayDate(status.pending_at) : '';
	return `Заявку отправили ${when}. Пока администратор не ответит, круги закрыты и новую заявку отправить нельзя.`;
}

export function payGatewayPendingSubtitle(status: PayStatus): string {
	const file = status.pending_blob_filename || 'снимок экрана';
	const comment = status.pending_comment
		? ` · ${status.pending_comment}`
		: ' · без комментария можно было';
	return `${file}${comment}`;
}
