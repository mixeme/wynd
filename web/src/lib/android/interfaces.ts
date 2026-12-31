/** Протокол только встроенного стартового экрана (ввод адреса сервера). */
interface InterfacePort {
	postMessage(message: string): void;
	onmessage: ((event: { data: string }) => void) | null;
}
export interface InterfaceServer {
	origin: string;
	name: string;
	/** Версия сервера из /api/v1/instance (приходит в новом мосте старта). */
	version?: string;
}
export class InterfaceError extends Error {
	constructor(readonly code: string) {
		super(`Interface request: ${code}`);
	}
}
type Reply = Record<string, unknown>; // Ответ стартового экрана не используется; протокол сохраняется для совместимости со старыми оболочками.
let sequence = 0;
const connections = new WeakMap<
	InterfacePort,
	Map<
		number,
		{
			resolve: (value: Reply) => void;
			reject: (error: Error) => void;
			timer: ReturnType<typeof setTimeout>;
		}
	>
>();
function port(): InterfacePort | undefined {
	if (typeof window === 'undefined') return;
	const value = (window as unknown as { __wyndInterfaces?: InterfacePort }).__wyndInterfaces;
	return typeof value?.postMessage === 'function' ? value : undefined;
}
export function androidInterfacesAvailable(): boolean {
	return !!port();
}
function request(op: string, value: Record<string, string> = {}): Promise<Reply> {
	const target = port();
	if (!target) return Promise.reject(new InterfaceError('unavailable'));
	let callbacks = connections.get(target);
	if (!callbacks) {
		callbacks = new Map();
		connections.set(target, callbacks);
		const pending = callbacks;
		target.onmessage = ({ data }) => {
			try {
				const reply = JSON.parse(data),
					callback = pending.get(reply.id);
				if (!callback) return;
				pending.delete(reply.id);
				clearTimeout(callback.timer);
				if (reply.protocol !== 1) callback.reject(new InterfaceError('invalid'));
				else if (reply.error)
					callback.reject(new InterfaceError(reply.error === 'busy' ? 'busy' : 'failed'));
				else callback.resolve(reply);
			} catch {
				/* Повреждённый ответ не меняет источник. */
			}
		};
	}
	const pending = callbacks;
	return new Promise((resolve, reject) => {
		const id = ++sequence;
		const timer = setTimeout(() => {
			pending.delete(id);
			reject(new InterfaceError('timeout'));
		}, 25_000);
		pending.set(id, { resolve, reject, timer });
		try {
			target.postMessage(JSON.stringify({ id, op, ...value }));
		} catch (error) {
			pending.delete(id);
			clearTimeout(timer);
			reject(error instanceof Error ? error : new InterfaceError('failed'));
		}
	});
}

/**
 * Открывает стартовый экран оболочки (ввод адреса сервера). Нужен с экрана
 * входа: первый запуск — адрес подтверждён, а вернуться к его вводу нельзя
 * (план 50, находка владельца 20.11). Черновик адреса стартовая страница
 * восстанавливает сама (`startup-draft`).
 */
export async function openStartupScreen(): Promise<void> {
	await request('startup');
}
