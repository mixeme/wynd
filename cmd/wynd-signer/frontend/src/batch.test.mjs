import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	batchRow,
	batchSummary,
	batchTargets,
	canStart,
	currentStep,
	mergeBatchItem,
	needsPassword
} from './batch.ts';

const release = (tag, { draft = true, signed = false } = {}) => ({
	product: 'desktop',
	name: 'Wynd Настольный',
	exe: 'wynd-desktop.exe',
	tag,
	version: tag.replace(/^[a-z]+-v/, ''),
	draft,
	signed
});

test('«Подписать всё» берёт черновики, опубликованные не трогает', () => {
	const list = [
		release('desktop-v0.5.2'),
		release('desktop-v0.5.1', { draft: false, signed: true }),
		release('workshop-v0.5.3')
	];
	assert.deepEqual(
		batchTargets(list).map((r) => r.tag),
		['desktop-v0.5.2', 'workshop-v0.5.3']
	);
	assert.deepEqual(batchTargets([]), []);
});

test('пароль нужен только когда есть что подписывать', () => {
	const unsigned = [release('desktop-v0.5.2')];
	const signed = [release('desktop-v0.5.2', { signed: true })];
	const mixed = [...unsigned, ...signed];
	assert.equal(needsPassword(unsigned), true);
	assert.equal(needsPassword(signed), false);
	assert.equal(needsPassword(mixed), true);
	assert.equal(needsPassword([]), false);
});

test('проход не начинается без пароля, если есть неподписанные', () => {
	const unsigned = [release('android-v0.1.13')];
	const signed = [release('android-v0.1.13', { signed: true })];
	assert.equal(canStart(unsigned, '', false), false);
	assert.equal(canStart(unsigned, 'пароль', false), true);
	// Уже подписанный черновик проверяется и публикуется без ключа.
	assert.equal(canStart(signed, '', false), true);
	// Пустой список и идущий проход — нельзя.
	assert.equal(canStart([], 'пароль', false), false);
	assert.equal(canStart(unsigned, 'пароль', true), false);
});

test('текущий этап — выполняющийся, иначе последний', () => {
	const steps = [
		{ title: 'Получаем сведения о выпуске', status: 'done' },
		{ title: 'Подписываем и проверяем подпись', status: 'running' },
		{ title: 'Загружаем подпись на GitHub', status: 'pending' }
	];
	assert.equal(currentStep(steps), 'Подписываем и проверяем подпись');
	assert.equal(
		currentStep([
			{ title: 'Проверяем контрольную сумму', status: 'done' },
			{ title: 'Проверяем происхождение сборки', status: 'done' }
		]),
		'Проверяем происхождение сборки'
	);
	assert.equal(currentStep([]), '');
});

// Три точки текущего этапа — по центру строки: обычное многоточие «…» стоит
// на базовой линии и читается ниже текста (та же правка, что в StepList
// 25.11.2026). Набор значков у экрана свой, поэтому проверяем именно его.
test('значок текущего этапа — средние точки, а не многоточие', () => {
	const row = batchRow(undefined, 'Проверяем контрольную сумму');
	assert.equal(row.mark, '···');
	assert.notEqual(row.mark, '…');
});

test('строка выпуска: ждёт, идёт, готово, отказ, пропуск', () => {
	assert.deepEqual(batchRow(undefined, ''), { mark: '·', dim: true, note: 'ждёт' });
	assert.deepEqual(batchRow(undefined, 'Проверяем контрольную сумму'), {
		mark: '···',
		tone: 'note',
		dim: false,
		note: 'Проверяем контрольную сумму'
	});
	// Отказ важнее «пропущен»: у него свой красный значок.
	assert.deepEqual(batchRow({ tag: 't', ok: false, message: 'Сумма не сходится' }, ''), {
		mark: '!',
		tone: 'block',
		dim: false,
		note: 'Сумма не сходится'
	});
	assert.deepEqual(batchRow({ tag: 't', ok: false, skipped: true, message: 'Пароль не подошёл' }, ''), {
		mark: '·',
		tone: 'note',
		dim: true,
		note: 'Пароль не подошёл'
	});
	assert.deepEqual(batchRow({ tag: 't', ok: true, signed: true, published: true }, ''), {
		mark: '✓',
		tone: 'ok',
		dim: false,
		note: 'подписан и опубликован'
	});
	assert.deepEqual(batchRow({ tag: 't', ok: true, signed: true, published: false }, ''), {
		mark: '✓',
		tone: 'ok',
		dim: false,
		note: 'подписан, остался черновиком'
	});
	// Уже подписанный черновик: подпись проверили, ключ не трогали.
	assert.deepEqual(batchRow({ tag: 't', ok: true, verified: true, published: true }, ''), {
		mark: '✓',
		tone: 'ok',
		dim: false,
		note: 'подпись проверена и опубликована'
	});
});

// Итог выпуска доходит во время прохода: строка тега встраивается в собранные
// итоги сразу после своего выпуска (замечание владельца 05.12.2026), а не
// после всех. Повторный итог того же тега заменяет прежний.
test('дошедший итог встраивается по тегу, остальные строки не трогаются', () => {
	const first = { tag: 'a', ok: true, signed: true, published: true };
	assert.deepEqual(mergeBatchItem([], first), [first]);
	const second = { tag: 'b', ok: false, message: 'Сумма не сходится' };
	assert.deepEqual(mergeBatchItem([first], second), [first, second]);
	const verified = { tag: 'a', ok: true, verified: true, published: true };
	assert.deepEqual(mergeBatchItem([first, second], verified), [second, verified]);
});

test('сводка считает готовые, опубликованные, отказы и пропуски', () => {
	const targets = [release('a'), release('b'), release('c')];
	assert.equal(batchSummary(targets, undefined), '');
	assert.equal(
		batchSummary(targets, {
			ok: true,
			items: [],
			signed: 2,
			verified: 0,
			published: 2,
			failed: 0,
			skipped: 0
		}),
		'Готово: 3 из 3 · опубликовано: 2.'
	);
	assert.equal(
		batchSummary(targets, {
			ok: true,
			items: [],
			signed: 1,
			verified: 0,
			published: 0,
			failed: 1,
			skipped: 1
		}),
		'Готово: 1 из 3 · не удалось: 1 · пропущено: 1.'
	);
});