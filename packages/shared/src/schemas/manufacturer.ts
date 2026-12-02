import { z } from 'zod';
import { HEX_COLOR_RE } from '../category-look';
import { IsoDateTime, ObjectIdString } from './common';

const Text = (max: number) => z.string().trim().min(1).max(max);
const HexColor = z.string().regex(HEX_COLOR_RE, 'Color no válido').toLowerCase();

/**
 * Who the shop buys its products from. Only the name is required; the rest is what is handy when
 * placing an order.
 */
export const ManufacturerSchema = z.object({
  id: ObjectIdString,
  name: Text(80),
  /** The person to ask for. */
  contact: Text(80).optional(),
  phone: Text(40).optional(),
  email: Text(120).optional(),
  taxId: Text(32).optional(),
  notes: Text(500).optional(),
  /** Background of its initials; absent on the ones made before it could be chosen (light gray). */
  color: HexColor.optional(),
  /** Color of its initials on that background. */
  textColor: HexColor.optional(),
  /** How many purchases were made to it; only the list of manufacturers counts them. */
  purchaseCount: z.number().int().nonnegative(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type Manufacturer = z.infer<typeof ManufacturerSchema>;

export const CreateManufacturerSchema = ManufacturerSchema.omit({
  id: true,
  purchaseCount: true,
  createdAt: true,
  updatedAt: true,
});
export type CreateManufacturer = z.infer<typeof CreateManufacturerSchema>;

/** `null` clears an optional field. */
export const UpdateManufacturerSchema = z.object({
  name: Text(80).optional(),
  contact: Text(80).nullable().optional(),
  phone: Text(40).nullable().optional(),
  email: Text(120).nullable().optional(),
  taxId: Text(32).nullable().optional(),
  notes: Text(500).nullable().optional(),
  color: HexColor.optional(),
  textColor: HexColor.optional(),
});
export type UpdateManufacturer = z.infer<typeof UpdateManufacturerSchema>;
