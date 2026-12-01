// Отпечаток интерфейса клиента, который вшивается в Настольное окно.
//
// Зачем: серверные выпуски обновляют только сервер, а страницы внутри exe
// замораживаются в момент сборки окна. Из-за этого окно 0.5.14 показывало
// «Что нового» на 0.59 при выпущенных 0.62/0.63. Сторож
// (check-desktop-embed.mjs) сравнивает текущий интерфейс с тем, что был при
// последней сборке Настольного, и не даёт воротам пройти, пока окно не
// пересобрано.
//
// Что входит в отпечаток: всё, что влияет на страницы и подвал интерфейса —
// исходники и статика клиента, конфиг сборки, версия сервера (она печатается
// в подвале настроек). Тесты интерфейса не входят: в сборку они не попадают.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Каталоги клиента, которые попадают в сборку. */
const DIR_INPUTS = ['src', 'static'];
/** Отдельные файлы клиента, влияющие на сборку и подвал. */
const FILE_INPUTS = ['vite.config.ts', 'package.json'];
/** Тесты и служебные снимки в сборку не идут — их правка не стареет exe. */
const SKIP = /(^|[\\/])[^\\/]+\.(test|spec)\.[^\\/]+$/;

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** Все файлы интерфейса относительно корня web, отсортированные по пути. */
export function interfaceInputs(webRoot) {
	const files = [];
	for (const dir of DIR_INPUTS) {
		walk(path.join(webRoot, dir), dir, files);
	}
	for (const file of FILE_INPUTS) {
		const abs = path.join(webRoot, file);
		if (fs.existsSync(abs)) files.push({ rel: file, abs });
	}
	// Версия сервера печатается в подвале интерфейса: выпуск сервера тоже
	// меняет то, что видно в окне, поэтому он входит в отпечаток.
	const version = path.join(webRoot, '..', 'VERSION');
	if (fs.existsSync(version)) files.push({ rel: '../VERSION', abs: version });
	files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
	return files;
}

function walk(dir, relDir, out) {
	if (!fs.existsSync(dir)) return;
	for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
		const rel = `${relDir}/${ent.name}`;
		const abs = path.join(dir, ent.name);
		if (ent.isDirectory()) {
			walk(abs, rel, out);
		} else if (ent.isFile() && !SKIP.test(rel)) {
			out.push({ rel, abs });
		}
	}
}

/** Текстовые файлы интерфейса: переводы строк в них не значат ничего. */
const TEXT_FILE = /\.(ts|js|mjs|cjs|svelte|css|json|md|txt|html|svg|ya?ml|map)$/i;

/**
 * Хеш содержимого. В тексте переводы строк нормализуются: git с
 * `core.autocrlf=true` отдаёт один и тот же файл то с CRLF, то с LF, и
 * отпечаток иначе ложно старел бы после обычного `git checkout` (проверено
 * 01.12: сторож покраснел на неизменённом дереве).
 */
function contentHash(abs) {
	const buf = fs.readFileSync(abs);
	if (!TEXT_FILE.test(abs)) return sha256(buf);
	return sha256(Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'), 'utf8'));
}

/** Отпечаток: sha256 по строкам «путь + хеш содержимого», в порядке путей. */
export function interfaceFingerprint(webRoot) {
	const hash = createHash('sha256');
	const files = interfaceInputs(webRoot);
	for (const file of files) {
		hash.update(file.rel);
		hash.update('\0');
		hash.update(contentHash(file.abs));
		hash.update('\n');
	}
	return { sha256: hash.digest('hex'), files: files.length };
}

/** Версия Настольного из ресурсов exe — её пишет та же сборка. */
export function desktopVersion(repoRoot) {
	const info = path.join(repoRoot, 'cmd', 'wynd-desktop', 'build', 'windows', 'info.json');
	const data = JSON.parse(fs.readFileSync(info, 'utf8'));
	// Формат wails3: версия в блоке fixed, а не в корне файла.
	return data.fixed?.product_version ?? data.product_version;
}

/** Путь маркера: файл рядом с версией окна, в репозитории. */
export function markerPath(repoRoot) {
	return path.join(repoRoot, 'cmd', 'wynd-desktop', 'embedded-interface.json');
}

/** Запись маркера после успешной сборки окна. */
export function writeMarker(repoRoot, { webRoot = path.join(repoRoot, 'web') } = {}) {
	const { sha256: value, files } = interfaceFingerprint(webRoot);
	const marker = {
		desktopVersion: desktopVersion(repoRoot),
		interfaceSha256: value,
		files,
		builtAt: new Date().toISOString().slice(0, 10)
	};
	fs.writeFileSync(markerPath(repoRoot), `${JSON.stringify(marker, null, '\t')}\n`);
	return marker;
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
	const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
	const repoRoot = path.resolve(webRoot, '..');
	if (process.argv.includes('--write')) {
		const marker = writeMarker(repoRoot, { webRoot });
		console.log(
			`вшитый интерфейс: отпечаток ${marker.interfaceSha256.slice(0, 12)}… ` +
				`(${marker.files} файлов) для Настольного ${marker.desktopVersion}`
		);
	} else {
		const { sha256: value, files } = interfaceFingerprint(webRoot);
		console.log(`${value} (${files} файлов)`);
	}
}
