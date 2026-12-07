import type { CashClose, Product } from '@rayrecords/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { createHarness, exactCount as exactly, type Harness } from '../../test/harness';

const h = await createHarness();

describe.skipIf(!h)('correcting the count of a close (integration)', () => {
  const { call, createProduct, currentCash: current, closeTill } = h ?? ({} as Harness);

  afterAll(async () => {
    await h?.close();
  });

  let product: Product;
  const sell = (body: Record<string, unknown> = {}) => h!.sell(product.id, 1, body);
  const recount = (close: CashClose, body: Record<string, unknown>) =>
    call('POST', `/cash-closes/${close.id}/recount`, body);

  let first: CashClose;

  it('corrects the count of the last close and keeps what it said before', async () => {
    product = await createProduct('Recontar', 100, 1000);
    await sell();
    await sell({ payment: 'card' });
    // Counted 9 € of the 10 € expected, kept 5 €: 4 € to the bank.
    const res = await call('POST', '/cash-closes', {
      counts: exactly(900),
      keptCents: 500,
      note: 'Falta un euro',
    });
    expect(res.status).toBe(201);
    first = res.body as CashClose;
    expect(first.differenceCents).toBe(-100);
    expect((await current()).openingCents).toBe(500);

    const fixed = await recount(first, {
      counts: [
        { valueCents: 500, quantity: 1 },
        { valueCents: 200, quantity: 0 },
        { valueCents: 100, quantity: 5 },
      ],
      keptCents: 800,
      note: 'Recontado: cuadra',
      reason: 'Se contó mal',
    });
    expect(fixed.status).toBe(200);
    const close = fixed.body as CashClose;
    expect(close.id).toBe(first.id);
    expect(close.number).toBe(first.number);
    expect(close.counts).toEqual([
      { valueCents: 500, quantity: 1 },
      { valueCents: 100, quantity: 5 },
    ]);
    expect(close.countedCents).toBe(1000);
    expect(close.differenceCents).toBe(0);
    expect(close.keptCents).toBe(800);
    expect(close.withdrawnCents).toBe(200);
    expect(close.note).toBe('Recontado: cuadra');
    expect(close.revision).toBe(2);
    expect(close.correctedAt).toEqual(expect.any(String));
    // What it took in and its day do not change.
    expect(close.totals).toEqual(first.totals);
    expect(close.expectedCents).toBe(first.expectedCents);
    expect(close.since).toBe(first.since);
    expect(close.createdAt).toBe(first.createdAt);
    expect(close.revisions).toHaveLength(1);
    expect(close.revisions![0]).toMatchObject({
      revision: 1,
      countedCents: 900,
      differenceCents: -100,
      keptCents: 500,
      withdrawnCents: 400,
      note: 'Falta un euro',
      createdAt: first.createdAt,
      recountedAt: close.correctedAt,
      recountReason: 'Se contó mal',
    });
    expect(close.revisions![0]!.reopenedAt).toBeUndefined();

    const stored = (await call('GET', `/cash-closes/${first.id}`)).body as CashClose;
    expect(stored).toEqual(close);
    // The tickets stay in the close.
    expect((await call('GET', `/tickets?close=${first.number}`)).body).toHaveLength(2);
  });

  it('starts the next period from the new float', async () => {
    const till = await current();
    expect(till.openingCents).toBe(800);
    expect(till.expectedCents).toBe(800);
    expect(till.lastClose?.number).toBe(first.number);
  });

  it('applies the rules of closing', async () => {
    const counts = exactly(1000);
    const over = await recount(first, { counts, keptCents: 1001 });
    expect(over.status).toBe(400);
    expect(over.body.error.message).toMatch(/más de lo que se ha contado/);

    const unexplained = await recount(first, { counts: exactly(700), keptCents: 0, note: ' ' });
    expect(unexplained.status).toBe(400);
    expect(unexplained.body.error.message).toMatch(/motivo del descuadre/);

    const repeated = await recount(first, {
      counts: [
        { valueCents: 100, quantity: 1 },
        { valueCents: 100, quantity: 2 },
      ],
      keptCents: 0,
    });
    expect(repeated.status).toBe(400);

    const missing = await call('POST', '/cash-closes/0123456789abcdef01234567/recount', {
      counts,
      keptCents: 0,
    });
    expect(missing.status).toBe(404);

    // None of them changed it.
    const stored = (await call('GET', `/cash-closes/${first.id}`)).body as CashClose;
    expect(stored.revision).toBe(2);
    expect(stored.keptCents).toBe(800);
  });

  it('corrects again on top of the last correction', async () => {
    const res = await recount(first, { counts: exactly(1000), keptCents: 1000 });
    expect(res.status).toBe(200);
    const close = res.body as CashClose;
    expect(close.revision).toBe(3);
    expect(close.withdrawnCents).toBe(0);
    expect(close.note).toBe('');
    expect(close.revisions?.map((r) => r.revision)).toEqual([1, 2]);
    expect(close.revisions![1]).toMatchObject({
      keptCents: 800,
      correctedAt: expect.any(String),
      recountReason: '',
    });
    expect((await current()).openingCents).toBe(1000);
  });

  it('needs what stays to cover the cash of the tickets left out', async () => {
    const left = await sell();
    const kept = 1000;
    // The float of 10 € plus the ticket left out: 20 € in the drawer, 10 € of them for the next.
    const res = await closeTill({ keptCents: kept + 1000, exclude: [left.id] });
    expect(res.status).toBe(201);
    const second = res.body;
    expect(second.deferredCents).toBe(1000);

    const short = await recount(second, { counts: exactly(2000), keptCents: 500 });
    expect(short.status).toBe(400);
    expect(short.body.error.message).toMatch(/al menos 10,00 €/);

    const ok = await recount(second, { counts: exactly(2000), keptCents: 1500 });
    expect(ok.status).toBe(200);
    expect((ok.body as CashClose).deferredTickets).toEqual([left.number]);
    // The float of the next period leaves out the cash of the ticket it counts again.
    expect((await current()).openingCents).toBe(500);
  });

  it('refuses a close that is not the last one', async () => {
    const res = await recount(first, { counts: exactly(1000), keptCents: 0 });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/último cierre/);
  });

  it('refuses a reopened close', async () => {
    const [last] = (await call('GET', '/cash-closes?limit=1')).body as CashClose[];
    const reopened = await call('POST', `/cash-closes/${last!.id}/reopen`, {});
    expect(reopened.status).toBe(200);
    const res = await recount(last!, { counts: exactly(2000), keptCents: 1500 });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/reabierto/);
  });
});
