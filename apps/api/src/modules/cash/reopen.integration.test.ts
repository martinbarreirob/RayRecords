import type { CashClose, CashMovement, Product, Ticket } from '@rayrecords/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { createHarness, exactCount as exactly, type Harness } from '../../test/harness';

const h = await createHarness();

describe.skipIf(!h)('reopened closes and tickets left out (integration)', () => {
  const { call, createProduct, currentCash: current, closeTill } = h ?? ({} as Harness);

  afterAll(async () => {
    await h?.close();
  });

  let product: Product;
  const sell = (body: Record<string, unknown> = {}) => h!.sell(product.id, 1, body);
  const close = (body: Record<string, unknown>) => call('POST', '/cash-closes', body);

  let first: CashClose;
  let left: Ticket;

  it('leaves tickets out of a close: they wait for the next one, their cash in the drawer', async () => {
    product = await createProduct('Reabrir', 100, 1000);
    await sell();
    await sell({ payment: 'card' });
    left = await sell();

    const till = await current();
    expect(till.expectedCents).toBe(2000);

    // What stays must cover the cash of the ticket left out.
    const short = await close({ counts: exactly(2000), keptCents: 500, exclude: [left.id] });
    expect(short.status).toBe(400);

    const res = await close({ counts: exactly(2000), keptCents: 1500, exclude: [left.id] });
    expect(res.status).toBe(201);
    first = res.body as CashClose;
    expect(first.totals.tickets).toBe(2);
    expect(first.totals.cashCents).toBe(1000);
    expect(first.expectedCents).toBe(2000);
    expect(first.differenceCents).toBe(0);
    expect(first.withdrawnCents).toBe(500);
    expect(first.deferredTickets).toEqual([left.number]);
    expect(first.deferredCents).toBe(1000);

    const listed = (await call('GET', `/tickets?close=${first.number}`)).body as Ticket[];
    expect(listed).toHaveLength(2);
    const open = (await call('GET', '/tickets?state=open')).body as Ticket[];
    expect(open.map((t) => t.number)).toEqual([left.number]);

    // The next period starts from what stayed minus the cash it keeps for that ticket.
    const next = await current();
    expect(next.openingCents).toBe(500);
    expect(next.expectedCents).toBe(1500);
    expect(next.reopened).toBeNull();
  });

  it('reopens only the last close, and gives back its tickets and movements', async () => {
    await call('POST', '/cash-movements', { type: 'in', reason: 'bank_change', amountCents: 300 });
    const res = await call('POST', `/cash-closes/${first.id}/reopen`, {
      reason: 'Faltaba un ticket',
    });
    expect(res.status).toBe(200);
    expect((res.body as CashClose).reopenedAt).toEqual(expect.any(String));
    expect((res.body as CashClose).reopenReason).toBe('Faltaba un ticket');

    const again = await call('POST', `/cash-closes/${first.id}/reopen`, {});
    expect(again.status).toBe(409);

    const till = await current();
    expect(till.reopened?.number).toBe(first.number);
    expect(till.lastClose).toBeNull();
    expect(till.openingCents).toBe(0);
    expect(till.totals.tickets).toBe(3);
    // Sales 2000 in cash, 300 brought in, 500 taken to the bank by the close.
    expect(till.expectedCents).toBe(2000 + 300 - 500);

    const movements = (await call('GET', '/cash-movements')).body as CashMovement[];
    const withdrawal = movements.find((m) => m.fromClose === first.number)!;
    expect(withdrawal).toMatchObject({ type: 'out', amountCents: 500, reason: 'bank_deposit' });
    const remove = await call('DELETE', `/cash-movements/${withdrawal.id}`);
    expect(remove.status).toBe(409);

    // The tickets are open again: a payment can change.
    const [ticket] = (await call('GET', `/tickets?close=${first.number}`)).body as Ticket[];
    expect(ticket).toBeUndefined();
  });

  it('saves the reopened close again under its number, keeping what it said before', async () => {
    await sell();
    const res = await closeTill();
    expect(res.status).toBe(201);
    const saved = res.body as CashClose;
    expect(saved.number).toBe(first.number);
    expect(saved.id).toBe(first.id);
    expect(saved.revision).toBe(2);
    expect(saved.reopenedAt).toBeUndefined();
    // It keeps its day; when it was closed again is apart.
    expect(saved.createdAt).toBe(first.createdAt);
    expect(saved.correctedAt).toEqual(expect.any(String));
    expect(Date.parse(saved.correctedAt!)).toBeGreaterThan(Date.parse(first.createdAt));
    expect(saved.deferredTickets).toBeUndefined();
    expect(saved.totals.tickets).toBe(4);
    expect(saved.revisions).toHaveLength(1);
    expect(saved.revisions![0]).toMatchObject({
      revision: 1,
      keptCents: 1500,
      createdAt: first.createdAt,
      reopenReason: 'Faltaba un ticket',
    });
    expect(saved.revisions![0]!.recountedAt).toBeUndefined();

    const closes = (await call('GET', '/cash-closes')).body as CashClose[];
    expect(closes).toHaveLength(1);
    const next = await current();
    expect(next.reopened).toBeNull();
    expect(next.lastClose?.number).toBe(first.number);
    expect(next.totals.tickets).toBe(0);
  });

  it('refuses to reopen a close that is not the last one', async () => {
    await sell();
    const second = (await closeTill()).body;
    expect(second.number).toBe(first.number + 1);
    const res = await call('POST', `/cash-closes/${first.id}/reopen`, {});
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/último cierre/);
  });
});
