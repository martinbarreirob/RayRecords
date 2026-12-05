import {
  DEFAULT_TIME_ZONE,
  DashboardLayoutSchema,
  DashboardQuerySchema,
  DashboardSchema,
  addDays,
  startOfDayIn,
  todayIn,
} from '@rayrecords/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { ObjectId } from 'mongodb';
import { summarize } from './summary';

export const dashboardRoutes: FastifyPluginAsyncZod = async (app) => {
  const c = app.data;

  /**
   * The management dashboard in one request: sales of the last `days` days (7, 30 or 90) against
   * the same span before, best sellers, sales by category and the state of the stock.
   */
  app.get(
    '/dashboard',
    { schema: { querystring: DashboardQuerySchema, response: { 200: DashboardSchema } } },
    async (request) => {
      const { days } = request.query;
      const now = new Date();
      const today = todayIn(DEFAULT_TIME_ZONE, now);
      // The period and the one before it; the newest tickets of all are among them, or there
      // are none (a shop with no sale in twice the period shows no recent tickets).
      const since = startOfDayIn(
        addDays(todayIn(DEFAULT_TIME_ZONE, now), -(2 * days - 1)),
        DEFAULT_TIME_ZONE,
      );
      const [tickets, products, purchases] = await Promise.all([
        c.tickets.find({ createdAt: { $gte: since }, voidedAt: { $exists: false } }).toArray(),
        c.products.find().toArray(),
        c.purchases.find({ date: { $gte: addDays(today, -(days - 1)), $lte: today } }).toArray(),
      ]);
      return summarize(tickets, products, days, DEFAULT_TIME_ZONE, now, purchases);
    },
  );

  /**
   * The arrangement of the dashboard (which widgets, in what order and at what size). It is a
   * preference of the user, kept on the account like the arrangement of the lists.
   */
  app.get(
    '/dashboard/layout',
    { schema: { response: { 200: DashboardLayoutSchema } } },
    async (request) => {
      const user = await app.db.collections.users.findOne(
        { _id: new ObjectId(request.user!.id) },
        { projection: { dashboardLayout: 1 } },
      );
      return { tiles: user?.dashboardLayout ?? [] };
    },
  );

  /** Replaces the whole arrangement; an empty one goes back to the default. */
  app.put(
    '/dashboard/layout',
    { schema: { body: DashboardLayoutSchema, response: { 200: DashboardLayoutSchema } } },
    async (request) => {
      // A widget appears once: the first mention wins.
      const seen = new Set<string>();
      const tiles = request.body.tiles.filter((tile) => !seen.has(tile.id) && seen.add(tile.id));
      await app.db.collections.users.updateOne(
        { _id: new ObjectId(request.user!.id) },
        { $set: { dashboardLayout: tiles } },
      );
      return { tiles };
    },
  );
};
