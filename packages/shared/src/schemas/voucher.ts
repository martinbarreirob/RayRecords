import { z } from 'zod';
import { Cents, IsoDateTime, ObjectIdString } from './common';

/**
 * A voucher: what is left in the customer's favour after an exchange, since money is never given
 * back. It is a balance under a printed code (`VL-` and six characters), spent in later sales in
 * full or in part until it runs out or expires. It is not a sale: the VAT of the returned goods was
 * already taken off by the exchange ticket and is charged again on what the voucher pays for.
 */
export const VoucherSchema = z.object({
  id: ObjectIdString,
  code: z.string(),
  /** What it was issued for. */
  amountCents: Cents.positive(),
  /** What is left to spend. */
  balanceCents: Cents.nonnegative(),
  /** The last instant it is accepted; `null` when the shop sets no limit. */
  expiresAt: IsoDateTime.nullable(),
  /** The exchange ticket that issued it. */
  issuedBy: z.object({ ticketId: ObjectIdString, number: z.number().int().positive() }),
  /** Each sale it paid for, oldest first. */
  redemptions: z.array(
    z.object({
      ticketId: ObjectIdString,
      number: z.number().int().positive(),
      amountCents: Cents.positive(),
      createdAt: IsoDateTime,
    }),
  ),
  createdAt: IsoDateTime,
});
export type Voucher = z.infer<typeof VoucherSchema>;
