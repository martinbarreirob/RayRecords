import { randomBytes } from 'node:crypto';
import type { Db } from 'mongodb';
import { DATA_PREFIX, getCollections } from '../../db/client';

/** A fresh prefix for a user created from the administration area, like `u3f9a01c2d4_`. */
export function newDataPrefix(): string {
  return `u${randomBytes(5).toString('hex')}_`;
}

/** Names of every collection of the main database without a prefix: the shared ones and the first user's. */
function unprefixedNames(): Set<string> {
  const names = { collection: (name: string) => ({ collectionName: name }) } as unknown as Db;
  return new Set(Object.values(getCollections(names, '')).map((c) => c.collectionName));
}

/**
 * Which of `existing` hold the data of the user with `dataPrefix`: the names that start with it,
 * leaving out every unprefixed collection. That matters because a prefix written by hand (like
 * `stock_`) can be the start of a name of the first user's data (`stock_categories`) or of a shared
 * collection (`password_tokens` for `password_`): those are never the deleted user's to drop.
 */
export function collectionsToDrop(dataPrefix: string, existing: readonly string[]): string[] {
  if (!DATA_PREFIX.test(dataPrefix)) throw new Error(`Invalid data prefix: ${dataPrefix}`);
  const keep = unprefixedNames();
  return existing.filter((name) => name.startsWith(dataPrefix) && !keep.has(name));
}

/**
 * Drops the collections of a user's data, all at once; returns their names. Only the names that
 * start with the prefix are listed (a prefix is letters, digits and `_`: nothing to escape).
 */
export async function dropUserData(db: Db, dataPrefix: string): Promise<string[]> {
  if (!DATA_PREFIX.test(dataPrefix)) throw new Error(`Invalid data prefix: ${dataPrefix}`);
  const listed = await db
    .listCollections({ name: { $regex: `^${dataPrefix}` } }, { nameOnly: true })
    .toArray();
  const names = collectionsToDrop(
    dataPrefix,
    listed.map((c) => c.name),
  );
  await Promise.all(names.map((name) => db.dropCollection(name)));
  return names;
}
