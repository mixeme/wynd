import { sha256 as nobleSha256 } from '@noble/hashes/sha2.js';

/**
 * SHA-256 файла для завершения загрузки (`POST /uploads/{id}/complete`).
 *
 * `crypto.subtle` есть только в secure context. Локальный запуск, открытый с
 * телефона по `http://192.168.…`, его не имеет, и без запасного пути ни одна
 * фотография не уходила. Запасной путь медленнее и нужен только там.
 *
 * Крупные файлы считаются потоком: `createSha256` обновляется теми же
 * порциями, что уходят на сервер (C119). Один `crypto.subtle.digest` на
 * 94 МБ в WebView дал неверный SHA при верных отправленных байтах.
 */
const SMALL_DIGEST_LIMIT = 8 * 1024 * 1024;

export async function sha256Hex(data: ArrayBuffer): Promise<string> {
	const subtle = typeof crypto !== 'undefined' ? crypto.subtle : undefined;
	if (subtle && data.byteLength <= SMALL_DIGEST_LIMIT) {
		const hash = new Uint8Array(await subtle.digest('SHA-256', data));
		return hex(hash);
	}
	const stream = createSha256();
	stream.update(new Uint8Array(data));
	return stream.hex();
}

/** Потоковый SHA-256: `update` можно звать кусками, `hex` — один раз в конце. */
export interface Sha256Stream {
	update(data: ArrayBuffer | Uint8Array): void;
	digest(): Uint8Array;
	hex(): string;
}

export function createSha256(): Sha256Stream {
	const hash = nobleSha256.create();
	return {
		update(data) {
			hash.update(data instanceof Uint8Array ? data : new Uint8Array(data));
		},
		digest: () => hash.digest(),
		hex: () => hex(hash.digest())
	};
}

/** Потоковый SHA-256 без `crypto.subtle` — обёртка над `@noble/hashes`. */
export function sha256(data: Uint8Array): Uint8Array {
	const stream = createSha256();
	stream.update(data);
	return stream.digest();
}

function hex(hash: Uint8Array): string {
	return [...hash].map((b) => b.toString(16).padStart(2, '0')).join('');
}
