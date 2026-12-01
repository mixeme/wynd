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
 * Скачивает адрес кэша начисто, без пометки redirected.
 *
 * Сервер может ответить редиректом и на адрес кэша (FileServer отвечает
 * 301 «Location: ./» на прямой запрос к /index.html). Ответ, проведённый
 * через редирект, помечен `redirected`, и отдавать его навигации нельзя по
 * стандарту Fetch: Safari и Chromium показывают страницу ошибки вместо
 * приложения (C201). Конечный адрес качаем отдельным запросом — у такого
 * ответа пометки нет; ответ с пометкой наружу не выходит, чтобы его
 * не положили в кэш по ошибке.
 */
export async function fetchClean(url: string): Promise<Response> {
	let response = await fetch(url);
	if (response.redirected) {
		// response.url — конечный адрес после всех переходов: отдельный
		// запрос к нему редиректов уже не встречает.
		response = await fetch(new Request(response.url, { cache: 'reload' }));
		if (response.redirected) {
			throw new Error(`redirect loop → ${response.url}`);
		}
	}
	return response;
}

/**
 * Кладёт одну запись в кэш: ключ — адрес из манифеста, содержимое —
 * начисто скачанный ответ. Не-2xx — ошибка, как у cache.add:
 * установка не проходит.
 */
export async function cacheEntry(cache: Cache, entry: PrecacheEntry): Promise<void> {
	const response = await fetchClean(entry.url);
	if (!response.ok) {
		throw new Error(`HTTP ${response.status}`);
	}
	await cache.put(entry.url, response);
}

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
				await cacheEntry(cache, entry);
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
