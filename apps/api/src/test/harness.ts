import type { CashClose, CurrentCash, Product, Ticket } from '@rayrecords/shared';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app';
import { connectDatabase, type Database } from '../db/client';
import { ensureIndexes } from '../db/indexes';
import { SESSION_COOKIE } from '../modules/auth/sessions';
import { upsertUser } from '../modules/auth/users';

const MONGO_URI = process.env.MONGO_URI ?? 'mongodb://127.0.0.1:27017';
const PASSWORD = 'a long test password';

export interface Harness {
  app: FastifyInstance;
  database: Database;
  /** `cookie` header of an already signed-in session. */
  cookie: string;
  /** Authenticated request. */
  call: (
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    payload?: unknown,
  ) => Promise<{ status: number; body: any }>;
  /** A product in the stock, at no cost. */
  createProduct: (name: string, quantity: number, priceCents: number) => Promise<Product>;
  /** The units a product has left; `undefined` when it does not exist. */
  quantityOf: (productId: string) => Promise<number | undefined>;
  /** Sells `quantity` units of one product, with the rest of the body given (`POST /tickets`). */
  sell: (productId: string, quantity?: number, body?: Record<string, unknown>) => Promise<Ticket>;
  /** What the open till adds up to (`GET /cash/current`). */
  currentCash: () => Promise<CurrentCash>;
  /** Closes the till counting exactly what it expects and keeping nothing, with the body given. */
  closeTill: (body?: Record<string, unknown>) => Promise<{ status: number; body: CashClose }>;
  /** Creates another user in the same database and signs them in (see `createUser`). */
  createUser: (username: string, dataPrefix?: string) => Promise<TestUser>;
  close: () => Promise<void>;
}

export interface TestUser {
  /** `cookie` header of the user's signed-in session. */
  cookie: string;
  call: Harness['call'];
}

/** A count of `cents` in one-cent coins: enough for a test, whatever the amount. */
export function exactCount(cents: number): { valueCents: number; quantity: number }[] {
  return cents > 0 ? [{ valueCents: 1, quantity: cents }] : [];
}

/**
 * Tries to set up an integration environment against a real Mongo, in a temporary database dropped
 * on close. Returns `null` when no Mongo is reachable (tests are skipped with `describe.skipIf`).
 */
export async function createHarness(): Promise<Harness | null> {
  const dbName = `rayrecords_test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  let database: Database;
  try {
    database = await connectDatabase({ mongoUri: MONGO_URI, mongoDb: dbName });
    await database.db.command({ ping: 1 });
  } catch {
    return null;
  }

  await ensureIndexes(database.collections);
  await upsertUser(database.collections, 'martin', PASSWORD);
  const app = await buildApp({ config: { nodeEnv: 'test', logLevel: 'silent' }, database });

  const signIn = async (username: string): Promise<TestUser> => {
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username, password: PASSWORD },
    });
    const cookie = `${SESSION_COOKIE}=${login.cookies.find((c) => c.name === SESSION_COOKIE)!.value}`;
    return {
      cookie,
      call: async (method, url, payload) => {
        const response = await app.inject({
          method,
          url: `/api${url}`,
          headers: { cookie },
          ...(payload !== undefined && { payload: payload as object }),
        });
        const text = response.body;
        return { status: response.statusCode, body: text ? JSON.parse(text) : null };
      },
    };
  };

  const main = await signIn('martin');
  const { call } = main;
  const currentCash = async () => (await call('GET', '/cash/current')).body as CurrentCash;

  return {
    app,
    database,
    cookie: main.cookie,
    call,
    createProduct: async (name, quantity, priceCents) =>
      (await call('POST', '/stock/products', { name, quantity, priceCents, costCents: 0 }))
        .body as Product,
    quantityOf: async (productId) =>
      ((await call('GET', '/stock/products')).body as Product[]).find((p) => p.id === productId)
        ?.quantity,
    sell: async (productId, quantity = 1, body = {}) =>
      (await call('POST', '/tickets', { lines: [{ productId, quantity }], ...body }))
        .body as Ticket,
    currentCash,
    closeTill: async (body = {}) =>
      call('POST', '/cash-closes', {
        counts: exactCount((await currentCash()).expectedCents),
        keptCents: 0,
        ...body,
      }),
    createUser: async (username, dataPrefix) => {
      await upsertUser(
        database.collections,
        username,
        PASSWORD,
        dataPrefix !== undefined ? { dataPrefix } : {},
      );
      return signIn(username);
    },
    close: async () => {
      await app.close();
      await database.db.dropDatabase();
      await database.close();
    },
  };
}
