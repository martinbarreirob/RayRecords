import { z } from 'zod';
import { Cents, IsoDateTime, ObjectIdString } from './common';
import { VatRateSchema } from './stock';
import { PAYMENT_METHODS } from '../cash';

/** How the customer paid what was left after any voucher. */
export const PaymentMethodSchema = z.enum(PAYMENT_METHODS);

const SoldQuantity = z.number().int().positive().max(1_000_000);

/** A line keeps the name and price of the moment: later edits to the product do not change it. */
export const TicketLineSchema = z.object({
  productId: ObjectIdString,
  name: z.string(),
  /** The product's reference at the time of the sale, when it had one. */
  sku: z.string().optional(),
  quantity: SoldQuantity,
  /** VAT included. */
  unitPriceCents: Cents.nonnegative(),
  /** The VAT inside the price; missing on tickets made before rates existed (read as the default). */
  vatRate: VatRateSchema.optional(),
  /** The product's unit cost at the time of the sale; missing on tickets made before costs existed. */
  unitCostCents: Cents.nonnegative().optional(),
  /** Units already given back in an exchange; missing (read as 0) until some are. */
  returnedQuantity: z.number().int().nonnegative().optional(),
});
export type TicketLine = z.infer<typeof TicketLineSchema>;

/**
 * A line given back in an exchange: what the customer returns, valued at what they paid (the price,
 * VAT and cost of the original line, not the product's current ones).
 */
export const TicketReturnSchema = TicketLineSchema.omit({ returnedQuantity: true }).extend({
  /** The units went back to the stock; false for a defective one that must not be sold again. */
  restock: z.boolean(),
});
export type TicketReturn = z.infer<typeof TicketReturnSchema>;

/**
 * The customer of a ticket, when they ask for an invoice: with their tax id and address the
 * receipt is a qualified simplified invoice.
 */
export const TicketCustomerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  taxId: z.string().trim().min(1).max(32),
  address: z.string().trim().min(1).max(200),
});
export type TicketCustomer = z.infer<typeof TicketCustomerSchema>;

export const TicketSchema = z.object({
  id: ObjectIdString,
  /** Consecutive, starting at 1. */
  number: z.number().int().positive(),
  lines: z.array(TicketLineSchema),
  /**
   * VAT included: the lines minus the returns, the value of the operation. Below zero only on an
   * exchange whose returns are worth more than what is taken: that rest is `voucherIssued`, since
   * money is never given back. A voucher spent on it does not lower it (`voucherPaid` is a means of
   * payment, not a discount): what is paid in the till is the total minus the voucher.
   */
  totalCents: Cents,
  /** Only on exchange tickets: what the customer gave back, taken off the total. */
  returns: z.array(TicketReturnSchema).optional(),
  /** Only on exchange tickets: the ticket the returned units were bought with. */
  exchangeOf: z
    .object({ ticketId: ObjectIdString, number: z.number().int().positive() })
    .optional(),
  /** Only on tickets whose customer asked for an invoice. */
  customer: TicketCustomerSchema.optional(),
  /**
   * Only on tickets sold as a gift: the code printed on the gift receipt (no prices on it), unique
   * among the user's tickets. It is how the ticket is found when someone comes to exchange.
   */
  giftCode: z.string().optional(),
  /** Only on an exchange that left something in the customer's favour: the voucher it issued. */
  voucherIssued: z
    .object({ code: z.string(), amountCents: Cents.positive(), expiresAt: IsoDateTime.nullable() })
    .optional(),
  /** Only on a sale paid (in part) with a voucher: how much it took and what the voucher kept. */
  voucherPaid: z
    .object({
      code: z.string(),
      amountCents: Cents.positive(),
      balanceCents: Cents.nonnegative(),
      /** The voucher was a compensation: what it paid is not a sale (`compensationCents`). */
      compensation: z.literal(true).optional(),
    })
    .optional(),
  /**
   * How the till took what was due (`dueCents`). Missing on tickets made before payments were
   * recorded: they read as cash (`ticketPayment`).
   */
  payment: PaymentMethodSchema.optional(),
  /** Paid in cash with the change worked out: what the customer handed over (the change is the rest). */
  cashGivenCents: Cents.positive().optional(),
  /**
   * The number of the cash close that took this ticket in. From then on how it was paid cannot
   * change: the close printed it.
   */
  cashClose: z.number().int().positive().optional(),
  /**
   * When the ticket was voided: it stays listed with its number, but it no longer counts anywhere
   * (cash close, dashboard, exports) and its units went back to the stock.
   */
  voidedAt: IsoDateTime.optional(),
  /** When the sale was made: the issue date of the receipt. */
  createdAt: IsoDateTime,
});
export type Ticket = z.infer<typeof TicketSchema>;

/**
 * Changes a ticket already made: sets its customer (or removes it with `null`), makes it a gift,
 * which gives it a code, and/or corrects how it was paid (only until a cash close takes it in). At
 * least one of them.
 */
export const UpdateTicketSchema = z
  .object({
    customer: TicketCustomerSchema.nullable().optional(),
    gift: z.literal(true).optional(),
    payment: PaymentMethodSchema.optional(),
  })
  .refine((body) => body.customer !== undefined || body.gift || body.payment, 'Nada que cambiar');
export type UpdateTicket = z.infer<typeof UpdateTicketSchema>;

/** Voids a ticket. Its number is typed again as the confirmation: it must be the ticket's own. */
export const VoidTicketSchema = z.object({ number: z.number().int().positive() });
export type VoidTicket = z.infer<typeof VoidTicketSchema>;

/**
 * The cart: which products and how many. Names and prices are read from the stock. It may be empty
 * only on an exchange (the customer gives back and takes nothing: all of it goes to a voucher).
 */
export const CreateTicketSchema = z
  .object({
    lines: z.array(z.object({ productId: ObjectIdString, quantity: SoldQuantity })).max(200),
    customer: TicketCustomerSchema.optional(),
    /** Sold as a gift: the ticket gets a code and a second, price-free receipt is printed. */
    gift: z.boolean().optional(),
    /** An exchange: units of an earlier ticket given back, to be taken off what the cart costs. */
    exchange: z
      .object({
        ticketId: ObjectIdString,
        returns: z
          .array(
            z.object({ productId: ObjectIdString, quantity: SoldQuantity, restock: z.boolean() }),
          )
          .min(1)
          .max(200),
      })
      .optional(),
    /**
     * A voucher to pay with: the server takes from it as much as the sale costs, up to its balance.
     * `acceptExpired` lets the cashier take one past its date (a special case, their decision).
     */
    voucher: z
      .object({ code: z.string().trim().min(1).max(20), acceptExpired: z.boolean().optional() })
      .optional(),
    /** How the rest is paid; cash when left out. Ignored when nothing is left to pay. */
    payment: PaymentMethodSchema.optional(),
    /** Cash only: what the customer handed over, at least what is due, to print the change. */
    cashGivenCents: Cents.positive().max(100_000_00).optional(),
  })
  .refine((body) => body.lines.length > 0 || body.exchange, {
    message: 'El carrito está vacío',
    path: ['lines'],
  });
export type CreateTicket = z.infer<typeof CreateTicketSchema>;

/** Units of a product sold across every ticket. */
export const ProductSalesSchema = z.object({
  productId: ObjectIdString,
  units: z.number().int().nonnegative(),
});
export type ProductSales = z.infer<typeof ProductSalesSchema>;
