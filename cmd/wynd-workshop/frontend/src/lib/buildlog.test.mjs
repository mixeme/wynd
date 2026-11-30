import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// esbuild — своя зависимость Мастерской (раньше приходил из дерева web).
const require = createRequire(new URL('../../package.json', import.meta.url));
const { build } = require('esbuild');
const libDir = fileURLToPath(new URL('./', import.meta.url));

const bundled = await build({
	stdin: { contents: 'export * from "./buildlog";', resolveDir: libDir },
	bundle: true,
	format: 'esm',
	write: false
});
const { logChunkBytes, logTail, nextLogChunk } = await import(
	'data:text/javascript;base64,' + Buffer.from(bundled.outputFiles[0].text).toString('base64')
);

test('первый запрос — только размер журнала', () => {
	assert.deepEqual(nextLogChunk(-1), { offset: 0, limit: 0 });
});

test('шаги спуска укладываются в журнал без перекрытий', () => {
	// Полный спуск для журнала из живого прогона C71 (wynd2, 2026-11-22):
	// total = 2 113 510, хвост потока 256 КБ → start = 1 851 366.
	const total = 2113510;
	let start = total - logChunkBytes;
	const ranges = [];
	while (start > 0) {
		const { offset, limit } = nextLogChunk(start);
		ranges.push([offset, offset + limit]);
		start = offset;
	}
	// Диапазоны идут вплотную и не пересекаются: конец каждого — начало
	// предыдущего; последний закрывается ровно на нуле.
	for (let i = 1; i < ranges.length; i++) {
		assert.equal(ranges[i][1], ranges[i - 1][0], `шаг ${i} перекрывает предыдущий`);
	}
	assert.equal(ranges[ranges.length - 1][0], 0);
	// Вместе с хвостом покрывают файл целиком.
	assert.equal(ranges[0][1], total - logChunkBytes);
});

test('последний шаг берёт остаток, а не полные 256 КБ от нуля', () => {
	// Дефект из живого прогона: при start = 63 481 прежний код просил
	// [0, 262 144) и дублировал 198 663 байт уже собранного начала.
	assert.deepEqual(nextLogChunk(63481), { offset: 0, limit: 63481 });
});

test('выровненный на порцию start даёт полный шаг без перекрытия', () => {
	assert.deepEqual(nextLogChunk(262144), { offset: 0, limit: 262144 });
});

test('малый журнал: порция не выходит за начало показанного', () => {
	// Хвост меньше порции (сборка выдала меньше 256 КБ): start мал.
	assert.deepEqual(nextLogChunk(1200), { offset: 0, limit: 1200 });
});

test('хвост без команды и пометки: стык с порциями не сдвигается', () => {
	// C195, живой прогон на wynd3 30.11: в длину хвоста попадала строка
	// «$ bash -c …», которой в журнале сервера нет; стык уезжал на её длину
	// и терял строку 2788.
	const marker = '… (начало вывода не сохранено';
	const tail = 'C71 synthetic build line 02788: x\nC71 synthetic build line 02789: x';
	const got = logTail(
		[
			{
				command: "bash -c 'set -e … docker build --progress=plain …'",
				output: marker + '; показаны последние 256 КБ)\n' + tail
			}
		],
		marker
	);
	assert.equal(got, tail);
	assert.equal(Buffer.byteLength(got, 'utf8'), Buffer.byteLength(tail, 'utf8'));
});

test('хвост берёт только вывод сборки', () => {
	const marker = '… (начало вывода не сохранено';
	const got = logTail(
		[
			{ command: 'docker image inspect', output: 'не журнал сборки' },
			{ command: 'bash -c docker build', output: 'вывод сборки' }
		],
		marker
	);
	assert.equal(got, 'вывод сборки');
});
