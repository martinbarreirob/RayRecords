import {
  CreateCompensationVoucherSchema,
  DEFAULT_VOUCHER_DAYS,
  VoucherSchema,
  VouchersQuerySchema,
  expiryAfter,
  normalizeCode,
  type Voucher,
} from '@rayrecords/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import type { VoucherDoc } from '../../db/documents';
import { ApiError } from '../../http/errors';
import { RETRY_ATTEMPTS, dayRange, isDuplicateKey } from '../../http/mongo';
import { newCode } from '../sales/codes';

export function toVoucher(doc: VoucherDoc): Voucher {
  return {
    id: doc._id.toHexString(),
    code: doc.code,
    amountCents: doc.amountCents,
    balanceCents: doc.balanceCents,
    expiresAt: doc.expiresAt?.toISOString() ?? null,
    issuedBy: doc.issuedBy
      ? { ticketId: doc.issuedBy.ticketId.toHexString(), number: doc.issuedBy.number }
      : null,
    ...(doc.compensation && { compensation: doc.compensation }),
    redemptions: doc.redemptions.map((r) => ({
      ticketId: r.ticketId.toHexString(),
      number: r.number,
      ...(r.series && { series: r.series }),
      amountCents: r.amountCents,
      createdAt: r.createdAt.toISOString(),
    })),
    createdAt: doc.createdAt.toISOString(),
  };
}

/**
 * Vouchers are issued by exchanges and spent by the sales (`POST /tickets`); here they are looked
 * up, so the till can show the balance and the expiry before applying one, and compensation
 * vouchers are made by hand.
 */
export const vouchersRoutes: FastifyPluginAsyncZod = async (app) => {
  const c = app.data;

  /**
   * The vouchers, newest first: every one or only the compensation ones (given by hand), made
   * between the days `from` and `to` when given.
   */
  app.get(
    '/vouchers',
    { schema: { querystring: VouchersQuerySchema, response: { 200: z.array(VoucherSchema) } } },
    async (request) => {
      const { kind, from, to, limit } = request.query;
      const createdAt = dayRange(from, to);
      const docs = await c.vouchers
        .find({
          ...(createdAt && { createdAt }),
          ...(kind && { compensation: { $exists: true } }),
        })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();
      return docs.map(toVoucher);
    },
  );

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

  /**
   * A compensation voucher: a balance given to a customer with nothing paid for it. It touches no
   * ticket and no till; what it pays for later is counted apart in the cash close. It lasts the
   * days the shop set for vouchers.
   */
  app.post(
    '/vouchers',
    { schema: { body: CreateCompensationVoucherSchema, response: { 201: VoucherSchema } } },
    async (request, reply) => {
      const { amountCents, reason } = request.body;
      const user = await app.db.collections.users.findOne(
        { _id: new ObjectId(request.user!.id) },
        { projection: { 'business.voucherDays': 1 } },
      );
      const now = new Date();
      const days = user?.business?.voucherDays ?? DEFAULT_VOUCHER_DAYS;
      for (let attempt = 1; ; attempt++) {
        const doc: VoucherDoc = {
          _id: new ObjectId(),
          code: newCode('VL'),
          amountCents,
          balanceCents: amountCents,
          expiresAt: expiryAfter(now, days),
          issuedBy: null,
          compensation: { reason: reason ?? '' },
          redemptions: [],
          createdAt: now,
        };
        try {
          await c.vouchers.insertOne(doc);
          return reply.status(201).send(toVoucher(doc));
        } catch (error) {
          // Another voucher with the same code (most unlikely): a new code.
          if (!isDuplicateKey(error) || attempt === RETRY_ATTEMPTS) throw error;
        }
      }
    },
  );
};
