import { DEFAULT_TIME_ZONE, addDays, startOfDayIn } from '@rayrecords/shared';
import {
  MongoServerError,
  type Collection,
  type Document,
  type Filter,
  type OptionalUnlessRequiredId,
} from 'mongodb';

/** How many times a write retries when another request gets in first (a number, a code). */
export const RETRY_ATTEMPTS = 5;

/** Whether the error is a unique index violation; with `index`, also checks which one by name. */
export function isDuplicateKey(error: unknown, index?: string): boolean {
  return (
    error instanceof MongoServerError &&
    error.code === 11000 &&
    (index === undefined || error.message.includes(index))
  );
}

/**
 * Inserts the next document of a consecutive series (tickets, closes, purchases): `build` gets the
 * last one (with `number` and the `fields` asked for; `null` for the first) and returns the new
 * one. A unique index on `number` makes two requests racing for a number fail on one side, which
 * builds again from the new last one, up to `attempts` times. What `build` throws is not retried.
 * `filter` picks the series when a collection numbers several on their own (the tickets and the
 * rectifying invoices): the last one is looked for only among those.
 */
export async function insertNumbered<
  T extends Document & { number: number },
  K extends keyof T & string = never,
>(
  collection: Collection<T>,
  build: (last: Pick<T, K | 'number'> | null) => NoInfer<T>,
  options: { fields?: readonly K[]; attempts?: number; filter?: Filter<T> } = {},
): Promise<T> {
  const { fields = [], attempts = RETRY_ATTEMPTS, filter = {} } = options;
  const projection = Object.fromEntries(['number', ...fields].map((field) => [field, 1]));
  for (let attempt = 1; ; attempt++) {
    const last = await collection.findOne(filter, { sort: { number: -1 }, projection });
    const doc = build(last as Pick<T, K | 'number'> | null);
    try {
      await collection.insertOne(doc as OptionalUnlessRequiredId<T>);
      return doc;
    } catch (error) {
      if (!isDuplicateKey(error) || attempt === attempts) throw error;
    }
  }
}

/** `createdAt` within the days `from` to `to` (both included) in the app's time zone. */
export function dayRange(from?: string, to?: string): { $gte?: Date; $lt?: Date } | undefined {
  if (!from && !to) return undefined;
  return {
    ...(from && { $gte: startOfDayIn(from, DEFAULT_TIME_ZONE) }),
    ...(to && { $lt: startOfDayIn(addDays(to, 1), DEFAULT_TIME_ZONE) }),
  };
}
