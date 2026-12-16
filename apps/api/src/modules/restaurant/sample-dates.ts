import { DEFAULT_TIME_ZONE, addDays, todayIn, type DateOnly } from '@rayrecords/shared';
import type { AnyBulkWriteOperation, Db } from 'mongodb';
import { DATA_PREFIX } from '../../db/client';
import type { ReservationDoc } from '../../db/documents';

/** Whole days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: DateOnly, to: DateOnly): number {
  const utc = (date: DateOnly) => Date.parse(`${date}T00:00:00Z`);
  return Math.round((utc(to) - utc(from)) / 86_400_000);
}

/** `reservations` and every `<prefix>reservations` of a valid data prefix. */
export function isReservationsCollection(name: string): boolean {
  if (name === 'reservations') return true;
  if (!name.endsWith('_reservations')) return false;
  return DATA_PREFIX.test(name.slice(0, -'reservations'.length));
}

export interface ShiftResult {
  /** Reservations moved, over every user's collection. */
  moved: number;
  /** Days the oldest of them was moved by (0 when none moved). */
  days: number;
}

/**
 * Moves the sample reservations (those with `sampleAnchor`, written by the seeder and the demo user)
 * so the day they were laid out for becomes today: what was today stays today, tomorrow stays
 * tomorrow, and the planner and the reservations screen always have something to show. Each keeps
 * its status, tables and edits; only `date` moves. Real reservations have no anchor and are never
 * touched. Run when the API starts.
 */
export async function shiftSampleReservations(db: Db, now = new Date()): Promise<ShiftResult> {
  const today = todayIn(DEFAULT_TIME_ZONE, now);
  const result: ShiftResult = { moved: 0, days: 0 };
  const names = await db.listCollections({}, { nameOnly: true }).toArray();
  for (const { name } of names) {
    if (!isReservationsCollection(name)) continue;
    const collection = db.collection<ReservationDoc>(name);
    const stale = await collection
      .find(
        { sampleAnchor: { $exists: true, $ne: today } },
        { projection: { date: 1, sampleAnchor: 1 } },
      )
      .toArray();
    const operations: AnyBulkWriteOperation<ReservationDoc>[] = stale.map((doc) => {
      const days = daysBetween(doc.sampleAnchor!, today);
      if (Math.abs(days) > Math.abs(result.days)) result.days = days;
      return {
        updateOne: {
          // The anchor in the filter makes a second run at the same time a no-op.
          filter: { _id: doc._id, sampleAnchor: doc.sampleAnchor },
          update: { $set: { date: addDays(doc.date, days), sampleAnchor: today } },
        },
      };
    });
    if (operations.length === 0) continue;
    const written = await collection.bulkWrite(operations, { ordered: false });
    result.moved += written.modifiedCount;
  }
  return result;
}
