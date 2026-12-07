import { cashTotals, ticketDueCents, unitsLeft } from '@rayrecords/shared';
import { describe, expect, it } from 'vitest';
import { toTicket } from '../modules/sales/routes';
import { OPEN_TICKETS, buildCash } from './cash';
import { buildRectifications } from './rectifications';
import { createRng } from './rng';
import { buildStock } from './stock';

/** Midday, so "today" is the same day in the machine's time zone wherever the tests run. */
const NOW = new Date(2026, 10, 19, 12, 0, 0);
const build = () => {
  const stock = buildStock(NOW, createRng(2026));
  const cash = buildCash(stock.tickets, NOW);
  const rectifications = buildRectifications(stock.tickets, stock.products, cash.closes, NOW);
  return { ...stock, ...cash, rectifications };
};

describe('buildRectifications', () => {
  it('makes three, numbered R-1 to R-3, open in today’s till, and keeps the open tickets', () => {
    const { tickets, closes, rectifications } = build();
    expect(rectifications.map((r) => [r.series, r.number])).toEqual([
      ['R', 1],
      ['R', 2],
      ['R', 3],
    ]);
    expect(tickets.filter((ticket) => ticket.cashClose === undefined)).toHaveLength(OPEN_TICKETS);
    for (const r of rectifications) {
      expect(r.cashClose).toBeUndefined();
      expect(r.createdAt > closes.at(-1)!.createdAt).toBe(true);
      expect(r.createdAt.getTime()).toBeLessThanOrEqual(NOW.getTime());
    }
  });

  it('charges one, refunds one in cash and corrects a ticket an older close took in', () => {
    const { tickets, rectifications } = build();
    const [charge, cash, closed] = rectifications.map(toTicket);
    expect(charge!.totalCents).toBeGreaterThan(0);
    expect(cash!.totalCents).toBeLessThan(0);
    expect(cash!.payment).toBe('cash');
    expect(ticketDueCents(cash!)).toBe(cash!.totalCents);
    expect(closed!.payment).toBe('card');
    const original = tickets.find((t) => t._id.toHexString() === closed!.rectifies!.ticketId)!;
    expect(original.cashClose).toBe(1);

    const totals = cashTotals(rectifications.map(toTicket));
    expect(totals.rectifications).toBe(3);
    expect(totals.cashCents).toBe(charge!.totalCents + cash!.totalCents);
  });

  it('marks what each took off on its original, and lists it there', () => {
    const { tickets, rectifications } = build();
    for (const r of rectifications) {
      const original = tickets.find((t) => t._id.equals(r.rectifies!.ticketId))!;
      expect(original.rectifiedBy?.map((ref) => ref.number)).toContain(r.number);
      for (const ret of r.returns ?? []) {
        const line = original.lines.find((l) => l.productId.equals(ret.productId))!;
        expect(line.returnedQuantity).toBe(ret.quantity);
        expect(unitsLeft(line)).toBe(line.quantity - ret.quantity);
      }
    }
  });

  it('never leaves a product below zero', () => {
    const { products } = build();
    expect(products.every((product) => product.quantity >= 0)).toBe(true);
  });
});
