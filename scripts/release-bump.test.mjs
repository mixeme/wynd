// Тесты скрипта подъёма версии. Работают на временном дереве: настоящие
// файлы репозитория не трогаются, каждая проверка получает свой стенд.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { releaseBump } from './release-bump.mjs';

/** Собирает минимальное дерево репозитория с текущей версией 0.64.0. */
function fixture() {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wynd-bump-'));
	const write = (rel, content) => {
		const abs = path.join(root, rel);
		fs.mkdirSync(path.dirname(abs), { recursive: true });
		fs.writeFileSync(abs, content);
	};
	write('VERSION', '0.64.0\n');
	write('internal/version/version.go', 'const Number = "0.64.0"\n');
	write('web/package.json', '{\n\t"name": "wynd-web",\n\t"version": "0.64.0"\n}\n');
	write(
		'web/package-lock.json',
		'{\n\t"name": "wynd-web",\n\t"version": "0.64.0",\n' +
			'\t"packages": {\n\t\t"": {\n\t\t\t"name": "wynd-web",\n\t\t\t"version": "0.64.0",\n' +
			'\t\t\t"dependencies": { "left-pad": "1.3.0" }\n\t\t}\n\t}\n}\n'
	);
	write('internal/api/openapi-admin.yaml', 'openapi: 3.1.0\ninfo:\n  title: Admin\n  version: 0.64.0\n');
	write('internal/api/openapi-participant.yaml', 'openapi: 3.1.0\ninfo:\n  title: Participant\n  version: 0.64.0\n');
	write(
		'web/src/lib/news/notes.ts',
		"export const NEWS: NewsEntry[] = [\n\t{\n\t\tversion: '0.64',\n\t\tdate: '2026-12-01',\n" +
			'\t\titems: [\n\t\t\t\'старая строка\'\n\t\t]\n\t}\n];\n'
	);
	write(
		'docs/CHANGELOG.md',
		'# Изменения\n\nТекущая версия: **0.64.0**\n\n## [Unreleased]\n\n### Исправлено\n\n- Накопленная правка.\n\n' +
			'## [0.64.0] — 2026-12-01\n\n### Добавлено\n\n- Прошлый выпуск.\n'
	);
	return {
		root,
		read: (rel) => fs.readFileSync(path.join(root, rel), 'utf8'),
		dispose: () => fs.rmSync(root, { recursive: true, force: true })
	};
}

test('поднимает все шесть файлов, CHANGELOG и NEWS одним прогоном', () => {
	const f = fixture();
	try {
		const { files, warnings } = releaseBump({
			repoRoot: f.root,
			version: '0.65.0',
			news: ['Новая строка для людей.'],
			date: '2026-12-05'
		});
		assert.equal(warnings.length, 0);
		assert.deepEqual(files.sort(), [
			'CHANGELOG.md'.replace('CHANGELOG.md', 'docs/CHANGELOG.md'),
			'internal/api/openapi-admin.yaml',
			'internal/api/openapi-participant.yaml',
			'internal/version/version.go',
			'VERSION',
			'web/package-lock.json',
			'web/package.json',
			'web/src/lib/news/notes.ts'
		].sort());

		assert.equal(f.read('VERSION'), '0.65.0\n');
		assert.match(f.read('internal/version/version.go'), /const Number = "0.65\.0"/);
		assert.match(f.read('web/package.json'), /"version": "0\.65\.0"/);
		// Обе версии package-lock подняты, версия зависимости не тронута.
		const lock = f.read('web/package-lock.json');
		assert.equal(lock.split('"version": "0.65.0"').length - 1, 2);
		assert.match(lock, /"left-pad": "1\.3\.0"/);
		assert.match(f.read('internal/api/openapi-admin.yaml'), /version: 0\.65\.0/);
		assert.match(f.read('internal/api/openapi-participant.yaml'), /version: 0\.65\.0/);

		// NEWS: новая запись сверху, старая осталась.
		const news = f.read('web/src/lib/news/notes.ts');
		assert.ok(news.indexOf("version: '0.65'") < news.indexOf("version: '0.64'"));
		assert.match(news, /date: '2026-12-05'/);
		assert.match(news, /'Новая строка для людей\.'/);
		assert.match(news, /'старая строка'/);

		// CHANGELOG: заголовок обновлён, Unreleased переехал в блок 0.65.0.
		const changelog = f.read('docs/CHANGELOG.md');
		assert.match(changelog, /Текущая версия: \*\*0\.65\.0\*\*/);
		assert.ok(changelog.indexOf('## [Unreleased]') < changelog.indexOf('## [0.65.0] — 2026-12-05'));
		assert.ok(changelog.indexOf('## [0.65.0] — 2026-12-05') < changelog.indexOf('- Накопленная правка.'));
		assert.ok(changelog.indexOf('- Накопленная правка.') < changelog.indexOf('## [0.64.0]'));
		// Unreleased остался пустым перед новым блоком.
		assert.match(changelog, /## \[Unreleased\]\n\n## \[0\.65\.0\]/);
	} finally {
		f.dispose();
	}
});

test('dry-run ничего не записывает', () => {
	const f = fixture();
	try {
		const { files } = releaseBump({ repoRoot: f.root, version: '0.65.0', news: ['x'], dryRun: true });
		assert.equal(files.length, 8);
		assert.equal(f.read('VERSION'), '0.64.0\n');
		assert.match(f.read('docs/CHANGELOG.md'), /Текущая версия: \*\*0\.64\.0\*\*/);
	} finally {
		f.dispose();
	}
});

test('падает без --news, когда верхняя запись не совпала с новой минорной', () => {
	const f = fixture();
	try {
		assert.throws(
			() => releaseBump({ repoRoot: f.root, version: '0.65.0' }),
			/нужна «0\.65»/
		);
		// До записи дело не дошло.
		assert.equal(f.read('VERSION'), '0.64.0\n');
	} finally {
		f.dispose();
	}
});

test('падает, если версия уже поднята', () => {
	const f = fixture();
	try {
		assert.throws(() => releaseBump({ repoRoot: f.root, version: '0.64.0', news: ['x'] }), /уже 0\.64\.0/);
	} finally {
		f.dispose();
	}
});

test('падает на не-версии', () => {
	const f = fixture();
	try {
		assert.throws(() => releaseBump({ repoRoot: f.root, version: '0.65', news: ['x'] }), /X\.Y\.Z/);
	} finally {
		f.dispose();
	}
});

test('падает, когда в package-lock меньше двух версий wynd-web', () => {
	const f = fixture();
	try {
		fs.writeFileSync(
			path.join(f.root, 'web/package-lock.json'),
			'{\n\t"name": "wynd-web",\n\t"version": "0.64.0"\n}\n'
		);
		assert.throws(() => releaseBump({ repoRoot: f.root, version: '0.65.0', news: ['x'] }), /package-lock/);
		assert.equal(f.read('VERSION'), '0.64.0\n');
	} finally {
		f.dispose();
	}
});

test('падает, когда запись NEWS уже есть, а --news передан', () => {
	const f = fixture();
	try {
		fs.writeFileSync(
			path.join(f.root, 'web/src/lib/news/notes.ts'),
			"export const NEWS: NewsEntry[] = [\n\t{\n\t\tversion: '0.65',\n\t\tdate: '2026-12-01',\n" +
				'\t\titems: [\n\t\t\t\'строка\'\n\t\t]\n\t}\n];\n'
		);
		assert.throws(() => releaseBump({ repoRoot: f.root, version: '0.65.0', news: ['x'] }), /уже есть/);
	} finally {
		f.dispose();
	}
});

test('запись без --news проходит, когда верхняя запись уже новая', () => {
	const f = fixture();
	try {
		fs.writeFileSync(
			path.join(f.root, 'web/src/lib/news/notes.ts'),
			"export const NEWS: NewsEntry[] = [\n\t{\n\t\tversion: '0.65',\n\t\tdate: '2026-12-01',\n" +
				'\t\titems: [\n\t\t\t\'строка\'\n\t\t]\n\t}\n];\n'
		);
		const { files } = releaseBump({ repoRoot: f.root, version: '0.65.0', date: '2026-12-05' });
		assert.ok(files.includes('VERSION'));
		assert.equal(files.includes('web/src/lib/news/notes.ts'), false);
		assert.equal(f.read('VERSION'), '0.65.0\n');
	} finally {
		f.dispose();
	}
});
