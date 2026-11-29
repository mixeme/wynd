import { describe, expect, it } from 'vitest';
import { joinPath } from './path';

// C168: путь сохранения архива в Мастерской — с разделителем системы, а не
// всегда «\»: на Linux путь «/home/mix\файл.zip» не писался.
describe('joinPath', () => {
	it('Linux: прямой слэш', () => {
		expect(joinPath('/home/mix/arch-out', 'a.zip')).toBe('/home/mix/arch-out/a.zip');
	});
	it('Windows: обратный слэш', () => {
		expect(joinPath('C:\\Users\\mix\\arch', 'a.zip')).toBe('C:\\Users\\mix\\arch\\a.zip');
	});
	it('каталог уже с разделителем в конце', () => {
		expect(joinPath('/home/mix/', 'a.zip')).toBe('/home/mix/a.zip');
		expect(joinPath('C:\\mix\\', 'a.zip')).toBe('C:\\mix\\a.zip');
	});
	it('пустой каталог — только имя', () => {
		expect(joinPath('', 'a.zip')).toBe('a.zip');
	});
});
