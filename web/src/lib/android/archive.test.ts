import { beforeEach, describe, expect, it, vi } from 'vitest';

interface Port {
	postMessage(message: string): void;
	onmessage: ((event: { data: string }) => void) | null;
}

function fake(reply: (request: Record<string, unknown>) => Record<string, unknown>): {
	port: Port;
	requests: Record<string, unknown>[];
} {
	const requests: Record<string, unknown>[] = [];
	const port: Port = {
		postMessage(message: string) {
			const request = JSON.parse(message) as Record<string, unknown>;
			requests.push(request);
			queueMicrotask(() => port.onmessage?.({ data: JSON.stringify(reply(request)) }));
		},
		onmessage: null
	};
	return { port, requests };
}

describe('android archive bridge', () => {
	beforeEach(() => {
		vi.resetModules();
		delete (window as unknown as { __wyndArchive?: unknown }).__wyndArchive;
		vi.unstubAllGlobals();
	});

	it('is unavailable without the Android port', async () => {
		const { androidArchiveAvailable, androidArchiveStatus } = await import('./archive');
		expect(androidArchiveAvailable()).toBe(false);
		expect(await androidArchiveStatus()).toBeUndefined();
	});

	it('reports and opens the remembered .wynd', async () => {
		const { port, requests } = fake((request) =>
			request.op === 'open'
				? {
						id: request.id,
						archive: {
							name: 'family.wynd',
							size: 3,
							url: '/__wynd_archive/token'
						}
					}
				: { id: request.id, archive: { name: 'family.wynd', size: 3 } }
		);
		(window as unknown as { __wyndArchive?: Port }).__wyndArchive = port;
		const { androidArchiveStatus, androidArchiveFile, androidArchiveForget } =
			await import('./archive');
		expect(await androidArchiveStatus()).toEqual({ name: 'family.wynd', size: 3 });

		vi.stubGlobal(
			'fetch',
			vi.fn(async () => ({
				ok: true,
				status: 200,
				blob: async () =>
					new Blob([new Uint8Array([1, 2, 3])], { type: 'application/octet-stream' })
			}))
		);
		const restored = await androidArchiveFile();
		expect(restored?.file.name).toBe('family.wynd');
		expect(restored?.file.size).toBe(3);
		expect(restored?.size).toBe(3);

		await androidArchiveForget();
		expect(requests.map((request) => request.op)).toEqual(['status', 'open', 'forget']);
	});

	it('rejects a failed file fetch and sends forget', async () => {
		const { port, requests } = fake((request) => ({
			id: request.id,
			archive: { name: 'family.wynd', size: 3, url: '/__wynd_archive/token' }
		}));
		(window as unknown as { __wyndArchive?: Port }).__wyndArchive = port;
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => ({ ok: false, status: 410, blob: async () => new Blob() }))
		);
		const { androidArchiveFile, androidArchiveForget } = await import('./archive');
		await expect(androidArchiveFile()).rejects.toThrow('Android archive: 410');
		await androidArchiveForget();
		expect(requests.map((request) => request.op)).toEqual(['open', 'forget']);
	});
});

describe('android native revive upload bridge (C253)', () => {
	beforeEach(() => {
		vi.resetModules();
		delete (window as unknown as { __wyndArchive?: unknown }).__wyndArchive;
	});

	it('reports background capability and passes enqueue and statuses', async () => {
		const { port, requests } = fake((request) => {
			if (request.op === 'revive_caps') return { id: request.id, backgroundUpload: true };
			if (request.op === 'revive_enqueue') return { id: request.id, ok: true };
			return {
				id: request.id,
				tasks: [
					{
						server_task_id: 'rt1',
						state: 'uploading',
						uploaded_bytes: 10,
						total_bytes: 20,
						error: ''
					},
					{ server_task_id: '', state: 'bogus' }
				]
			};
		});
		(window as unknown as { __wyndArchive?: Port }).__wyndArchive = port;
		const { androidReviveBackgroundSupported, androidReviveEnqueue, androidReviveStatuses } =
			await import('./archive');

		expect(await androidReviveBackgroundSupported()).toBe(true);
		expect(
			await androidReviveEnqueue({
				serverTaskId: 'rt1',
				origin: 'https://srv.test',
				token: 'tok',
				sendInvites: true,
				blobs: [
					{
						id: 'b1',
						sha256: 'h1',
						size: 20,
						mime: 'image/jpeg',
						filename: 'a.jpg',
						entry: 'media/b1.jpg'
					}
				]
			})
		).toBe(true);
		const statuses = await androidReviveStatuses();
		expect(statuses).toEqual([
			{ server_task_id: 'rt1', state: 'uploading', uploaded_bytes: 10, total_bytes: 20 }
		]);
		const enqueue = requests.find((r) => r.op === 'revive_enqueue');
		expect(enqueue?.server_task_id).toBe('rt1');
		expect(enqueue?.token).toBe('tok');
	});

	it('returns false for background support without the Android bridge', async () => {
		const { androidReviveBackgroundSupported, androidReviveEnqueue, androidReviveStatuses } =
			await import('./archive');
		expect(await androidReviveBackgroundSupported()).toBe(false);
		expect(await androidReviveStatuses()).toEqual([]);
		expect(
			await androidReviveEnqueue({
				serverTaskId: 'rt1',
				origin: 'https://srv.test',
				token: 'tok',
				sendInvites: false,
				blobs: []
			})
		).toBe(false);
	});
});
