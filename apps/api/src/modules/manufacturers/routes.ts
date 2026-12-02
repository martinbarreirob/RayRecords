import {
  CreateManufacturerSchema,
  ManufacturerSchema,
  ObjectIdString,
  UpdateManufacturerSchema,
  type Manufacturer,
} from '@rayrecords/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import type { ManufacturerDoc } from '../../db/documents';
import { ApiError } from '../../http/errors';
import { isDuplicateKey } from '../../http/mongo';
import { categoryNameKey } from '../categories/naming';

const IdParams = z.object({ id: ObjectIdString });

const OPTIONAL = ['contact', 'phone', 'email', 'taxId', 'notes', 'color', 'textColor'] as const;

/** A purchase counts once it has something on it: one started and left empty is not a purchase. */
const COUNTED = { 'lines.0': { $exists: true } } as const;

/** `purchaseCount` is how many purchases were made to it: it is counted, not stored. */
export function toManufacturer(doc: ManufacturerDoc, purchaseCount: number): Manufacturer {
  const { _id, nameKey: _nameKey, createdAt, updatedAt, ...rest } = doc;
  return {
    id: _id.toHexString(),
    ...rest,
    purchaseCount,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
  };
}

export const manufacturersRoutes: FastifyPluginAsyncZod = async (app) => {
  const c = app.data;

  /** Every manufacturer, sorted by name, with how many purchases were made to it. */
  app.get(
    '/manufacturers',
    { schema: { response: { 200: z.array(ManufacturerSchema) } } },
    async () => {
      const [docs, counts] = await Promise.all([
        c.manufacturers.find().sort({ nameKey: 1 }).toArray(),
        c.purchases
          .aggregate<{ _id: ObjectId; count: number }>([
            { $match: { manufacturerId: { $ne: null }, ...COUNTED } },
            { $group: { _id: '$manufacturerId', count: { $sum: 1 } } },
          ])
          .toArray(),
      ]);
      const countOf = new Map(counts.map(({ _id, count }) => [_id.toHexString(), count]));
      return docs.map((doc) => toManufacturer(doc, countOf.get(doc._id.toHexString()) ?? 0));
    },
  );

  app.post(
    '/manufacturers',
    { schema: { body: CreateManufacturerSchema, response: { 201: ManufacturerSchema } } },
    async (request, reply) => {
      const now = new Date();
      const doc: ManufacturerDoc = {
        _id: new ObjectId(),
        name: request.body.name,
        ...Object.fromEntries(
          OPTIONAL.flatMap((key) => {
            const value = request.body[key];
            return value === undefined ? [] : [[key, value]];
          }),
        ),
        nameKey: categoryNameKey(request.body.name),
        createdAt: now,
        updatedAt: now,
      };
      try {
        await c.manufacturers.insertOne(doc);
      } catch (error) {
        if (isDuplicateKey(error)) {
          throw new ApiError(409, 'conflict', `Ya existe el proveedor «${doc.name}»`);
        }
        throw error;
      }
      return reply.status(201).send(toManufacturer(doc, 0));
    },
  );

  app.patch(
    '/manufacturers/:id',
    {
      schema: {
        params: IdParams,
        body: UpdateManufacturerSchema,
        response: { 200: ManufacturerSchema },
      },
    },
    async (request) => {
      const { name } = request.body;
      const set: Partial<ManufacturerDoc> = { updatedAt: new Date() };
      const unset: Record<string, ''> = {};
      if (name !== undefined) {
        set.name = name;
        set.nameKey = categoryNameKey(name);
      }
      for (const key of OPTIONAL) {
        const value = request.body[key];
        if (value === null) unset[key] = '';
        else if (value !== undefined) set[key] = value;
      }
      try {
        const doc = await c.manufacturers.findOneAndUpdate(
          { _id: new ObjectId(request.params.id) },
          { $set: set, ...(Object.keys(unset).length > 0 && { $unset: unset }) },
          { returnDocument: 'after' },
        );
        if (!doc) throw new ApiError(404, 'not_found', 'El proveedor no existe');
        const count = await c.purchases.countDocuments({ manufacturerId: doc._id, ...COUNTED });
        return toManufacturer(doc, count);
      } catch (error) {
        if (isDuplicateKey(error)) {
          throw new ApiError(409, 'conflict', `Ya existe el proveedor «${name}»`);
        }
        throw error;
      }
    },
  );

  /**
   * Deleting a manufacturer never deletes products or purchases: its products are left without
   * one and its purchases keep the name they were recorded with.
   */
  app.delete(
    '/manufacturers/:id',
    { schema: { params: IdParams, response: { 204: z.null() } } },
    async (request, reply) => {
      const _id = new ObjectId(request.params.id);
      const { deletedCount } = await c.manufacturers.deleteOne({ _id });
      if (!deletedCount) throw new ApiError(404, 'not_found', 'El proveedor no existe');
      await Promise.all([
        c.products.updateMany({ manufacturerId: _id }, { $set: { manufacturerId: null } }),
        c.purchases.updateMany({ manufacturerId: _id }, { $set: { manufacturerId: null } }),
      ]);
      return reply.status(204).send(null);
    },
  );
};
