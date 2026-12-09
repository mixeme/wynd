// Подъём версии серверного выпуска: шесть файлов номера, блок CHANGELOG и
// запись «Что нового» — одним прогоном вместо ручной правки восьми мест.
//
// Зачем: при релизе 0.64.0 правка шла вручную и заняла заметную часть
// времени; однотипные замены к тому же легко сделать не в том файле или
// забыть вторую версию в package-lock. Скрипт ничего не додумывает: каждый
// шаг сверяет текущее содержимое и падает до записи, если дерево не то,
// что ожидалось (см. release-bump.test.mjs).
//
// Использование:
//   node scripts/release-bump.mjs 0.65.0 --news "Строка для людей"
//   node scripts/release-bump.mjs 0.65.0 --news "Строка 1" --news "Строка 2"
//   node scripts/release-bump.mjs 0.65.0 --dry-run        # только показать
//
// Что меняется:
//   VERSION, internal/version/version.go, web/package.json,
//   web/package-lock.json (две версии у wynd-web), info.version в двух
//   openapi-спеках, заголовок и блок Unreleased в docs/CHANGELOG.md,
//   запись NEWS в web/src/lib/news/notes.ts (по --news или уже готовая).
//
// Что не меняется: раздел «Оператору» в CHANGELOG (пишется руками, если есть
// что сказать оператору), cmd/wynd-desktop/whatsnew.md — версия окна
// поднимается отдельно, когда выпускается окно.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Путь к файлу относительно корня репозитория. */
const rel = (repoRoot, file) => path.relative(repoRoot, file).replaceAll('\\', '/');

/**
 * Поднимает версию. Возвращает { files, warnings, plan } — plan для dry-run,
 * files — записанные файлы. Бросает Error с русским текстом, если дерево
 * не соответствует ожиданиям; в этом случае ничего не записано.
 */
export function releaseBump({ repoRoot, version, news = [], date, dryRun = false }) {
	if (!/^\d+\.\d+\.\d+$/.test(version)) {
		throw new Error(`версия «${version}» не похожа на X.Y.Z`);
	}
	const warnings = [];
	const edits = []; // { rel, apply(content) -> content }

	const read = (file) => {
		const abs = path.join(repoRoot, file);
		if (!fs.existsSync(abs)) throw new Error(`${file}: файла нет`);
		return fs.readFileSync(abs, 'utf8');
	};

	// --- VERSION: целиком текущий номер.
	const versionFile = read('VERSION');
	const old = versionFile.trim();
	if (old === version) throw new Error(`версия уже ${version} — поднимать нечего`);
	if (!/^\d+\.\d+\.\d+$/.test(old)) throw new Error(`VERSION: «${old}» не похоже на X.Y.Z`);
	edits.push({ rel: 'VERSION', apply: () => versionFile.replace(old, version) });

	// --- Ожидаемые вхождения старого номера: если их больше или меньше,
	// чем известно скрипту, файл изменился незнакомым способом — лучше
	// упасть, чем заменить не то.
	const replaceExact = (file, search, expected) => {
		const content = read(file);
		const count = content.split(search).length - 1;
		if (count !== expected) {
			throw new Error(
				`${file}: ожидалось ${expected} вхождений «${search}», найдено ${count} — ` +
					'файл изменился не так, как ожидал скрипт; правьте руками'
			);
		}
		edits.push({ rel: file, apply: () => content.replaceAll(search, search.replace(old, version)) });
	};

	replaceExact('internal/version/version.go', `const Number = "${old}"`, 1);
	replaceExact('web/package.json', `"version": "${old}"`, 1);

	// package-lock: версия ровно дважды — у корня и у packages[""], обе
	// рядом с именем пакета; версии зависимостей не трогаем.
	{
		const file = 'web/package-lock.json';
		const content = read(file);
		const pattern = /"name": "wynd-web",(\s*)"version": "([^"]+)"/g;
		const found = [...content.matchAll(pattern)];
		if (found.length !== 2 || found.some((m) => m[2] !== old)) {
			throw new Error(
				`${file}: ожидалось две версии wynd-web «${old}», найдено ` +
					`${found.length} (версии: ${found.map((m) => m[2]).join(', ') || 'нет'}) — ` +
					'правьте руками'
			);
		}
		edits.push({
			rel: file,
			apply: () =>
				content.replace(/("name": "wynd-web",(\s*)"version": ")[^"]+(")/g, (_, head, ws, tail) =>
					head.replace(ws, ws) + version + tail
				)
		});
	}

	// --- openapi: info.version — строка с двумя отступными пробелами.
	for (const file of ['internal/api/openapi-admin.yaml', 'internal/api/openapi-participant.yaml']) {
		const content = read(file);
		// Рабочая копия может быть CRLF (core.autocrlf=true): сравниваем по
		// логическим строкам без \r.
		const line = `  version: ${old}`;
		const count = content
			.split('\n')
			.filter((l) => l.replace(/\r$/, '') === line).length;
		if (count !== 1) {
			throw new Error(
				`${file}: ожидалась одна строка «${line}», найдено ${count} — правьте руками`
			);
		}
		edits.push({
			rel: file,
			apply: () => content.replace(line, `  version: ${version}`)
		});
	}

	// --- NEWS: верхняя запись обязана совпадать с новой минорной версией
	// (сторож notes.test.ts), поэтому либо она уже готова, либо даём строки.
	const minor = version.split('.').slice(0, 2).join('.');
	const newsFile = 'web/src/lib/news/notes.ts';
	const newsContent = read(newsFile);
	const marker = 'export const NEWS: NewsEntry[] = [';
	const markerIdx = newsContent.indexOf(marker);
	if (markerIdx < 0) throw new Error(`${newsFile}: не нашёл «${marker}» — правьте руками`);
	const topMatch = newsContent.slice(markerIdx).match(/version: '([^']+)'/);
	const top = topMatch?.[1];
	if (top === minor) {
		if (news.length > 0) {
			throw new Error(`${newsFile}: запись ${minor} уже есть — уберите --news или исправьте руками`);
		}
	} else if (news.length === 0) {
		throw new Error(
			`${newsFile}: верхняя запись «${top}», а нужна «${minor}». ` +
				`Добавьте строку --news "…" (простыми словами, для людей) или впишите запись руками.`
		);
	} else {
		const day = date ?? todayLocal();
		if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`--date «${day}» не похоже на ГГГГ-ММ-ДД`);
		const items = news.map((text) => `\t\t\t'${escapeSingle(text)}'`).join(',\n');
		const entry =
			`\n\t{\n\t\tversion: '${minor}',\n\t\tdate: '${day}',\n\t\titems: [\n${items}\n\t\t]\n\t},`;
		edits.push({
			rel: newsFile,
			apply: () => newsContent.replace(marker, marker + entry)
		});
	}

	// --- CHANGELOG: заголовок «Текущая версия» и перенос Unreleased в блок
	// новой версии с датой. Блок «Оператору» и продуктовые блоки не трогаем.
	const changelogFile = 'docs/CHANGELOG.md';
	const changelog = read(changelogFile);
	const header = `Текущая версия: **${old}**`;
	if (changelog.split(header).length - 1 !== 1) {
		throw new Error(`${changelogFile}: не нашёл ровно одну «${header}» — правьте руками`);
	}
	{
		const unrel = '## [Unreleased]';
		const at = changelog.indexOf(unrel);
		if (at < 0) throw new Error(`${changelogFile}: нет секции «${unrel}» — правьте руками`);
		const contentStart = at + unrel.length;
		const next = changelog.indexOf('\n## [', contentStart);
		if (next < 0) throw new Error(`${changelogFile}: после Unreleased нет следующего блока — правьте руками`);
		const inner = changelog.slice(contentStart, next);
		if (inner.trim() === '') {
			warnings.push(`${changelogFile}: Unreleased пуст — блок ${version} создан пустым`);
		}
		const day = date ?? todayLocal();
		if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`--date «${day}» не похоже на ГГГГ-ММ-ДД`);
		const eol = changelog.includes('\r\n') ? '\r\n' : '\n';
		edits.push({
			rel: changelogFile,
			apply: () => {
				const withHeader = changelog.replace(header, `Текущая версия: **${version}**`);
				const head = withHeader.slice(0, contentStart);
				const tail = withHeader.slice(next);
				return head + `${eol}${eol}## [${version}] — ${day}` + inner + tail;
			}
		});
	}

	// --- Всё сверено; пишем (или показываем при dry-run).
	const plan = [];
	for (const edit of edits) {
		const before = read(edit.rel);
		const after = edit.apply();
		if (after === before) throw new Error(`${edit.rel}: замена ничего не изменила — правьте руками`);
		plan.push(edit.rel);
		if (!dryRun) fs.writeFileSync(path.join(repoRoot, edit.rel), after);
	}
	return { files: plan, warnings, plan };
}

/** Экранирование для строкового литерала в одинарных кавычках (notes.ts). */
function escapeSingle(text) {
	return text.replaceAll('\\', '\\\\').replaceAll("'", "\\'");
}

/** Сегодняшняя дата локального пояса, ГГГГ-ММ-ДД. */
function todayLocal() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function parseArgs(argv) {
	const positional = [];
	const news = [];
	let date;
	let dryRun = false;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === '--news') {
			const value = argv[++i];
			if (value === undefined) throw new Error('--news требует текст после себя');
			news.push(value);
		} else if (arg === '--date') {
			date = argv[++i];
			if (date === undefined) throw new Error('--date требует дату после себя');
		} else if (arg === '--dry-run') {
			dryRun = true;
		} else if (arg.startsWith('--')) {
			throw new Error(`неизвестный флаг ${arg}`);
		} else {
			positional.push(arg);
		}
	}
	if (positional.length !== 1) {
		throw new Error('ожидается один аргумент — новая версия: node scripts/release-bump.mjs 0.65.0 --news "…"');
	}
	return { version: positional[0], news, date, dryRun };
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
	try {
		const { version, news, date, dryRun } = parseArgs(process.argv.slice(2));
		const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
		const { files, warnings } = releaseBump({ repoRoot, version, news, date, dryRun });
		console.log(`release-bump: ${dryRun ? 'запланировано' : 'записано'} — ${files.length} файлов`);
		for (const file of files) console.log(`  ${file}`);
		for (const warning of warnings) console.log(`внимание: ${warning}`);
		if (!dryRun) {
			console.log('\nДальше:');
			console.log('  1. scripts\\build-desktop.bat — версия вошла в отпечаток вшитого интерфейса');
			console.log('  2. git add <файлы выше> && git commit -m "Версия X.Y.Z: …"');
			console.log('  3. git push origin main — образ CI строится параллельно с воротами');
			console.log('  4. scripts\\test.bat — ворота на этом же дереве, до тега');
			console.log('  5. git tag vX.Y.Z && git push origin main vX.Y.Z');
			console.log('  6. деплой, протокол — docs/testing/release-protocol-template.md');
		}
	} catch (error) {
		console.error(`release-bump: ${error.message}`);
		process.exit(1);
	}
}
