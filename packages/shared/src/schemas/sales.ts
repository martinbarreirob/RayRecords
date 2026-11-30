import { z } from 'zod';
import { Cents, IsoDateTime, ObjectIdString } from './common';
import { VatRateSchema } from './stock';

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
});
export type TicketLine = z.infer<typeof TicketLineSchema>;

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
  /** VAT included. */
  totalCents: Cents.nonnegative(),
  /** Only on tickets whose customer asked for an invoice. */
  customer: TicketCustomerSchema.optional(),
  /** When the sale was made: the issue date of the receipt. */
  createdAt: IsoDateTime,
});
export type Ticket = z.infer<typeof TicketSchema>;

/** Sets the customer of a ticket already made, or removes it with `null`. */
export const UpdateTicketSchema = z.object({ customer: TicketCustomerSchema.nullable() });
export type UpdateTicket = z.infer<typeof UpdateTicketSchema>;

/** The cart: which products and how many. Names and prices are read from the stock. */
export const CreateTicketSchema = z.object({
  lines: z
    .array(z.object({ productId: ObjectIdString, quantity: SoldQuantity }))
    .min(1)
    .max(200),
  customer: TicketCustomerSchema.optional(),
});
export type CreateTicket = z.infer<typeof CreateTicketSchema>;

/** Units of a product sold across every ticket. */
export const ProductSalesSchema = z.object({
  productId: ObjectIdString,
  units: z.number().int().nonnegative(),
});
export type ProductSales = z.infer<typeof ProductSalesSchema>;
