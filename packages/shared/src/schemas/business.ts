import { z } from 'zod';
import { LOGO_MAX_STORED_BYTES } from '../receipt';

/** A logo as an inline PNG; the base64 of the largest allowed file is the longest it can be. */
const LOGO_DATA_URL_MAX =
  'data:image/png;base64,'.length + Math.ceil(LOGO_MAX_STORED_BYTES / 3) * 4;

/**
 * The business of the user: what heads their receipts and brands the app. One per account. The logo
 * is a PNG data URL (empty for none); the server checks its real size and dimensions on top of this.
 */
export const BusinessSchema = z.object({
  name: z.string().trim().max(80),
  address: z.string().trim().max(200),
  taxId: z.string().trim().max(32),
  footer: z.string().trim().max(120),
  logo: z.union([
    z.literal(''),
    z
      .string()
      .max(LOGO_DATA_URL_MAX)
      .regex(/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/, 'El logo debe ser un PNG'),
  ]),
});
/** Same shape as `ReceiptShop` (the web uses that one, with `EMPTY_SHOP`, to stay free of Zod). */
export type Business = z.infer<typeof BusinessSchema>;
