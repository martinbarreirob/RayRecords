import { z } from 'zod';
import { Cents, DateOnlySchema, IsoDateTime, ObjectIdString } from './common';
import { VatRateSchema } from './stock';

const BoughtQuantity = z.number().int().positive().max(1_000_000);

/**
 * `open` while products are still being added (each one already in the stock); `closed` once the
 * delivery is all recorded, when its lines can no longer change.
 */
export const PurchaseStatusSchema = z.enum(['open', 'closed']);
export type PurchaseStatus = z.infer<typeof PurchaseStatusSchema>;

/**
 * A line keeps the name and reference of the moment: later edits to the product do not change it.
 * Its VAT rate is the one the goods were bought with, which can differ from the rate the product
 * is sold with (bought in Portugal at 23 %, sold in Spain at 21 %).
 */
export const PurchaseLineSchema = z.object({
  productId: ObjectIdString,
  name: z.string(),
  sku: z.string().optional(),
  quantity: BoughtQuantity,
  /** What one unit cost, before VAT. */
  unitCostCents: Cents.nonnegative(),
  vatRate: VatRateSchema,
});
export type PurchaseLine = z.infer<typeof PurchaseLineSchema>;

/**
 * What a manufacturer delivered in one go. Recording it puts the units into the stock and makes
 * each line's cost the cost of its product.
 */
export const PurchaseSchema = z.object({
  id: ObjectIdString,
  /** Consecutive, starting at 1. */
  number: z.number().int().positive(),
  /** `null` when it was bought from nobody in particular, or the manufacturer was deleted. */
  manufacturerId: ObjectIdString.nullable(),
  /** The manufacturer's name at the time, so the purchase still reads once it is renamed or gone. */
  manufacturerName: z.string(),
  /** The day the goods arrived. */
  date: DateOnlySchema,
  /** The number of the manufacturer's delivery note or invoice. */
  reference: z.string().trim().min(1).max(60).optional(),
  notes: z.string().trim().min(1).max(500).optional(),
  /** Purchases stored before they could stay open have none and are sent as `closed`. */
  status: PurchaseStatusSchema,
  lines: z.array(PurchaseLineSchema),
  /** Before VAT. */
  baseCents: Cents.nonnegative(),
  vatCents: Cents.nonnegative(),
  /** VAT included. */
  totalCents: Cents.nonnegative(),
  createdAt: IsoDateTime,
});
export type Purchase = z.infer<typeof PurchaseSchema>;

/** The most lines one purchase can carry. */
export const MAX_PURCHASE_LINES = 200;

/**
 * A product received: its name and reference are read from the stock. Without `vatRate` it takes
 * the rate of the last line of the purchase, else of the last purchase from the same manufacturer,
 * else the product's own.
 */
export const AddPurchaseLineSchema = z.object({
  productId: ObjectIdString,
  quantity: BoughtQuantity,
  unitCostCents: Cents.nonnegative(),
  vatRate: VatRateSchema.optional(),
});
export type AddPurchaseLine = z.infer<typeof AddPurchaseLineSchema>;

/**
 * A purchase starts open, usually empty, and gets its lines one by one; each one goes into the
 * stock as soon as it is added.
 */
export const CreatePurchaseSchema = z.object({
  manufacturerId: ObjectIdString.nullable().default(null),
  date: DateOnlySchema,
  reference: PurchaseSchema.shape.reference,
  notes: PurchaseSchema.shape.notes,
  lines: z.array(AddPurchaseLineSchema).max(MAX_PURCHASE_LINES).default([]),
});
export type CreatePurchase = z.input<typeof CreatePurchaseSchema>;

/** `null` clears the manufacturer, the delivery note or the notes. */
export const UpdatePurchaseSchema = z.object({
  manufacturerId: ObjectIdString.nullable().optional(),
  date: DateOnlySchema.optional(),
  reference: PurchaseSchema.shape.reference.unwrap().nullable().optional(),
  notes: PurchaseSchema.shape.notes.unwrap().nullable().optional(),
  status: PurchaseStatusSchema.optional(),
});
export type UpdatePurchase = z.infer<typeof UpdatePurchaseSchema>;

/** A change to a line of an open purchase; the stock follows the difference. */
export const UpdatePurchaseLineSchema = z.object({
  quantity: BoughtQuantity.optional(),
  unitCostCents: Cents.nonnegative().optional(),
  /** The purchase rate only: the product keeps the rate it is sold with. */
  vatRate: VatRateSchema.optional(),
});
export type UpdatePurchaseLine = z.infer<typeof UpdatePurchaseLineSchema>;
