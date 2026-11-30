/**
 * Предварительная загрузка оболочки service worker'ом.
 *
 * Раньше здесь был `cache.addAll(PRECACHE)`. Он не даёт ни хода загрузки,
 * ни внятной причины отказа: на мобильной сети один сбойный запрос из сотен
 * роняет всю установку, и в «Настройках» это выглядит как «ничего не
 * происходит». Здесь файлы кладутся по одному, с ограниченной
 * параллельностью: отказ по-прежнему не даёт установке пройти (иначе
 * офлайн-оболочка будет неполной), но каждый шаг виден и ошибка называет
 * файл.
 */

/** Запись precache: URL относительно области воркера. */
export interface PrecacheEntry {
	url: string;
	revision?: string | null;
}

/** Сколько файлов из скольких уже в кэше. */
export type PrecacheProgress = (done: number, total: number) => void;

/**
 * Кладёт записи в кэш и сообщает ход. Ошибка любого файла пробрасывается —
 * установка не завершается, как и с `addAll`.
 *
 * Параллельность ограничена: сотни одновременных запросов к одному origin
 * на телефоне мешают друг другу и сети, и воркеру.
 */
export async function precache(
	cache: Cache,
	entries: PrecacheEntry[],
	onProgress?: PrecacheProgress,
	concurrency = 6
): Promise<void> {
	const total = entries.length;
	let done = 0;
	onProgress?.(done, total);
	let next = 0;
	const worker = async (): Promise<void> => {
		for (;;) {
			const index = next++;
			if (index >= total) return;
			const entry = entries[index];
			try {
				await cache.add(entry.url);
			} catch (error) {
				// Имя файла — единственное, что объясняет сбой установки.
				throw new Error(`precache ${entry.url}: ${String(error)}`);
			}
			done++;
			onProgress?.(done, total);
		}
	};
	const workers = Math.max(1, Math.min(concurrency, total));
	await Promise.all(Array.from({ length: workers }, worker));
}
