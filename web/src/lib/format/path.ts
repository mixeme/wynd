// joinPath — склеить каталог и имя с тем разделителем, что уже в каталоге.
// Окна работают и на Windows, и на Linux (Мастерская): жёсткий «\» на Linux
// давал путь «/home/mix\файл.zip», и сохранение по умолчанию падало (C168).
export function joinPath(dir: string, name: string): string {
	if (!dir) return name;
	const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
	return dir.endsWith(sep) ? dir + name : dir + sep + name;
}
