// Сторож пересборки Настольного окна: интерфейс клиента вшивается в exe при
// сборке и там замораживается. Серверный выпуск обновляет только сервер,
// поэтому окно 0.5.14 продолжало показывать «Что нового» на 0.59, хотя
// 0.62/0.63 уже стояли на серверах. Этот сторож не даёт воротам пройти,
// пока интерфейс новее последней сборки окна.
//
// Маркер `cmd/wynd-desktop/embedded-interface.json` пишет сама сборка окна
// (`scripts\build-desktop.bat`), поэтому «зелёно» здесь означает, что отпечаток
// собранного интерфейса совпадает с текущим деревом.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { interfaceFingerprint, markerPath } from './interface-fingerprint.mjs';

/**
 * Сверяет отпечаток. Возвращает { ok, message }: message — готовый текст для
 * вывода, с путём маркера и следующей командой.
 */
export function checkDesktopEmbed({ webRoot, repoRoot, marker }) {
	const markerFile = markerPath(repoRoot);
	const current = interfaceFingerprint(webRoot);
	if (!fs.existsSync(markerFile)) {
		return {
			ok: false,
			message:
				`desktop-embed-guard: нет маркера ${path.relative(repoRoot, markerFile)}.\n` +
				'Соберите окно: scripts\\build-desktop.bat — сборка запишет отпечаток вшитого интерфейса.'
		};
	}
	const saved = marker ?? JSON.parse(fs.readFileSync(markerFile, 'utf8'));
	if (saved.interfaceSha256 === current.sha256) {
		return {
			ok: true,
			message:
				`desktop-embed-guard: OK (вшитый интерфейс Настольного ${saved.desktopVersion}, ` +
				`${current.files} файлов)`
		};
	}
	return {
		ok: false,
		message:
			`desktop-embed-guard: интерфейс изменился после сборки Настольного ${saved.desktopVersion}.\n` +
			`  было: ${String(saved.interfaceSha256).slice(0, 12)}… (${saved.files} файлов)\n` +
			`  сейчас: ${current.sha256.slice(0, 12)}… (${current.files} файлов)\n` +
			'Пересоберите окно: scripts\\build-desktop.bat — он обновит ' +
			`${path.relative(repoRoot, markerFile)}.\n` +
			'Если это выпуск, поднимите версию в internal/desktop/version.go и\n' +
			'cmd/wynd-desktop/build/windows/info.json и допишите раздел cmd/wynd-desktop/whatsnew.md.'
	};
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
	const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
	const repoRoot = path.resolve(webRoot, '..');
	// --warn: рабочий прогон окон. Правка интерфейса — ещё не выпуск, и
	// пересборка exe на каждую правку не нужна; ворота окон только
	// предупреждают. Выпускные ворота (scripts\test.bat) вызывают без флага
	// и останавливаются, пока окно не пересобрано.
	const warnOnly = process.argv.includes('--warn');
	const result = checkDesktopEmbed({ webRoot, repoRoot });
	if (result.ok) {
		console.log(result.message);
	} else if (warnOnly) {
		console.warn(result.message);
		console.warn('desktop-embed-guard: это предупреждение, не отказ (рабочий прогон окон).');
	} else {
		console.error(result.message);
		process.exit(1);
	}
}
