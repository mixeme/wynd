// Сравнение версии сервера с версией вшитого интерфейса клиента (C123, §34).
// Решение владельца 31.12: «устарел» — любая версия сервера ниже версии
// интерфейса клиента (appVersion из VERSION, а не версия оболочки 0.5.x или APK).
// Запирать сервер нельзя: устаревший сервер показывает предупреждение, но вход
// остаётся открытым. Сравнение версий с оболочкой по номеру 0.5.35/0.1.33 не
// используется — у оболочек своя нумерация.

/** Короткая подпись в третьей строке карточки сервера (одна строка, слот не растёт). */
export const OUTDATED_SERVER_CAPTION = 'Сервер устарел — не все функции доступны';

interface ParsedVersion {
	major: number;
	minor: number;
	patch: number;
	pre: string[] | null;
}

function parseSemver(value: string): ParsedVersion | null {
	const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
		value.trim()
	);
	if (!match) return null;
	return {
		major: Number(match[1]),
		minor: Number(match[2]),
		patch: Number(match[3]),
		pre: match[4] ? match[4].split('.') : null
	};
}

/** -1 / 0 / 1; null — если строка не SemVer (тогда не считаем сервер устаревшим). */
export function compareSemver(a: string, b: string): number | null {
	const left = parseSemver(a);
	const right = parseSemver(b);
	if (!left || !right) return null;
	for (const key of ['major', 'minor', 'patch'] as const) {
		if (left[key] !== right[key]) return left[key] < right[key] ? -1 : 1;
	}
	if (!left.pre && !right.pre) return 0;
	if (!left.pre) return 1; // релиз новее своей предварительной версии
	if (!right.pre) return -1;
	const len = Math.max(left.pre.length, right.pre.length);
	for (let i = 0; i < len; i++) {
		const x = left.pre[i];
		const y = right.pre[i];
		if (x === undefined) return -1;
		if (y === undefined) return 1;
		if (x === y) continue;
		const nx = /^\d+$/.test(x);
		const ny = /^\d+$/.test(y);
		if (nx && ny) return Number(x) < Number(y) ? -1 : 1;
		if (nx) return -1;
		if (ny) return 1;
		return x < y ? -1 : 1;
	}
	return 0;
}

/** Версия сервера строго ниже версии интерфейса клиента (нечитаемую не считаем). */
export function isServerOutdated(
	serverVersion: string | undefined,
	clientVersion: string
): boolean {
	if (!serverVersion || !clientVersion) return false;
	const cmp = compareSemver(serverVersion, clientVersion);
	return cmp !== null && cmp < 0;
}
