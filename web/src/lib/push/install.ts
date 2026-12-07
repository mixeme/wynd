/**
 * Откуда взять Wynd Push (план 76, шаг 7).
 *
 * Доставщик распространяется только через выпуски GitHub (`push-vX.Y.Z`):
 * Google Play и F-Droid — позже, вместе с основным Wynd (решения 12 и 30.11).
 * Ссылка ведёт на последний опубликованный выпуск, а не на конкретный тег:
 * номер версии в интерфейсе не дублируется, и следующий выпуск не требует
 * правки кода. На странице выпуска лежат подписанный `wynd-push.apk` и
 * суммы файлов.
 */
export const PUSH_RELEASES_PAGE = 'https://github.com/mixeme/wynd-push/releases/latest';

/**
 * Состояние блока установки на экране «Настройки → Приложение».
 *
 * Отдельно от машинных состояний контроллера: несколько нативных состояний
 * показываются одинаково (проверка, готовность и установка — «Проверяем
 * подпись и сумму…»), а ошибки разбираются по коду. Функция ниже —
 * единственное место этого перевода, чтобы страница и тесты не расходились.
 */
export type PushInstallView =
	| 'install'
	| 'download'
	| 'verify'
	| 'permission'
	| 'incomplete'
	| 'cancelled'
	| 'noNetwork'
	| 'noRelease'
	| 'badFile'
	| 'installer';

/** Минимум полей снимка контроллера, нужный для выбора вида блока. */
export type PushInstallSnapshot = { state: string; error: string };

/**
 * Перевод состояния нативного контроллера в вид блока.
 *
 * `incomplete` — §63: вернулись из установщика, пакет так и не появился
 * (например, ColorOS убила установщик). Блок не должен навсегда оставаться
 * в «Проверяем подпись и сумму…», поэтому это отдельное состояние с повтором.
 */
export function installView(snapshot: PushInstallSnapshot | null): PushInstallView {
	const state = snapshot?.state ?? '';
	if (state === 'downloading') return 'download';
	// checking — чтение выпуска на GitHub; это тот же подготовительный этап.
	// Без него блок на время запроса оставался с активной кнопкой «Установить».
	if (state === 'checking' || state === 'verifying' || state === 'ready' || state === 'installing')
		return 'verify';
	if (state === 'permission') return 'permission';
	if (state === 'error') {
		const error = snapshot?.error ?? '';
		if (error === 'incomplete') return 'incomplete';
		// Отмена и сбой установщика: Android не установил пакет, можно повторить.
		if (error === 'install') return 'cancelled';
		if (['checksum', 'signature', 'package', 'version', 'android'].includes(error))
			return 'badFile';
		return 'noNetwork';
	}
	return 'install';
}
