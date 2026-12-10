import { describe, expect, it } from 'vitest';
import { DATA_PREFIX } from '../../db/client';
import { collectionsToDrop, newDataPrefix } from './user-data';

describe('user data', () => {
  it('makes prefixes the data prefix rule accepts, different each time', () => {
    const prefixes = new Set(Array.from({ length: 50 }, newDataPrefix));
    expect(prefixes.size).toBe(50);
    for (const prefix of prefixes) {
      expect(prefix).toMatch(/^u[0-9a-f]{10}_$/);
      expect(DATA_PREFIX.test(prefix)).toBe(true);
    }
  });

  it('drops only the collections of that prefix', () => {
    const existing = ['lists', 'ana_lists', 'ana_note_cards', 'demo_lists', 'users', 'ana_extra'];
    expect(collectionsToDrop('ana_', existing)).toEqual([
      'ana_lists',
      'ana_note_cards',
      'ana_extra',
    ]);
  });

  it("never drops the first user's or the shared collections, even under a clashing prefix", () => {
    const existing = ['stock_categories', 'stock_lists', 'password_tokens', 'password_lists'];
    expect(collectionsToDrop('stock_', existing)).toEqual(['stock_lists']);
    expect(collectionsToDrop('password_', existing)).toEqual(['password_lists']);
  });

  it('refuses an empty or malformed prefix', () => {
    expect(() => collectionsToDrop('', ['lists'])).toThrow();
    expect(() => collectionsToDrop('a.b_', ['lists'])).toThrow();
  });
});
