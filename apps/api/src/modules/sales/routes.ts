import {
  CreateTicketSchema,
  DEFAULT_VOUCHER_DAYS,
  DEFAULT_VAT_RATE,
  DateOnlySchema,
  ObjectIdString,
  ProductSalesSchema,
  TicketSchema,
  UpdateTicketSchema,
  VoidTicketSchema,
  expiryAfter,
  ticketDueCents,
  ticketPayment,
  normalizeCode,
  unitsLeft,
  voucherState,
  voidBlock,
  type Ticket,
} from '@rayrecords/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import type { TicketDoc, VoucherDoc } from '../../db/documents';
import { ApiError } from '../../http/errors';
import { RETRY_ATTEMPTS, dayRange, insertNumbered, isDuplicateKey } from '../../http/mongo';
import { newCode } from './codes';

const newGiftCode = () => newCode('RG');

export function toTicket(doc: TicketDoc): Ticket {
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
    ...(doc.payment && { payment: doc.payment }),
    ...(doc.cashGivenCents !== undefined && { cashGivenCents: doc.cashGivenCents }),
    ...(doc.cashClose !== undefined && { cashClose: doc.cashClose }),
    ...(doc.voidedAt && { voidedAt: doc.voidedAt.toISOString() }),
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
      const createdAt = dayRange(from, to);
      const docs = await c.tickets
        .find({
          ...(createdAt && { createdAt }),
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
      if (original?.voidedAt) {
        throw new ApiError(409, 'conflict', 'El ticket que se cambia está anulado');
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

      // How the rest is paid: cash unless the cashier picked card. Nothing to pay, nothing to record.
      const dueCents = ticketDueCents({
        totalCents,
        ...(payment && { voucherPaid: { amountCents: payment.amountCents } }),
      });
      const method = dueCents > 0 ? (request.body.payment ?? 'cash') : null;
      const given = method === 'cash' ? request.body.cashGivenCents : undefined;
      if (request.body.cashGivenCents !== undefined && method !== 'cash') {
        throw new ApiError(
          400,
          'validation_error',
          'Lo entregado solo cuenta en un pago en efectivo',
        );
      }
      if (given !== undefined && given < dueCents) {
        throw new ApiError(400, 'validation_error', 'Lo entregado no llega a lo que hay que pagar');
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
              // Voided meanwhile: nothing of it can be given back.
              voidedAt: { $exists: false },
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
        doc = await insertNumbered(c.tickets, (last): TicketDoc => ({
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
                // Given away, not sold: the close counts it apart.
                ...(payment.voucher.compensation && { compensation: true as const }),
              },
            }),
          ...(method && { payment: method }),
          ...(given !== undefined && { cashGivenCents: given }),
          createdAt: now,
        }));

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
              if (!isDuplicateKey(error) || attempt === RETRY_ATTEMPTS) {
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
   * Makes a ticket out to a customer who asks for an invoice afterwards (or takes the customer off
   * with `null`), makes it a gift, or corrects how it was paid. The payment only changes while no
   * cash close has taken the ticket in, and only when something was paid in the till. Nothing else
   * of a ticket can change.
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
      const { customer, gift, payment } = request.body;
      const _id = new ObjectId(request.params.id);
      for (let attempt = 1; ; attempt++) {
        const existing = await c.tickets.findOne({ _id });
        if (!existing) throw new ApiError(404, 'not_found', 'El ticket no existe');
        if (existing.voidedAt) throw new ApiError(409, 'conflict', 'El ticket está anulado');
        // A ticket that is already a gift keeps its code: it is printed on a receipt out there.
        const wantsCode = gift && !existing.giftCode;
        const repay = payment !== undefined && payment !== ticketPayment(existing);
        if (repay) {
          if (existing.cashClose !== undefined) {
            throw new ApiError(
              409,
              'conflict',
              `El ticket está en el cierre de caja n.º ${existing.cashClose}: su pago ya no cambia`,
            );
          }
          if (ticketDueCents(existing) === 0) {
            throw new ApiError(400, 'validation_error', 'En ese ticket no se pagó nada en caja');
          }
        }
        const $set = {
          ...(customer && { customer }),
          ...(wantsCode && { giftCode: newGiftCode() }),
          ...(repay && { payment }),
        };
        // What was handed over in cash means nothing once it was paid by card.
        const $unset = {
          ...(customer === null && { customer: '' as const }),
          ...(repay && existing.cashGivenCents !== undefined && { cashGivenCents: '' as const }),
        };
        const ops = {
          ...(Object.keys($set).length && { $set }),
          ...(Object.keys($unset).length && { $unset }),
        };
        if (!Object.keys(ops).length) return toTicket(existing);
        try {
          // Only while it still has no code: another request may have given it one meanwhile.
          const doc = await c.tickets.findOneAndUpdate(
            {
              _id,
              voidedAt: { $exists: false },
              ...(wantsCode && { giftCode: { $exists: false } }),
              // A close may take the ticket in meanwhile: then its payment is left as it was.
              ...(repay && { cashClose: { $exists: false } }),
            },
            ops,
            { returnDocument: 'after' },
          );
          if (doc) return toTicket(doc);
          if (attempt === RETRY_ATTEMPTS) {
            throw new ApiError(409, 'conflict', 'El ticket cambió mientras se guardaba');
          }
        } catch (error) {
          if (!isDuplicateKey(error) || attempt === RETRY_ATTEMPTS) throw error;
        }
      }
    },
  );

  /**
   * Voids a ticket sold by mistake: it keeps its number and stays listed, but no cash close,
   * dashboard or export counts it. Its units go back to the stock and a voucher it was paid with
   * gets that amount back. The number typed again (`number`) must be the ticket's own. Only while
   * no cash close has taken it in, and never an exchange ticket or one with units given back.
   */
  app.post(
    '/tickets/:id/void',
    {
      schema: {
        params: z.object({ id: ObjectIdString }),
        body: VoidTicketSchema,
        response: { 200: TicketSchema },
      },
    },
    async (request) => {
      const _id = new ObjectId(request.params.id);
      const existing = await c.tickets.findOne({ _id });
      if (!existing) throw new ApiError(404, 'not_found', 'El ticket no existe');
      if (request.body.number !== existing.number) {
        throw new ApiError(400, 'validation_error', 'El número no es el de este ticket');
      }
      const blocked = voidBlock(toTicket(existing));
      if (blocked) throw new ApiError(409, 'conflict', blocked);

      const now = new Date();
      // The same checks, at the moment of writing: a close or an exchange may get there first.
      const doc = await c.tickets.findOneAndUpdate(
        {
          _id,
          voidedAt: { $exists: false },
          cashClose: { $exists: false },
          exchangeOf: { $exists: false },
          'lines.returnedQuantity': { $not: { $gt: 0 } },
        },
        { $set: { voidedAt: now } },
        { returnDocument: 'after' },
      );
      if (!doc) {
        throw new ApiError(
          409,
          'conflict',
          'El ticket cambió mientras se anulaba: ábrelo de nuevo',
        );
      }

      await Promise.all([
        ...doc.lines.map((line) =>
          c.products.updateOne(
            { _id: line.productId },
            { $inc: { quantity: line.quantity }, $set: { updatedAt: now } },
          ),
        ),
        doc.voucherPaid &&
          c.vouchers.updateOne(
            { code: doc.voucherPaid.code },
            {
              $inc: { balanceCents: doc.voucherPaid.amountCents },
              $pull: { redemptions: { ticketId: doc._id } },
            },
          ),
      ]);
      return toTicket(doc);
    },
  );

  /**
   * Undoes a void: the ticket counts again (in the next cash close, since a voided ticket never
   * entered one), its units leave the stock again and a voucher it was paid with is charged again.
   * 409 if it is not voided, if a product no longer has enough units or if the voucher no longer
   * has the balance; then nothing changes.
   */
  app.post(
    '/tickets/:id/reopen',
    {
      schema: { params: z.object({ id: ObjectIdString }), response: { 200: TicketSchema } },
    },
    async (request) => {
      const _id = new ObjectId(request.params.id);
      const existing = await c.tickets.findOne({ _id });
      if (!existing) throw new ApiError(404, 'not_found', 'El ticket no existe');
      if (!existing.voidedAt) throw new ApiError(409, 'conflict', 'El ticket no está anulado');
      const ids = existing.lines.map((line) => line.productId);
      const found = await c.products.countDocuments({ _id: { $in: ids } });
      if (found !== new Set(ids.map((id) => id.toHexString())).size) {
        throw new ApiError(
          409,
          'conflict',
          'Un producto del ticket ya no existe en el stock: no se puede reabrir',
        );
      }

      const now = new Date();
      // The units, as a sale takes them: only while there are enough, putting back what was taken
      // if one line fails.
      const taken: TicketDoc['lines'] = [];
      const putBack = () =>
        Promise.all(
          taken.map((line) =>
            c.products.updateOne({ _id: line.productId }, { $inc: { quantity: line.quantity } }),
          ),
        );
      for (const line of existing.lines) {
        const { matchedCount } = await c.products.updateOne(
          { _id: line.productId, quantity: { $gte: line.quantity } },
          { $inc: { quantity: -line.quantity }, $set: { updatedAt: now } },
        );
        if (!matchedCount) {
          await putBack();
          throw new ApiError(
            409,
            'conflict',
            `No hay suficiente stock de «${line.name}» para reabrir el ticket`,
          );
        }
        taken.push(line);
      }

      const paid = existing.voucherPaid;
      let charged = false;
      const refund = async () => {
        if (!charged || !paid) return;
        await c.vouchers.updateOne(
          { code: paid.code },
          { $inc: { balanceCents: paid.amountCents }, $pull: { redemptions: { ticketId: _id } } },
        );
      };
      if (paid) {
        const { matchedCount } = await c.vouchers.updateOne(
          { code: paid.code, balanceCents: { $gte: paid.amountCents } },
          {
            $inc: { balanceCents: -paid.amountCents },
            $push: {
              redemptions: {
                ticketId: _id,
                number: existing.number,
                amountCents: paid.amountCents,
                createdAt: existing.createdAt,
              },
            },
          },
        );
        if (!matchedCount) {
          await putBack();
          throw new ApiError(
            409,
            'conflict',
            `El vale ${paid.code} ya no tiene saldo para pagar este ticket`,
          );
        }
        charged = true;
      }

      const doc = await c.tickets.findOneAndUpdate(
        { _id, voidedAt: { $exists: true } },
        { $unset: { voidedAt: '' } },
        { returnDocument: 'after' },
      );
      if (!doc) {
        await putBack();
        await refund();
        throw new ApiError(
          409,
          'conflict',
          'El ticket cambió mientras se reabría: ábrelo de nuevo',
        );
      }
      return toTicket(doc);
    },
  );

  /** Units sold per product over every ticket, best seller first. */
  app.get(
    '/sales/top-products',
    { schema: { response: { 200: z.array(ProductSalesSchema) } } },
    async () => {
      const rows = await c.tickets
        .aggregate<{ _id: ObjectId; units: number }>([
          { $match: { voidedAt: { $exists: false } } },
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
