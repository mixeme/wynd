// Сторож вшитого интерфейса Мастерской.
//
// exe Мастерской вшивает `cmd/wynd-workshop/frontend/dist` (go:embed). Этот
// каталог собирается из своих исходников окна и общих файлов клиента: стилей
// `web/src/lib/styles`, компонентов `web/src/lib/components`, шрифтов и значков
// `web/static`. Если собрать exe, не пересобрав интерфейс, окно покажет старые
// экраны — так экран сервера молчал о сервере уведомлений, хотя строка в
// исходниках уже была (04.12).
//
// Маркер пишет сборка окна (`scripts\build-workshop.bat` и
// `scripts/build-workshop-linux.sh`) после успешной сборки интерфейса.
// Проверка сравнивает отпечаток текущих входов с маркером: расхождение значит,
// что интерфейс менялся после сборки exe.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Входы, из которых собирается вшитый интерфейс, относительно корня репозитория. */
const DIR_INPUTS = [
	'cmd/wynd-workshop/frontend/src',
	'web/src/lib/components',
	'web/src/lib/styles',
	'web/src/lib/format',
	'web/static'
];
const FILE_INPUTS = [
	'cmd/wynd-workshop/frontend/index.html',
	'cmd/wynd-workshop/frontend/vite.config.ts',
	'cmd/wynd-workshop/frontend/package.json'
];
/** Тесты в сборку не входят: их правка exe не старит. */
const SKIP = /(^|[\\/])[^\\/]+\.(test|spec)\.[^\\/]+$/;

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

function walk(dir, relDir, out) {
	if (!fs.existsSync(dir)) return;
	for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
		const rel = `${relDir}/${ent.name}`;
		const abs = path.join(dir, ent.name);
		if (ent.isDirectory()) walk(abs, rel, out);
		else if (ent.isFile() && !SKIP.test(rel)) out.push({ rel, abs });
	}
}

/** Все файлы интерфейса Мастерской, отсортированные по пути. */
export function workshopInputs(repoRoot) {
	const files = [];
	for (const dir of DIR_INPUTS) walk(path.join(repoRoot, dir), dir, files);
	for (const file of FILE_INPUTS) {
		const abs = path.join(repoRoot, file);
		if (fs.existsSync(abs)) files.push({ rel: file, abs });
	}
	files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
	return files;
}

/** Текстовые файлы: переводы строк в них не значат ничего (CRLF после checkout). */
const TEXT_FILE = /\.(ts|js|mjs|cjs|svelte|css|json|md|txt|html|svg|ya?ml|map)$/i;

function contentHash(abs) {
	const buf = fs.readFileSync(abs);
	if (!TEXT_FILE.test(abs)) return sha256(buf);
	return sha256(Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'), 'utf8'));
}

/** Отпечаток входов: sha256 по строкам «путь + хеш содержимого». */
export function workshopFingerprint(repoRoot) {
	const hash = createHash('sha256');
	const files = workshopInputs(repoRoot);
	for (const file of files) {
		hash.update(file.rel);
		hash.update('\0');
		hash.update(contentHash(file.abs));
		hash.update('\n');
	}
	return { sha256: hash.digest('hex'), files: files.length };
}

/** Версия Мастерской из ресурсов exe — её пишет та же сборка. */
export function workshopVersion(repoRoot) {
	const info = path.join(repoRoot, 'cmd', 'wynd-workshop', 'build', 'windows', 'info.json');
	const data = JSON.parse(fs.readFileSync(info, 'utf8'));
	return data.fixed?.product_version ?? data.product_version;
}

/** Путь маркера рядом с версией окна. */
export function markerPath(repoRoot) {
	return path.join(repoRoot, 'cmd', 'wynd-workshop', 'embedded-interface.json');
}

/** Запись маркера после успешной сборки окна. */
export function writeMarker(repoRoot) {
	const { sha256: value, files } = workshopFingerprint(repoRoot);
	const marker = {
		workshopVersion: workshopVersion(repoRoot),
		interfaceSha256: value,
		files,
		builtAt: new Date().toISOString().slice(0, 10)
	};
	fs.writeFileSync(markerPath(repoRoot), `${JSON.stringify(marker, null, '\t')}\n`);
	return marker;
}

/** Сверка с маркером. message — готовый текст для вывода. */
export function checkWorkshopEmbed(repoRoot) {
	const markerFile = markerPath(repoRoot);
	const current = workshopFingerprint(repoRoot);
	if (!fs.existsSync(markerFile)) {
		return {
			ok: false,
			message:
				`workshop-embed-guard: нет маркера ${path.relative(repoRoot, markerFile)}.\n` +
				'Соберите окно: scripts\\build-workshop.bat — сборка запишет отпечаток вшитого интерфейса.'
		};
	}
	const saved = JSON.parse(fs.readFileSync(markerFile, 'utf8'));
	if (saved.interfaceSha256 === current.sha256) {
		return {
			ok: true,
			message:
				`workshop-embed-guard: OK (вшитый интерфейс Мастерской ${saved.workshopVersion}, ` +
				`${current.files} файлов)`
		};
	}
	return {
		ok: false,
		message:
			`workshop-embed-guard: интерфейс Мастерской изменился после сборки ${saved.workshopVersion}.\n` +
			`  было: ${String(saved.interfaceSha256).slice(0, 12)}… (${saved.files} файлов)\n` +
			`  сейчас: ${current.sha256.slice(0, 12)}… (${current.files} файлов)\n` +
			'Пересоберите окно: scripts\\build-workshop.bat — он обновит ' +
			`${path.relative(repoRoot, markerFile)}.`
	};
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
	const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
	if (process.argv.includes('--write')) {
		const marker = writeMarker(repoRoot);
		console.log(
			`вшитый интерфейс Мастерской: отпечаток ${marker.interfaceSha256.slice(0, 12)}… ` +
				`(${marker.files} файлов) для ${marker.workshopVersion}`
		);
	} else {
		const warnOnly = process.argv.includes('--warn');
		const result = checkWorkshopEmbed(repoRoot);
		if (result.ok) {
			console.log(result.message);
		} else if (warnOnly) {
			console.warn(result.message);
			console.warn('workshop-embed-guard: это предупреждение, не отказ (рабочий прогон окон).');
		} else {
			console.error(result.message);
			process.exit(1);
		}
	}
}
