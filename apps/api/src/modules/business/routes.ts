import {
  BusinessSchema,
  DEFAULT_GIFT_DAYS,
  DEFAULT_VOUCHER_DAYS,
  LOGO_MAX_PIXELS,
  LOGO_MAX_STORED_BYTES,
  type Business,
} from '@rayrecords/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { Binary, ObjectId } from 'mongodb';
import type { UserDoc } from '../../db/documents';
import { ApiError } from '../../http/errors';
import { dataUrlToPng, pngSize, pngToDataUrl } from './png';

/** The bodies carry a logo in base64: a little over what the file may weigh, nowhere near 1 MB. */
const BODY_LIMIT = Math.ceil((LOGO_MAX_STORED_BYTES * 4) / 3) + 4 * 1024;

export function toBusiness(business: UserDoc['business']): Business {
  return {
    name: business?.name ?? '',
    address: business?.address ?? '',
    taxId: business?.taxId ?? '',
    footer: business?.footer ?? '',
    giftDays: business?.giftDays ?? DEFAULT_GIFT_DAYS,
    giftNote: business?.giftNote ?? '',
    voucherDays: business?.voucherDays ?? DEFAULT_VOUCHER_DAYS,
    voucherNote: business?.voucherNote ?? '',
    logo: business?.logo ? pngToDataUrl(Buffer.from(business.logo.buffer)) : '',
  };
}

/**
 * The business of the account: texts of the receipt and its logo. It lives on the user (like the
 * theme), and the logo is bounded on the way in: a real PNG, no bigger than a thermal head can draw
 * and light enough to ship with every page load.
 */
export const businessRoutes: FastifyPluginAsyncZod = async (app) => {
  const users = app.db.collections.users;

  app.get('/business', { schema: { response: { 200: BusinessSchema } } }, async (request) => {
    const user = await users.findOne(
      { _id: new ObjectId(request.user!.id) },
      { projection: { business: 1 } },
    );
    return toBusiness(user?.business);
  });

  /** Replaces the whole business; an empty logo removes it. */
  app.put(
    '/business',
    {
      bodyLimit: BODY_LIMIT,
      schema: { body: BusinessSchema, response: { 200: BusinessSchema } },
    },
    async (request) => {
      const { logo, ...texts } = request.body;
      let bytes: Buffer | null = null;
      if (logo) {
        bytes = dataUrlToPng(logo);
        const size = bytes && pngSize(bytes);
        if (!bytes || !size) {
          throw new ApiError(400, 'invalid_logo', 'El logo no es un PNG válido');
        }
        if (bytes.length > LOGO_MAX_STORED_BYTES) {
          throw new ApiError(413, 'logo_too_large', 'El logo pesa demasiado (máximo 48 KB)');
        }
        if (size.width > LOGO_MAX_PIXELS || size.height > LOGO_MAX_PIXELS) {
          throw new ApiError(
            400,
            'logo_too_big_picture',
            `El logo no puede pasar de ${LOGO_MAX_PIXELS} píxeles por lado`,
          );
        }
      }
      const business = { ...texts, ...(bytes && { logo: new Binary(bytes) }) };
      await users.updateOne({ _id: new ObjectId(request.user!.id) }, { $set: { business } });
      return toBusiness(business);
    },
  );
};
