import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	forgetPassword,
	rememberedPassword,
	rememberPassword
} from './session-password.ts';

// Проверки идут в одном процессе и делят состояние модуля: каждая начинается
// с чистого листа, как только что открытое окно.
test('в новом окне пароля ещё нет', () => {
	forgetPassword();
	assert.equal(rememberedPassword(), '');
});

test('подпись запоминает пароль до конца сессии окна', () => {
	forgetPassword();
	rememberPassword('пароль-ключа-1');
	assert.equal(rememberedPassword(), 'пароль-ключа-1');
	// Повторный проход берёт то же значение — ввода не требуется.
	assert.equal(rememberedPassword(), 'пароль-ключа-1');
});

test('новая подпись заменяет запомненный пароль', () => {
	forgetPassword();
	rememberPassword('старый');
	rememberPassword('новый');
	assert.equal(rememberedPassword(), 'новый');
});

test('закрытие окна забывает пароль', () => {
	rememberPassword('пароль');
	forgetPassword();
	assert.equal(rememberedPassword(), '');
});
