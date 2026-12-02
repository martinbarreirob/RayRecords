import {
  CreateTicketSchema,
  DEFAULT_TIME_ZONE,
  DEFAULT_VOUCHER_DAYS,
  DEFAULT_VAT_RATE,
  DateOnlySchema,
  ObjectIdString,
  ProductSalesSchema,
  TicketSchema,
  UpdateTicketSchema,
  addDays,
  startOfDayIn,
  expiryAfter,
  normalizeCode,
  unitsLeft,
  voucherState,
  type Ticket,
} from '@rayrecords/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import type { TicketDoc, VoucherDoc } from '../../db/documents';
import { ApiError } from '../../http/errors';
import { isDuplicateKey } from '../../http/mongo';
import { newCode } from './codes';

/** How many times a ticket retries when another sale takes its number first. */
const NUMBER_ATTEMPTS = 5;

const newGiftCode = () => newCode('RG');

function toTicket(doc: TicketDoc): Ticket {
  return {
    id: doc._id.toHexString(),
    number: doc.number,
    lines: doc.lines.map((line) => ({ ...line, productId: line.productId.toHexString() })),
    totalCents: doc.totalCents,
    ...(doc.returns && {
      returns: doc.returns.map((line) => ({ ...line, productId: line.productId.toHexString() })),
    }),
    ...(doc.exchangeOf && {
      exchangeOf: {
        ticketId: doc.exchangeOf.ticketId.toHexString(),
        number: doc.exchangeOf.number,
      },
    }),
    ...(doc.customer && { customer: doc.customer }),
    ...(doc.giftCode && { giftCode: doc.giftCode }),
    ...(doc.voucherIssued && {
      voucherIssued: {
        ...doc.voucherIssued,
        expiresAt: doc.voucherIssued.expiresAt?.toISOString() ?? null,
      },
    }),
    ...(doc.voucherPaid && { voucherPaid: doc.voucherPaid }),
    createdAt: doc.createdAt.toISOString(),
  };
}

export const salesRoutes: FastifyPluginAsyncZod = async (app) => {
  const c = app.data;

  /**
   * Newest first. `from` and `to` are calendar days in the app's time zone, both included; either
   * can be left out. `invoice=true` keeps the tickets made out to a customer. The screen asks for
   * the newest 200; an export asks for up to 5000 of a range.
   */
  app.get(
    '/tickets',
    {
      schema: {
        querystring: z.object({
          limit: z.coerce.number().int().min(1).max(5000).default(50),
          from: DateOnlySchema.optional(),
          to: DateOnlySchema.optional(),
          invoice: z.enum(['true', 'false']).optional(),
          /** An exact ticket number, or the code of a gift ticket: how an exchange finds its ticket. */
          number: z.coerce.number().int().positive().optional(),
          giftCode: z.string().trim().max(20).optional(),
        }),
        response: { 200: z.array(TicketSchema) },
      },
    },
    async (request) => {
      const { limit, from, to, invoice, number, giftCode } = request.query;
      const createdAt = {
        ...(from && { $gte: startOfDayIn(from, DEFAULT_TIME_ZONE) }),
        ...(to && { $lt: startOfDayIn(addDays(to, 1), DEFAULT_TIME_ZONE) }),
      };
      const docs = await c.tickets
        .find({
          ...((from || to) && { createdAt }),
          ...(invoice && { customer: { $exists: invoice === 'true' } }),
          ...(number && { number }),
          ...(giftCode && { giftCode: normalizeCode(giftCode, 'RG') }),
        })
        .sort({ number: -1 })
        .limit(limit)
        .toArray();
      return docs.map(toTicket);
    },
  );

  /**
   * Turns a cart into a ticket and takes the units out of the stock. Each product is decremented
   * only if it still has enough, so two sales cannot sell the same unit; if one line fails, the
   * ones already taken are put back (a standalone Mongo has no transactions).
   */
  app.post(
    '/tickets',
    { schema: { body: CreateTicketSchema, response: { 201: TicketSchema } } },
    async (request, reply) => {
      // The same product on two lines counts once, with the quantities added up.
      const wanted = new Map<string, number>();
      for (const { productId, quantity } of request.body.lines) {
        wanted.set(productId, (wanted.get(productId) ?? 0) + quantity);
      }
      const ids = [...wanted.keys()].map((id) => new ObjectId(id));
      // An exchange: what the customer gives back is valued as the original ticket sold it.
      const { exchange } = request.body;
      const [products, original] = await Promise.all([
        c.products.find({ _id: { $in: ids } }).toArray(),
        exchange ? c.tickets.findOne({ _id: new ObjectId(exchange.ticketId) }) : null,
      ]);
      if (products.length !== ids.length) {
        throw new ApiError(400, 'validation_error', 'Un producto del carrito ya no existe');
      }
      const byId = new Map(products.map((product) => [product._id.toHexString(), product]));
      const lines: TicketDoc['lines'] = [...wanted].map(([id, quantity]) => {
        const product = byId.get(id)!;
        return {
          productId: product._id,
          name: product.name,
          ...(product.sku !== undefined && { sku: product.sku }),
          quantity,
          unitPriceCents: product.priceCents,
          unitCostCents: product.costCents ?? 0,
          vatRate: product.vatRate ?? DEFAULT_VAT_RATE,
        };
      });

      if (exchange && !original) {
        throw new ApiError(404, 'not_found', 'El ticket que se cambia no existe');
      }
      const returns: NonNullable<TicketDoc['returns']> = [];
      for (const given of exchange?.returns ?? []) {
        const line = original!.lines.find((l) => l.productId.toHexString() === given.productId);
        if (!line || returns.some((r) => r.productId.equals(line.productId))) {
          throw new ApiError(400, 'validation_error', 'Una línea devuelta no está en ese ticket');
        }
        const left = unitsLeft(line);
        if (given.quantity > left) {
          throw new ApiError(
            409,
            'conflict',
            `De «${line.name}» solo quedan ${left} unidades por devolver`,
          );
        }
        const { returnedQuantity, ...sold } = line;
        returns.push({ ...sold, quantity: given.quantity, restock: given.restock });
      }
      const returnedCents = returns.reduce((sum, r) => sum + r.quantity * r.unitPriceCents, 0);
      const newCents = lines.reduce((sum, line) => sum + line.quantity * line.unitPriceCents, 0);
      const totalCents = newCents - returnedCents;
      const now = new Date();

      // A voucher to pay with: it takes as much as the sale costs, up to what it has left.
      const paying = request.body.voucher;
      let payment: { voucher: VoucherDoc; amountCents: number } | null = null;
      if (paying) {
        if (totalCents <= 0) {
          throw new ApiError(400, 'validation_error', 'No queda nada que pagar con el vale');
        }
        const voucher = await c.vouchers.findOne({ code: normalizeCode(paying.code, 'VL') });
        if (!voucher) throw new ApiError(404, 'not_found', 'No hay ningún vale con ese código');
        const state = voucherState(voucher, now.getTime());
        if (state === 'spent') throw new ApiError(409, 'conflict', 'Ese vale ya está gastado');
        if (state === 'expired' && !paying.acceptExpired) {
          throw new ApiError(409, 'voucher_expired', 'Ese vale está caducado');
        }
        payment = { voucher, amountCents: Math.min(voucher.balanceCents, totalCents) };
      }

      // Returns worth more than what is taken: the rest is a voucher, since money is never given
      // back. It lasts the days the shop set ("Formato de ticket").
      let issued: NonNullable<TicketDoc['voucherIssued']> | null = null;
      if (totalCents < 0) {
        const user = await app.db.collections.users.findOne(
          { _id: new ObjectId(request.user!.id) },
          { projection: { 'business.voucherDays': 1 } },
        );
        issued = {
          code: newCode('VL'),
          amountCents: -totalCents,
          expiresAt: expiryAfter(now, user?.business?.voucherDays ?? DEFAULT_VOUCHER_DAYS),
        };
      }

      const taken: TicketDoc['lines'] = [];
      const putBack = () =>
        Promise.all(
          taken.map((line) =>
            c.products.updateOne({ _id: line.productId }, { $inc: { quantity: line.quantity } }),
          ),
        );

      for (const line of lines) {
        const { matchedCount } = await c.products.updateOne(
          { _id: line.productId, quantity: { $gte: line.quantity } },
          { $inc: { quantity: -line.quantity }, $set: { updatedAt: now } },
        );
        if (!matchedCount) {
          await putBack();
          throw new ApiError(409, 'conflict', `No hay suficiente stock de «${line.name}»`);
        }
        taken.push(line);
      }

      // The units of the original ticket given back, so none is returned twice. Compare-and-swap on
      // the count read above: if another exchange got there first, the whole sale is undone.
      const marked: { productId: ObjectId; quantity: number }[] = [];
      const unmark = () =>
        Promise.all(
          marked.map(({ productId, quantity }) =>
            c.tickets.updateOne(
              { _id: original!._id, 'lines.productId': productId },
              { $inc: { 'lines.$.returnedQuantity': -quantity } },
            ),
          ),
        );
      let spent: { _id: ObjectId; amountCents: number; balanceCents: number } | null = null;
      const refund = async () => {
        if (!spent) return;
        await c.vouchers.updateOne(
          { _id: spent._id },
          { $inc: { balanceCents: spent.amountCents } },
        );
      };
      let doc: TicketDoc;
      try {
        for (const ret of returns) {
          const current =
            original!.lines.find((l) => l.productId.equals(ret.productId))!.returnedQuantity ?? 0;
          const { matchedCount } = await c.tickets.updateOne(
            {
              _id: original!._id,
              lines: {
                $elemMatch: {
                  productId: ret.productId,
                  returnedQuantity: current === 0 ? { $in: [0, null] } : current,
                },
              },
            },
            { $inc: { 'lines.$.returnedQuantity': ret.quantity } },
          );
          if (!matchedCount) {
            throw new ApiError(
              409,
              'conflict',
              'El ticket cambió mientras se hacía el cambio: ábrelo de nuevo',
            );
          }
          marked.push({ productId: ret.productId, quantity: ret.quantity });
        }

        // Taken from only if it still has the amount: two tills cannot spend it twice.
        if (payment) {
          const after = await c.vouchers.findOneAndUpdate(
            { _id: payment.voucher._id, balanceCents: { $gte: payment.amountCents } },
            { $inc: { balanceCents: -payment.amountCents } },
            { returnDocument: 'after' },
          );
          if (!after) {
            throw new ApiError(
              409,
              'conflict',
              'El vale cambió mientras se cobraba: aplícalo de nuevo',
            );
          }
          spent = {
            _id: after._id,
            amountCents: payment.amountCents,
            balanceCents: after.balanceCents,
          };
        }

        const ticketId = new ObjectId();
        for (let attempt = 1; ; attempt++) {
          const last = await c.tickets.findOne(
            {},
            { sort: { number: -1 }, projection: { number: 1 } },
          );
          const candidate: TicketDoc = {
            _id: ticketId,
            number: (last?.number ?? 0) + 1,
            lines,
            totalCents,
            ...(original && {
              returns,
              exchangeOf: { ticketId: original._id, number: original.number },
            }),
            ...(request.body.customer && { customer: request.body.customer }),
            ...(request.body.gift && { giftCode: newGiftCode() }),
            ...(issued && { voucherIssued: issued }),
            ...(spent &&
              payment && {
                voucherPaid: {
                  code: payment.voucher.code,
                  amountCents: spent.amountCents,
                  balanceCents: spent.balanceCents,
                },
              }),
            createdAt: now,
          };
          try {
            await c.tickets.insertOne(candidate);
            doc = candidate;
            break;
          } catch (error) {
            if (!isDuplicateKey(error) || attempt === NUMBER_ATTEMPTS) throw error;
          }
        }

        const voucherIssued = doc.voucherIssued;
        if (voucherIssued) {
          // Another voucher with the same code (most unlikely): a new code, on the ticket as well.
          for (let attempt = 1; ; attempt++) {
            try {
              await c.vouchers.insertOne({
                _id: new ObjectId(),
                code: voucherIssued.code,
                amountCents: voucherIssued.amountCents,
                balanceCents: voucherIssued.amountCents,
                expiresAt: voucherIssued.expiresAt,
                issuedBy: { ticketId: doc._id, number: doc.number },
                redemptions: [],
                createdAt: now,
              });
              break;
            } catch (error) {
              if (!isDuplicateKey(error) || attempt === NUMBER_ATTEMPTS) {
                await c.tickets.deleteOne({ _id: doc._id });
                throw error;
              }
              voucherIssued.code = newCode('VL');
              await c.tickets.updateOne(
                { _id: doc._id },
                { $set: { 'voucherIssued.code': voucherIssued.code } },
              );
            }
          }
        }
      } catch (error) {
        await putBack();
        await unmark();
        await refund();
        throw error;
      }

      if (spent) {
        await c.vouchers.updateOne(
          { _id: spent._id },
          {
            $push: {
              redemptions: {
                ticketId: doc._id,
                number: doc.number,
                amountCents: spent.amountCents,
                createdAt: now,
              },
            },
          },
        );
      }
      // What came back goes onto the shelf again, except what the cashier marked as defective.
      await Promise.all(
        returns
          .filter((ret) => ret.restock)
          .map((ret) =>
            c.products.updateOne(
              { _id: ret.productId },
              { $inc: { quantity: ret.quantity }, $set: { updatedAt: now } },
            ),
          ),
      );
      return reply.status(201).send(toTicket(doc));
    },
  );

  /**
   * Makes a ticket out to a customer who asks for an invoice afterwards, or takes the customer
   * off with `null`. Nothing else of a ticket can change.
   */
  app.patch(
    '/tickets/:id',
    {
      schema: {
        params: z.object({ id: ObjectIdString }),
        body: UpdateTicketSchema,
        response: { 200: TicketSchema },
      },
    },
    async (request) => {
      const { customer, gift } = request.body;
      const _id = new ObjectId(request.params.id);
      for (let attempt = 1; ; attempt++) {
        const existing = await c.tickets.findOne({ _id });
        if (!existing) throw new ApiError(404, 'not_found', 'El ticket no existe');
        // A ticket that is already a gift keeps its code: it is printed on a receipt out there.
        const wantsCode = gift && !existing.giftCode;
        const $set = {
          ...(customer && { customer }),
          ...(wantsCode && { giftCode: newGiftCode() }),
        };
        const ops = {
          ...(Object.keys($set).length && { $set }),
          ...(customer === null && { $unset: { customer: '' as const } }),
        };
        if (!Object.keys(ops).length) return toTicket(existing);
        try {
          // Only while it still has no code: another request may have given it one meanwhile.
          const doc = await c.tickets.findOneAndUpdate(
            { _id, ...(wantsCode && { giftCode: { $exists: false } }) },
            ops,
            { returnDocument: 'after' },
          );
          if (doc) return toTicket(doc);
          if (attempt === NUMBER_ATTEMPTS) {
            throw new ApiError(409, 'conflict', 'El ticket cambió mientras se guardaba');
          }
        } catch (error) {
          if (!isDuplicateKey(error) || attempt === NUMBER_ATTEMPTS) throw error;
        }
      }
    },
  );

  /** Units sold per product over every ticket, best seller first. */
  app.get(
    '/sales/top-products',
    { schema: { response: { 200: z.array(ProductSalesSchema) } } },
    async () => {
      const rows = await c.tickets
        .aggregate<{ _id: ObjectId; units: number }>([
          // What was sold minus what came back in exchanges.
          {
            $project: {
              items: {
                $concatArrays: [
                  {
                    $map: {
                      input: '$lines',
                      as: 'l',
                      in: { p: '$$l.productId', u: '$$l.quantity' },
                    },
                  },
                  {
                    $map: {
                      input: { $ifNull: ['$returns', []] },
                      as: 'r',
                      in: { p: '$$r.productId', u: { $multiply: ['$$r.quantity', -1] } },
                    },
                  },
                ],
              },
            },
          },
          { $unwind: '$items' },
          { $group: { _id: '$items.p', units: { $sum: '$items.u' } } },
          { $sort: { units: -1, _id: 1 } },
        ])
        .toArray();
      return rows.map((row) => ({ productId: row._id.toHexString(), units: row.units }));
    },
  );
};
