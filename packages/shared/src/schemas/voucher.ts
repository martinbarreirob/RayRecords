import { z } from 'zod';
import { MAX_COMPENSATION_CENTS } from '../cash';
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
  /** The exchange ticket that issued it; `null` for a compensation voucher, made by hand. */
  issuedBy: z.object({ ticketId: ObjectIdString, number: z.number().int().positive() }).nullable(),
  /**
   * Only on a compensation voucher: given to a customer with nothing paid for it (an apology, a
   * courtesy). What it pays for is not a sale: the cash close counts it apart, as compensations.
   */
  compensation: z.object({ reason: z.string() }).optional(),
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

/** A compensation voucher: its amount and, optionally, why it was given. */
export const CreateCompensationVoucherSchema = z.object({
  amountCents: Cents.positive().max(MAX_COMPENSATION_CENTS),
  reason: z.string().trim().max(200).optional(),
});
export type CreateCompensationVoucher = z.infer<typeof CreateCompensationVoucherSchema>;
