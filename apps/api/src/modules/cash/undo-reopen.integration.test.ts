import type { CashClose, CashMovement, Product, Ticket } from '@rayrecords/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { createHarness, exactCount as exactly, type Harness } from '../../test/harness';

const h = await createHarness();

describe.skipIf(!h)('undoing the reopening of a close (integration)', () => {
  const { call, createProduct, currentCash: current } = h ?? ({} as Harness);

  afterAll(async () => {
    await h?.close();
  });

  let product: Product;
  const sell = (body: Record<string, unknown> = {}) => h!.sell(product.id, 1, body);
  const close = (body: Record<string, unknown>) => call('POST', '/cash-closes', body);
  const reopen = (target: CashClose) => call('POST', `/cash-closes/${target.id}/reopen`, {});
  const undo = (target: CashClose) => call('POST', `/cash-closes/${target.id}/undo-reopen`, {});
  const movements = async () => (await call('GET', '/cash-movements')).body as CashMovement[];

  let first: CashClose;
  let left: Ticket;

  it('leaves the close as it was, and what was sold since open', async () => {
    product = await createProduct('Deshacer', 100, 1000);
    await sell();
    await sell({ payment: 'card' });
    left = await sell();
    await call('POST', '/cash-movements', { type: 'in', reason: 'other', amountCents: 300 });
    const res = await close({
      counts: exactly(2300),
      keptCents: 1300,
      exclude: [left.id],
    });
    expect(res.status).toBe(201);
    first = res.body as CashClose;
    expect(first.withdrawnCents).toBe(1000);

    expect((await undo(first)).status).toBe(409);
    expect((await reopen(first)).status).toBe(200);
    await sell();
    expect((await movements()).some((m) => m.fromClose === first.number)).toBe(true);

    const res2 = await undo(first);
    expect(res2.status).toBe(200);
    const restored = res2.body as CashClose;
    expect(restored.reopenedAt).toBeUndefined();
    expect(restored.totals).toEqual(first.totals);
    expect(restored.revisions).toBeUndefined();

    // The withdrawal is gone, the movement is back in the close, and the till holds only what
    // was left out and what was sold since.
    expect(await movements()).toEqual([]);
    const till = await current();
    expect(till.reopened).toBeNull();
    expect(till.totals.tickets).toBe(2);
    expect(till.movements.count).toBe(0);
    expect(till.expectedCents).toBe(1300 - 1000 + 2000);
    const tickets = (await call('GET', `/tickets?close=${first.number}`)).body as Ticket[];
    expect(tickets).toHaveLength(2);

    // It is a close again: its count can be corrected.
    const fix = await call('POST', `/cash-closes/${first.id}/recount`, {
      counts: exactly(2300),
      keptCents: 1300,
      openingCents: 200,
    });
    expect(fix.status).toBe(200);
  });

  it('takes a ticket voided or paid otherwise while it was open as it is now', async () => {
    expect((await reopen(first)).status).toBe(200);
    const mine = ((await call('GET', '/tickets?state=open&limit=50')).body as Ticket[]).filter(
      (t) => t.id !== left.id && Date.parse(t.createdAt) <= Date.parse(first.createdAt),
    );
    const cash = mine.find((t) => t.payment !== 'card')!;
    const card = mine.find((t) => t.payment === 'card')!;
    expect((await call('PATCH', `/tickets/${card.id}`, { payment: 'cash' })).status).toBe(200);
    expect(
      (await call('POST', `/tickets/${cash.id}/void`, { number: cash.number, reason: 'test' }))
        .status,
    ).toBe(200);

    const res = await undo(first);
    expect(res.status).toBe(200);
    const redone = res.body as CashClose;
    expect(redone.reopenedAt).toBeUndefined();
    // The voided one still counts, as voided later; the card one is cash now.
    expect(redone.totals.tickets).toBe(2);
    expect(redone.totals.cashCents).toBe(2000);
    expect(redone.totals.cardCents).toBe(0);
    // The float, the cash of its tickets, the movement in and the cash of the one left out.
    expect(redone.expectedCents).toBe(200 + 2000 + 300 + 1000);
    expect(redone.countedCents).toBe(2300);
    expect(redone.differenceCents).toBe(-1200);
    expect(redone.withdrawnCents).toBe(1000);
    expect(redone.revisions?.at(-1)?.totals.cardCents).toBe(1000);
    expect(redone.voidedLater?.map((t) => t.number)).toEqual([cash.number]);
    expect(await movements()).toEqual([]);
  });
});
