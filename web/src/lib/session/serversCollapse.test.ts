import { describe, it, expect } from 'vitest';
import { serverBlockExpandedDefault } from './serversCollapse';

describe('serverBlockExpandedDefault', () => {
	it('single server: expanded by default', () => {
		expect(serverBlockExpandedDefault(1)).toBe(true);
	});
	it('multiple servers: collapsed by default', () => {
		expect(serverBlockExpandedDefault(2)).toBe(false);
		expect(serverBlockExpandedDefault(5)).toBe(false);
	});
	it('zero servers: collapsed (no block to expand)', () => {
		expect(serverBlockExpandedDefault(0)).toBe(false);
	});
});
