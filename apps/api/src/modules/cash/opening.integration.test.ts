import type { CashClose, Product } from '@rayrecords/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { createHarness, exactCount as exactly, type Harness } from '../../test/harness';

const h = await createHarness();

describe.skipIf(!h)('the float of a close and a count given as a total (integration)', () => {
  const { call, createProduct, currentCash: current } = h ?? ({} as Harness);

  afterAll(async () => {
    await h?.close();
  });

  let product: Product;
  const sell = () => h!.sell(product.id, 1);
  const close = (body: Record<string, unknown>) => call('POST', '/cash-closes', body);
  const recount = (target: CashClose, body: Record<string, unknown>) =>
    call('POST', `/cash-closes/${target.id}/recount`, body);

  let first: CashClose;
  let second: CashClose;

  it('closes counting the total alone, with no notes or coins', async () => {
    product = await createProduct('Fondo', 100, 1000);
    await sell();
    const res = await close({ counts: [], countedCents: 1000, keptCents: 1000 });
    expect(res.status).toBe(201);
    first = res.body as CashClose;
    expect(first.counts).toEqual([]);
    expect(first.countedCents).toBe(1000);
    expect(first.differenceCents).toBe(0);
    expect(first.carriedCents).toBeUndefined();

    const till = await current();
    expect(till.openingCents).toBe(1000);
    expect(till.carriedCents).toBe(1000);
  });

  it('refuses a count given both ways', async () => {
    const res = await close({ counts: exactly(1000), countedCents: 1000, keptCents: 0 });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/no las dos cosas/);
  });

  it('starts from another float when the close gives one, and keeps what the last one left', async () => {
    await sell();
    // The last close left 10 €; 4 € paid an invoice before the day started: the float is 6 €.
    const res = await close({ counts: [], countedCents: 1600, keptCents: 600, openingCents: 600 });
    expect(res.status).toBe(201);
    second = res.body as CashClose;
    expect(second.openingCents).toBe(600);
    expect(second.carriedCents).toBe(1000);
    expect(second.expectedCents).toBe(1600);
    expect(second.differenceCents).toBe(0);
    expect(second.withdrawnCents).toBe(1000);

    // The next period starts from what this one left, as always.
    const till = await current();
    expect(till.openingCents).toBe(600);
    expect(till.carriedCents).toBe(600);
  });

  it('stores no float of its own when the one given is what the last close left', async () => {
    await sell();
    const res = await close({ counts: exactly(1600), keptCents: 600, openingCents: 600 });
    expect(res.status).toBe(201);
    second = res.body as CashClose;
    expect(second.openingCents).toBe(600);
    expect(second.carriedCents).toBeUndefined();
  });

  it('corrects the float of the last close, and back', async () => {
    // It turned out the drawer started with 5 €: expected 15 €, counted 16 €.
    const res = await recount(second, { counts: exactly(1600), keptCents: 600, openingCents: 500 });
    expect(res.status).toBe(200);
    const fixed = res.body as CashClose;
    expect(fixed.openingCents).toBe(500);
    expect(fixed.carriedCents).toBe(600);
    expect(fixed.expectedCents).toBe(1500);
    expect(fixed.differenceCents).toBe(100);
    expect(fixed.revisions![0]).toMatchObject({ openingCents: 600, expectedCents: 1600 });
    expect(fixed.revisions![0]!.carriedCents).toBeUndefined();

    const back = await recount(fixed, {
      counts: [],
      countedCents: 1600,
      keptCents: 600,
      openingCents: 600,
    });
    expect(back.status).toBe(200);
    const again = back.body as CashClose;
    expect(again.openingCents).toBe(600);
    expect(again.carriedCents).toBeUndefined();
    expect(again.expectedCents).toBe(1600);
    expect(again.counts).toEqual([]);
    expect(again.revisions![1]).toMatchObject({ openingCents: 500, carriedCents: 600 });
  });

  it('keeps the float of a reopened close when it is closed again', async () => {
    await sell();
    const res = await close({ counts: exactly(1100), keptCents: 0, openingCents: 100 });
    expect(res.status).toBe(201);
    const third = res.body as CashClose;
    expect(third.carriedCents).toBe(600);

    expect((await call('POST', `/cash-closes/${third.id}/reopen`, {})).status).toBe(200);
    const till = await current();
    expect(till.openingCents).toBe(100);
    expect(till.carriedCents).toBe(600);

    const again = await close({ counts: exactly(till.expectedCents), keptCents: 0 });
    expect(again.status).toBe(201);
    expect(again.body).toMatchObject({
      number: third.number,
      openingCents: 100,
      carriedCents: 600,
    });

    // Closed again with the float it was carried, it no longer has one of its own.
    expect((await call('POST', `/cash-closes/${third.id}/reopen`, {})).status).toBe(200);
    const plain = await close({
      counts: exactly((await current()).expectedCents + 500),
      keptCents: 0,
      openingCents: 600,
    });
    expect(plain.status).toBe(201);
    expect(plain.body.openingCents).toBe(600);
    expect(plain.body.carriedCents).toBeUndefined();
  });
});
