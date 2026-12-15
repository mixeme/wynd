import { androidPort, androidRequest, type AndroidUpdateStatus } from './bridge';

export const androidUpdate = $state<
	AndroidUpdateStatus & { supported: boolean; busy: boolean; hidden: boolean }
>({
	protocol: 0,
	capabilities: { updates: false, developmentUpdateBypass: false },
	supported: false,
	busy: false,
	hidden: false,
	version: '',
	debug: false,
	development: false,
	immediately: false,
	state: 'idle',
	available: false,
	nextVersion: '',
	ready: false,
	error: '',
	blocked: false,
	installing: false,
	permission: false,
	done: 0,
	total: 0
});

/** Проценты скачивания APK; 0, пока размер неизвестен. */
export function androidDownloadPercent(): number {
	if (androidUpdate.total <= 0) return 0;
	return Math.min(100, Math.round((androidUpdate.done / androidUpdate.total) * 100));
}

function accept(status: AndroidUpdateStatus): void {
	if (androidUpdate.nextVersion !== status.nextVersion) androidUpdate.hidden = false;
	Object.assign(androidUpdate, status, { development: status.development ?? status.debug });
}

export async function checkAndroidUpdate(): Promise<void> {
	if (!androidUpdate.supported || androidUpdate.busy || androidUpdate.installing) return;
	androidUpdate.busy = true;
	androidUpdate.state = 'checking';
	try {
		accept(await androidRequest('check'));
	} catch {
		// Проверка не дошла до ответа: это не отказ установки, и строка
		// говорит «не удалось проверить», а не «не удалось обновить».
		androidUpdate.error = 'check';
		androidUpdate.state = 'failed';
	} finally {
		androidUpdate.busy = false;
	}
}

export async function applyAndroidUpdate(): Promise<void> {
	if (androidUpdate.busy || androidUpdate.installing || androidUpdate.blocked) return;
	androidUpdate.busy = true;
	androidUpdate.error = '';
	let poll: ReturnType<typeof setInterval> | undefined;
	try {
		if (!androidUpdate.ready) {
			androidUpdate.state = 'downloading';
			androidUpdate.done = 0;
			androidUpdate.total = 0;
			// prepare — один долгий запрос; ход скачивания спрашиваем отдельно,
			// иначе страница узнает о нём только в конце.
			poll = setInterval(() => {
				void androidRequest('status')
					.then(accept)
					.catch(() => {});
			}, 300);
			accept(await androidRequest('prepare'));
		}
		if (androidUpdate.ready && !androidUpdate.blocked) accept(await androidRequest('install'));
	} catch {
		androidUpdate.error = 'network';
		androidUpdate.state = 'failed';
	} finally {
		if (poll) clearInterval(poll);
		androidUpdate.busy = false;
	}
}

export async function setAndroidImmediate(value: boolean): Promise<void> {
	if (!androidUpdate.development || androidUpdate.busy || androidUpdate.installing) return;
	androidUpdate.busy = true;
	try {
		accept(await androidRequest('setImmediately', value));
	} catch {
		androidUpdate.error = 'network';
	} finally {
		androidUpdate.busy = false;
	}
}

export function androidUpdateNote(): string {
	if (androidUpdate.error === 'signature') return 'Подпись не сошлась: обновление не установлено';
	if (['checksum', 'package', 'version'].includes(androidUpdate.error))
		return 'Файл обновления не прошёл проверку';
	if (androidUpdate.error === 'cancelled' || androidUpdate.error === 'install')
		return 'Android не завершил установку обновления';
	// Проверка и установка сообщают об одном и том же отсутствии сети, но
	// человеку нужно разное: «проверить ещё раз» или «попробовать позже».
	if (
		androidUpdate.error === 'check' ||
		(androidUpdate.error === 'network' && !androidUpdate.available && !androidUpdate.ready)
	)
		return 'не удалось проверить — попробуйте ещё раз';
	if (androidUpdate.error) return 'не удалось обновить — попробуйте позже';
	if (androidUpdate.state === 'checking') return 'проверяем…';
	if (androidUpdate.state === 'downloading') {
		// Размер APK обычно известен (GitHub отдаёт Content-Length): показываем
		// проценты, иначе прежнюю неопределённую строку.
		if (androidUpdate.total > 0) {
			return `скачиваем ${androidDownloadPercent()} %…`;
		}
		return 'скачиваем и проверяем…';
	}
	if (androidUpdate.installing) return 'устанавливаем…';
	if (androidUpdate.permission) return 'разрешите Wynd устанавливать обновления';
	if (androidUpdate.available) return 'Android подтвердит установку';
	return 'это последняя версия';
}

export function initAndroidUpdates(): () => void {
	if (!androidPort()) return () => {};
	let stopped = false;
	let lastCheck = 0;
	const refresh = async () => {
		try {
			const status = await androidRequest('status');
			if (stopped) return;
			if (status.protocol !== 1) return;
			// Версию приложения подвал показывает и там, где обновления
			// выключены (fdroid): capabilities проверяем только для строк
			// обновления.
			androidUpdate.version = status.version;
			if (!status.capabilities?.updates) return;
			androidUpdate.supported = true;
			accept(status);
			if (!status.ready && !status.installing && Date.now() - lastCheck >= 15 * 60_000) {
				lastCheck = Date.now();
				await checkAndroidUpdate();
			}
		} catch {
			/* Нет сети или страница уходит; версия не объявляется последней. */
		}
	};
	const focus = () => void refresh();
	window.addEventListener('focus', focus);
	const timer = setInterval(() => {
		if (
			!document.hidden &&
			!androidUpdate.busy &&
			(androidUpdate.installing || androidUpdate.permission)
		)
			void refresh();
	}, 2000);
	void refresh();
	return () => {
		stopped = true;
		clearInterval(timer);
		window.removeEventListener('focus', focus);
	};
}
