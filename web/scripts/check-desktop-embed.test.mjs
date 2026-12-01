// Тесты сторожа пересборки Настольного. Работают на временном репозитории:
// настоящий маркер не трогается, состояния «свежо / устарело / маркера нет»
// проверяются отдельно.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkDesktopEmbed } from './check-desktop-embed.mjs';
import { interfaceFingerprint, markerPath, writeMarker } from './interface-fingerprint.mjs';

/** Собирает минимальный репозиторий: клиент, VERSION, ресурсы окна. */
function fixture() {
	const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wynd-embed-'));
	const webRoot = path.join(repoRoot, 'web');
	fs.mkdirSync(path.join(webRoot, 'src', 'ui'), { recursive: true });
	fs.mkdirSync(path.join(webRoot, 'static'), { recursive: true });
	fs.mkdirSync(path.join(repoRoot, 'cmd', 'wynd-desktop', 'build', 'windows'), { recursive: true });
	fs.writeFileSync(path.join(webRoot, 'src', 'ui', 'Screen.svelte'), '<p>экран</p>');
	fs.writeFileSync(path.join(webRoot, 'src', 'ui', 'Screen.test.ts'), 'тест');
	fs.writeFileSync(path.join(webRoot, 'static', 'icons.svg'), '<svg></svg>');
	fs.writeFileSync(path.join(webRoot, 'package.json'), '{"version":"0.63.0"}');
	fs.writeFileSync(path.join(repoRoot, 'VERSION'), '0.63.0\n');
	fs.writeFileSync(
		path.join(repoRoot, 'cmd', 'wynd-desktop', 'build', 'windows', 'info.json'),
		JSON.stringify({ product_version: '0.5.15' })
	);
	return {
		repoRoot,
		webRoot,
		dispose: () => fs.rmSync(repoRoot, { recursive: true, force: true })
	};
}

test('совпадает с последней сборкой — зелено', () => {
	const f = fixture();
	try {
		const written = writeMarker(f.repoRoot, { webRoot: f.webRoot });
		assert.equal(written.desktopVersion, '0.5.15');
		const result = checkDesktopEmbed({ webRoot: f.webRoot, repoRoot: f.repoRoot });
		assert.equal(result.ok, true);
		assert.match(result.message, /OK/);
	} finally {
		f.dispose();
	}
});

test('интерфейс изменился — красный с командой пересборки', () => {
	const f = fixture();
	try {
		writeMarker(f.repoRoot, { webRoot: f.webRoot });
		fs.writeFileSync(path.join(f.webRoot, 'src', 'ui', 'Screen.svelte'), '<p>новый экран</p>');
		const result = checkDesktopEmbed({ webRoot: f.webRoot, repoRoot: f.repoRoot });
		assert.equal(result.ok, false);
		assert.match(result.message, /интерфейс изменился/);
		assert.match(result.message, /build-desktop\.bat/);
	} finally {
		f.dispose();
	}
});

test('маркера нет — красный, а не тихое «всё хорошо»', () => {
	const f = fixture();
	try {
		const result = checkDesktopEmbed({ webRoot: f.webRoot, repoRoot: f.repoRoot });
		assert.equal(result.ok, false);
		assert.match(result.message, /нет маркера/);
	} finally {
		f.dispose();
	}
});

test('смена VERSION тоже стареет вшитый интерфейс', () => {
	const f = fixture();
	try {
		writeMarker(f.repoRoot, { webRoot: f.webRoot });
		fs.writeFileSync(path.join(f.repoRoot, 'VERSION'), '0.64.0\n');
		const result = checkDesktopEmbed({ webRoot: f.webRoot, repoRoot: f.repoRoot });
		assert.equal(result.ok, false);
	} finally {
		f.dispose();
	}
});

test('правка теста интерфейса exe не стареет', () => {
	const f = fixture();
	try {
		writeMarker(f.repoRoot, { webRoot: f.webRoot });
		fs.writeFileSync(path.join(f.webRoot, 'src', 'ui', 'Screen.test.ts'), 'другой тест');
		const result = checkDesktopEmbed({ webRoot: f.webRoot, repoRoot: f.repoRoot });
		assert.equal(result.ok, true);
	} finally {
		f.dispose();
	}
});

test('отпечаток считается по содержимому, а не по датам', () => {
	const f = fixture();
	try {
		const first = interfaceFingerprint(f.webRoot);
		const second = interfaceFingerprint(f.webRoot);
		assert.equal(first.sha256, second.sha256);
		// Screen.svelte, icons.svg, package.json, ../VERSION; тест исключён.
		assert.equal(first.files, 4);
		assert.ok(fs.existsSync(markerPath(f.repoRoot)) === false);
	} finally {
		f.dispose();
	}
});

// git с core.autocrlf=true отдаёт один и тот же файл то с CRLF, то с LF:
// отпечаток не должен от этого стареть (01.12 сторож покраснел на
// неизменённом дереве после обычного git checkout).
test('CRLF и LF одного текста дают одинаковый отпечаток', () => {
	const f = fixture();
	try {
		const file = path.join(f.webRoot, 'src', 'ui', 'Screen.svelte');
		fs.writeFileSync(file, '<p>экран</p>\n<span>строка</span>\n');
		const lf = interfaceFingerprint(f.webRoot);
		fs.writeFileSync(file, '<p>экран</p>\r\n<span>строка</span>\r\n');
		const crlf = interfaceFingerprint(f.webRoot);
		assert.equal(lf.sha256, crlf.sha256);
	} finally {
		f.dispose();
	}
});
