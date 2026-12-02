import { VoucherSchema, normalizeCode, type Voucher } from '@rayrecords/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { VoucherDoc } from '../../db/documents';
import { ApiError } from '../../http/errors';

export function toVoucher(doc: VoucherDoc): Voucher {
  return {
    id: doc._id.toHexString(),
    code: doc.code,
    amountCents: doc.amountCents,
    balanceCents: doc.balanceCents,
    expiresAt: doc.expiresAt?.toISOString() ?? null,
    issuedBy: { ticketId: doc.issuedBy.ticketId.toHexString(), number: doc.issuedBy.number },
    redemptions: doc.redemptions.map((r) => ({
      ticketId: r.ticketId.toHexString(),
      number: r.number,
      amountCents: r.amountCents,
      createdAt: r.createdAt.toISOString(),
    })),
    createdAt: doc.createdAt.toISOString(),
  };
}

/**
 * Vouchers are issued and spent by the sales (`POST /tickets`); here they are only looked up, so
 * the till can show the balance and the expiry before applying one.
 */
export const vouchersRoutes: FastifyPluginAsyncZod = async (app) => {
  const c = app.data;

  app.get(
    '/vouchers/:code',
    {
      schema: {
        params: z.object({ code: z.string().trim().min(1).max(20) }),
        response: { 200: VoucherSchema },
      },
    },
    async (request) => {
      const doc = await c.vouchers.findOne({ code: normalizeCode(request.params.code, 'VL') });
      if (!doc) throw new ApiError(404, 'not_found', 'No hay ningún vale con ese código');
      return toVoucher(doc);
    },
  );
};
