import { z } from 'zod';
import {
  CASH_EXPORT_KINDS,
  CASH_MOVEMENT_REASONS,
  CASH_MOVEMENT_TYPES,
  DENOMINATIONS_CENTS,
  MAX_CASH_MOVEMENT_CENTS,
  MAX_DENOMINATION_COUNT,
  TICKET_SERIES,
  VOID_REASONS,
} from '../cash';
import { Cents, DateOnlySchema, IsoDateTime, ObjectIdString } from './common';

/** A VAT rate of a close: the sum of the rows every receipt printed. */
const CashVatRowSchema = z.object({
  rate: z.number(),
  baseCents: Cents,
  vatCents: Cents,
  totalCents: Cents,
});

/** What the tickets of a close add up to (`cashTotals`). */
export const CashTotalsSchema = z.object({
  tickets: z.number().int().nonnegative(),
  firstNumber: z.number().int().positive().nullable(),
  lastNumber: z.number().int().positive().nullable(),
  firstAt: IsoDateTime.nullable(),
  lastAt: IsoDateTime.nullable(),
  totalCents: Cents,
  cashCents: Cents,
  cardCents: Cents,
  voucherPaidCents: Cents,
  /** Paid with compensation vouchers: given away, so not part of the sales. Missing on old closes. */
  compensationCents: Cents.optional(),
  exchanges: z.number().int().nonnegative(),
  returnedCents: Cents,
  vouchersIssued: z.number().int().nonnegative(),
  vouchersIssuedCents: Cents,
  /** Rectifying invoices among the tickets, and their signed total. Missing on old closes. */
  rectifications: z.number().int().nonnegative().optional(),
  rectificationsCents: Cents.optional(),
  vat: z.array(CashVatRowSchema),
});

const DenominationSchema = z
  .number()
  .int()
  .refine((cents) => (DENOMINATIONS_CENTS as readonly number[]).includes(cents), {
    message: 'Ese billete o moneda no existe',
  });

/** How many of one note or coin were counted. */
export const DenominationCountSchema = z.object({
  valueCents: DenominationSchema,
  quantity: z.number().int().nonnegative().max(MAX_DENOMINATION_COUNT),
});
export type DenominationCount = z.infer<typeof DenominationCountSchema>;

/**
 * Cash put into or taken out of the drawer by hand between two closes: a supplier paid from the
 * till, change brought from the bank. It changes what the drawer should hold at the close.
 */
export const CashMovementSchema = z.object({
  id: ObjectIdString,
  type: z.enum(CASH_MOVEMENT_TYPES),
  reason: z.enum(CASH_MOVEMENT_REASONS),
  amountCents: Cents.positive(),
  note: z.string(),
  /** The close that took it in; missing while the till is still open. */
  cashClose: z.number().int().positive().optional(),
  /**
   * Only on the movement a reopened close leaves: the cash that close took to the bank, which is no
   * longer in the drawer. It cannot be removed.
   */
  fromClose: z.number().int().positive().optional(),
  createdAt: IsoDateTime,
});
export type CashMovement = z.infer<typeof CashMovementSchema>;

export const CreateCashMovementSchema = z.object({
  type: z.enum(CASH_MOVEMENT_TYPES),
  reason: z.enum(CASH_MOVEMENT_REASONS),
  amountCents: Cents.positive().max(MAX_CASH_MOVEMENT_CENTS),
  note: z.string().trim().max(200).optional(),
});
export type CreateCashMovement = z.infer<typeof CreateCashMovementSchema>;

/** What the movements of a period add up to (`cashMovementTotals`). */
export const CashMovementTotalsSchema = z.object({
  count: z.number().int().nonnegative(),
  inCents: Cents.nonnegative(),
  outCents: Cents.nonnegative(),
});

/**
 * The till right now: what the tickets since the last close add up to, and the float that close
 * left in the drawer (where the next count starts from).
 */
export const CurrentCashSchema = z.object({
  totals: CashTotalsSchema,
  /** What the last close left in the drawer; 0 before the first close. */
  openingCents: Cents.nonnegative(),
  /** The cash put in and taken out by hand since the last close. */
  movements: CashMovementTotalsSchema,
  /** The float plus the cash taken plus what went in minus what went out. */
  expectedCents: Cents,
  /** The last close, if any: its number and when it was made. */
  lastClose: z.object({ number: z.number().int().positive(), createdAt: IsoDateTime }).nullable(),
  /**
   * The close that was reopened, if the till is reopened: closing again saves it under its own
   * number. Then `lastClose` is the one before it, where the period starts.
   */
  reopened: z
    .object({
      id: ObjectIdString,
      number: z.number().int().positive(),
      createdAt: IsoDateTime,
      reopenedAt: IsoDateTime,
    })
    .nullable(),
});
export type CurrentCash = z.infer<typeof CurrentCashSchema>;

/**
 * A cash close: the tickets since the previous one, the float the drawer started with, the cash
 * counted note by note against what should be there, and what was left for the next day.
 */
const CashCloseFieldsSchema = z.object({
  id: ObjectIdString,
  /** Consecutive, starting at 1. */
  number: z.number().int().positive(),
  /** When the previous close was made; `null` for the first one. */
  since: IsoDateTime.nullable(),
  totals: CashTotalsSchema,
  /** The float in the drawer when the period started. */
  openingCents: Cents.nonnegative(),
  /** The cash put in and taken out by hand during the period. */
  movements: CashMovementTotalsSchema,
  /** The float plus the cash taken, plus what went in and minus what went out. */
  expectedCents: Cents,
  /** Every note and coin counted (only those with some). */
  counts: z.array(DenominationCountSchema),
  countedCents: Cents.nonnegative(),
  /** Counted minus expected: above zero there is more cash than there should be. */
  differenceCents: Cents,
  /** Left in the drawer for the next day: the next close's float. */
  keptCents: Cents.nonnegative(),
  /** Taken out of the drawer: counted minus kept. */
  withdrawnCents: Cents.nonnegative(),
  /**
   * Tickets taken out of this close: they wait, open, for the next one. Their cash stays in the
   * drawer (inside `keptCents`), so the next close starts from `keptCents - deferredCents` and
   * counts it with its tickets. Missing when none were taken out.
   */
  deferredTickets: z.array(z.number().int().positive()).optional(),
  /** The same for rectifying invoices (series R, numbered on their own). */
  deferredRectifications: z.array(z.number().int().positive()).optional(),
  /** Below zero when what was left out gave more cash back than it took. */
  deferredCents: Cents.optional(),
  note: z.string(),
  /** When it was closed: the day it belongs to, kept when it is closed again or its count corrected. */
  createdAt: IsoDateTime,
  /**
   * When its figures were last redone after that: closed again after a reopening, or its count
   * corrected (`/recount`). Missing until then.
   */
  correctedAt: IsoDateTime.optional(),
  /** While it is reopened: when, and why. Its tickets are open again until it is closed again. */
  reopenedAt: IsoDateTime.optional(),
  reopenReason: z.string().optional(),
  /** Missing (read as 1) until it is closed again after a reopening or its count is corrected. */
  revision: z.number().int().positive().optional(),
});

/**
 * A version of a close before it was reopened or its count corrected: what it said then. Exactly
 * one of `reopenedAt` (it was reopened and closed again) and `recountedAt` (its count was
 * corrected) says how that version ended.
 */
export const CashCloseRevisionSchema = CashCloseFieldsSchema.pick({
  totals: true,
  openingCents: true,
  movements: true,
  expectedCents: true,
  countedCents: true,
  differenceCents: true,
  keptCents: true,
  withdrawnCents: true,
  deferredCents: true,
  note: true,
  createdAt: true,
  correctedAt: true,
}).extend({
  /** 1 for the first close, 2 for the one after the first reopening or correction… */
  revision: z.number().int().positive(),
  /** When that version was reopened, and why. */
  reopenedAt: IsoDateTime.optional(),
  reopenReason: z.string().optional(),
  /** When the count of that version was corrected, and why. */
  recountedAt: IsoDateTime.optional(),
  recountReason: z.string().optional(),
});
export type CashCloseRevision = z.infer<typeof CashCloseRevisionSchema>;

/**
 * A ticket of a close voided after the close added it up. The close's figures stay as they were
 * counted (the drawer is physical: a test ticket «paid» in cash never put money in it); this says
 * what they hold that no longer counts. Worked out on reading, from the tickets.
 */
export const VoidedLaterSchema = z.object({
  ticketId: ObjectIdString,
  number: z.number().int().positive(),
  series: z.enum(TICKET_SERIES).optional(),
  /** What it added to the close's sales (`salesCents`), with its sign. */
  salesCents: Cents,
  /** What it added to the cash expected in the drawer, with its sign. */
  cashCents: Cents,
  voidedAt: IsoDateTime,
  voidReason: z.enum(VOID_REASONS).optional(),
  voidNote: z.string().optional(),
});
export type VoidedLater = z.infer<typeof VoidedLaterSchema>;

export const CashCloseSchema = CashCloseFieldsSchema.extend({
  /** The versions it had before each reopening or correction, oldest first. */
  revisions: z.array(CashCloseRevisionSchema).optional(),
  /** Its tickets voided after it added them up, by number; missing when there are none. */
  voidedLater: z.array(VoidedLaterSchema).optional(),
});
export type CashClose = z.infer<typeof CashCloseSchema>;

/** The notes and coins counted and what stays: what a close and a correction of its count ask. */
const countFields = {
  counts: z.array(DenominationCountSchema).max(DENOMINATIONS_CENTS.length),
  keptCents: Cents.nonnegative(),
  note: z.string().trim().max(500).optional(),
};

/** Each note or coin once in a count. */
const noRepeatedDenomination = (body: { counts: DenominationCount[] }) =>
  new Set(body.counts.map((row) => row.valueCents)).size === body.counts.length;
const repeatedDenomination = { message: 'Un billete o moneda está repetido', path: ['counts'] };

/**
 * Closes the till: the count and what stays in the drawer. The float comes from the previous
 * close (0 for the very first one). The server refuses a close whose difference is over
 * `DIFFERENCE_NOTE_THRESHOLD_CENTS` without a note saying why.
 */
export const CreateCashCloseSchema = z
  .object({
    ...countFields,
    /**
     * Open tickets left out of this close: they wait for the next one. Their cash stays in the
     * drawer, so what stays (`keptCents`) must cover it.
     */
    exclude: z.array(ObjectIdString).max(5000).optional(),
  })
  .refine(noRepeatedDenomination, repeatedDenomination);
export type CreateCashClose = z.infer<typeof CreateCashCloseSchema>;

/**
 * Corrects the count of the last close without reopening it: the notes and coins, what stays and
 * the note, with the same rules as closing; optionally saying why. Its tickets, movements and
 * totals do not change; what it said before is kept as a revision.
 */
export const RecountCashCloseSchema = z
  .object({ ...countFields, reason: z.string().trim().max(500).optional() })
  .refine(noRepeatedDenomination, repeatedDenomination);
export type RecountCashClose = z.infer<typeof RecountCashCloseSchema>;

/** Reopens the last close, optionally saying why. */
export const ReopenCashCloseSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});
export type ReopenCashClose = z.infer<typeof ReopenCashCloseSchema>;

/** The closes, newest first: a page before a number, and optionally only those of some days. */
export const CashClosesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  /** Only closes numbered below this one: the next page. */
  before: z.coerce.number().int().positive().optional(),
  /** Days in the app's time zone, both included. */
  from: DateOnlySchema.optional(),
  to: DateOnlySchema.optional(),
});
export type CashClosesQuery = z.input<typeof CashClosesQuerySchema>;

/** What to export and of which days (both included, in the app's time zone). */
export const CashExportQuerySchema = z.object({
  kind: z.enum(CASH_EXPORT_KINDS).default('closes'),
  from: DateOnlySchema,
  to: DateOnlySchema,
});
export type CashExportQuery = z.infer<typeof CashExportQuerySchema>;

const CashExportCellSchema = z.union([z.string(), z.number(), z.null()]);

/** The preview of an export: its columns, its first rows, its totals and the period's figures. */
export const CashExportPreviewSchema = z.object({
  columns: z.array(
    z.object({ label: z.string(), kind: z.enum(['text', 'int', 'money', 'signed']) }),
  ),
  rows: z.array(z.array(CashExportCellSchema)),
  /** How many rows the whole export has. */
  rowCount: z.number().int().nonnegative(),
  footer: z.array(z.array(CashExportCellSchema)),
  stats: z.object({
    closes: z.number().int().nonnegative(),
    tickets: z.number().int().nonnegative(),
    totalCents: Cents,
    vatCents: Cents,
  }),
});
export type CashExportPreview = z.infer<typeof CashExportPreviewSchema>;
