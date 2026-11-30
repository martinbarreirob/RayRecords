import { z } from 'zod';
import { Cents, DateOnlySchema, IsoDateTime, ObjectIdString } from './common';
import { VatRateSchema } from './stock';

const BoughtQuantity = z.number().int().positive().max(1_000_000);

/** A line keeps the name and reference of the moment: later edits to the product do not change it. */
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
  lines: z.array(PurchaseLineSchema),
  /** Before VAT. */
  baseCents: Cents.nonnegative(),
  vatCents: Cents.nonnegative(),
  /** VAT included. */
  totalCents: Cents.nonnegative(),
  createdAt: IsoDateTime,
});
export type Purchase = z.infer<typeof PurchaseSchema>;

/** Names, references and VAT rates are read from the stock. */
export const CreatePurchaseSchema = z.object({
  manufacturerId: ObjectIdString.nullable().default(null),
  date: DateOnlySchema,
  reference: PurchaseSchema.shape.reference,
  notes: PurchaseSchema.shape.notes,
  lines: z
    .array(
      z.object({
        productId: ObjectIdString,
        quantity: BoughtQuantity,
        unitCostCents: Cents.nonnegative(),
      }),
    )
    .min(1)
    .max(200),
});
export type CreatePurchase = z.input<typeof CreatePurchaseSchema>;
