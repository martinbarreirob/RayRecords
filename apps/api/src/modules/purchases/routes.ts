import {
  CreatePurchaseSchema,
  DEFAULT_VAT_RATE,
  DateOnlySchema,
  ObjectIdString,
  PurchaseSchema,
  vatBreakdown,
  withVat,
  type Purchase,
} from '@rayrecords/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import type { PurchaseDoc } from '../../db/documents';
import { ApiError } from '../../http/errors';
import { isDuplicateKey } from '../../http/mongo';

/** How many times a purchase retries when another one takes its number first. */
const NUMBER_ATTEMPTS = 5;

const IdParams = z.object({ id: ObjectIdString });

function toPurchase(doc: PurchaseDoc): Purchase {
  const { _id, manufacturerId, lines, createdAt, ...rest } = doc;
  return {
    id: _id.toHexString(),
    ...rest,
    manufacturerId: manufacturerId?.toHexString() ?? null,
    lines: lines.map((line) => ({ ...line, productId: line.productId.toHexString() })),
    createdAt: createdAt.toISOString(),
  };
}

/** Base, VAT and total of some lines: the VAT is worked out once per rate, like on an invoice. */
export function purchaseTotals(
  lines: readonly { quantity: number; unitCostCents: number; vatRate: number }[],
): Pick<PurchaseDoc, 'baseCents' | 'vatCents' | 'totalCents'> {
  const byRate = vatBreakdown(
    lines.map((line) => ({
      rate: line.vatRate,
      grossCents: withVat(line.quantity * line.unitCostCents, line.vatRate),
    })),
  );
  const baseCents = lines.reduce((sum, line) => sum + line.quantity * line.unitCostCents, 0);
  const totalCents = byRate.reduce((sum, row) => sum + row.totalCents, 0);
  return { baseCents, vatCents: totalCents - baseCents, totalCents };
}

export const purchasesRoutes: FastifyPluginAsyncZod = async (app) => {
  const c = app.data;

  /**
   * Newest first. `from` and `to` are the days the goods arrived, both included; either can be
   * left out. `manufacturer` keeps the purchases of one.
   */
  app.get(
    '/purchases',
    {
      schema: {
        querystring: z.object({
          limit: z.coerce.number().int().min(1).max(500).default(200),
          from: DateOnlySchema.optional(),
          to: DateOnlySchema.optional(),
          manufacturer: ObjectIdString.optional(),
        }),
        response: { 200: z.array(PurchaseSchema) },
      },
    },
    async (request) => {
      const { limit, from, to, manufacturer } = request.query;
      const docs = await c.purchases
        .find({
          ...((from || to) && { date: { ...(from && { $gte: from }), ...(to && { $lte: to }) } }),
          ...(manufacturer && { manufacturerId: new ObjectId(manufacturer) }),
        })
        .sort({ date: -1, number: -1 })
        .limit(limit)
        .toArray();
      return docs.map(toPurchase);
    },
  );

  /**
   * Records what a manufacturer delivered: the units go into the stock and the cost of each line
   * becomes the cost of its product. A product with no manufacturer yet gets this one.
   */
  app.post(
    '/purchases',
    { schema: { body: CreatePurchaseSchema, response: { 201: PurchaseSchema } } },
    async (request, reply) => {
      const { manufacturerId, date, reference, notes } = request.body;

      const manufacturer = manufacturerId
        ? await c.manufacturers.findOne({ _id: new ObjectId(manufacturerId) })
        : null;
      if (manufacturerId && !manufacturer) {
        throw new ApiError(400, 'validation_error', 'El proveedor no existe');
      }

      // The same product on two lines counts once: the quantities add up and the last cost wins.
      const wanted = new Map<string, { quantity: number; unitCostCents: number }>();
      for (const line of request.body.lines) {
        const quantity = (wanted.get(line.productId)?.quantity ?? 0) + line.quantity;
        wanted.set(line.productId, { quantity, unitCostCents: line.unitCostCents });
      }
      const ids = [...wanted.keys()].map((id) => new ObjectId(id));
      const products = await c.products.find({ _id: { $in: ids } }).toArray();
      if (products.length !== ids.length) {
        throw new ApiError(400, 'validation_error', 'Un producto de la compra ya no existe');
      }
      const byId = new Map(products.map((product) => [product._id.toHexString(), product]));
      const lines: PurchaseDoc['lines'] = [...wanted].map(([id, line]) => {
        const product = byId.get(id)!;
        return {
          productId: product._id,
          name: product.name,
          ...(product.sku !== undefined && { sku: product.sku }),
          quantity: line.quantity,
          unitCostCents: line.unitCostCents,
          vatRate: product.vatRate ?? DEFAULT_VAT_RATE,
        };
      });

      const now = new Date();
      let doc: PurchaseDoc | undefined;
      for (let attempt = 1; !doc; attempt++) {
        const last = await c.purchases.findOne(
          {},
          { sort: { number: -1 }, projection: { number: 1 } },
        );
        const candidate: PurchaseDoc = {
          _id: new ObjectId(),
          number: (last?.number ?? 0) + 1,
          manufacturerId: manufacturer?._id ?? null,
          manufacturerName: manufacturer?.name ?? '',
          date,
          ...(reference !== undefined && { reference }),
          ...(notes !== undefined && { notes }),
          lines,
          ...purchaseTotals(lines),
          createdAt: now,
        };
        try {
          await c.purchases.insertOne(candidate);
          doc = candidate;
        } catch (error) {
          if (!isDuplicateKey(error) || attempt === NUMBER_ATTEMPTS) throw error;
        }
      }

      // The purchase is on record: now the stock. Adding units cannot fail for lack of anything.
      await Promise.all(
        lines.map((line) =>
          c.products.updateOne({ _id: line.productId }, [
            {
              $set: {
                quantity: { $add: ['$quantity', line.quantity] },
                costCents: line.unitCostCents,
                updatedAt: now,
                ...(manufacturer && {
                  manufacturerId: { $ifNull: ['$manufacturerId', manufacturer._id] },
                }),
              },
            },
          ]),
        ),
      );
      return reply.status(201).send(toPurchase(doc));
    },
  );

  /**
   * Undoes a purchase recorded by mistake: its units leave the stock again. It is refused when
   * some of them were already sold (the stock would go below zero); costs are left as they are.
   */
  app.delete(
    '/purchases/:id',
    { schema: { params: IdParams, response: { 204: z.null() } } },
    async (request, reply) => {
      const _id = new ObjectId(request.params.id);
      const doc = await c.purchases.findOne({ _id });
      if (!doc) throw new ApiError(404, 'not_found', 'La compra no existe');

      const now = new Date();
      const taken: PurchaseDoc['lines'] = [];
      for (const line of doc.lines) {
        const product = await c.products.findOne(
          { _id: line.productId },
          { projection: { _id: 1 } },
        );
        // A product deleted since has no stock to take back.
        if (!product) continue;
        const { matchedCount } = await c.products.updateOne(
          { _id: line.productId, quantity: { $gte: line.quantity } },
          { $inc: { quantity: -line.quantity }, $set: { updatedAt: now } },
        );
        if (!matchedCount) {
          await Promise.all(
            taken.map((done) =>
              c.products.updateOne({ _id: done.productId }, { $inc: { quantity: done.quantity } }),
            ),
          );
          throw new ApiError(
            409,
            'conflict',
            `No se puede anular: ya no quedan en stock las unidades de «${line.name}»`,
          );
        }
        taken.push(line);
      }
      await c.purchases.deleteOne({ _id });
      return reply.status(204).send(null);
    },
  );
};
