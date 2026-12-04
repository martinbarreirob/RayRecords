import { countedCents, needsDifferenceNote } from '@rayrecords/shared';
import { describe, expect, it } from 'vitest';
import { breakDown, buildCash } from './cash';
import { createRng } from './rng';
import { buildStock } from './stock';

/** Midday, so "today" is the same day in the machine's time zone wherever the tests run. */
const NOW = new Date(2026, 10, 19, 12, 0, 0);
const build = () => {
  const { tickets } = buildStock(NOW, createRng(2026));
  return { tickets, ...buildCash(tickets, NOW) };
};
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

describe('breakDown', () => {
  it('splits an amount into notes and coins from 50 € down', () => {
    expect(breakDown(186_70)).toEqual([
      { valueCents: 5000, quantity: 3 },
      { valueCents: 2000, quantity: 1 },
      { valueCents: 1000, quantity: 1 },
      { valueCents: 500, quantity: 1 },
      { valueCents: 100, quantity: 1 },
      { valueCents: 50, quantity: 1 },
      { valueCents: 20, quantity: 1 },
    ]);
    expect(breakDown(0)).toEqual([]);
    expect(countedCents(breakDown(1234_56))).toBe(1234_56);
  });
});

describe('buildCash', () => {
  it('closes every past day with sales and leaves the tickets of today open', () => {
    const { tickets, closes } = build();
    const pastDays = new Set(
      tickets.filter((t) => !sameDay(t.createdAt, NOW)).map((t) => t.createdAt.toDateString()),
    );
    expect(closes.length).toBe(pastDays.size);
    expect(closes.map((close) => close.number)).toEqual(closes.map((_, index) => index + 1));
    for (const ticket of tickets) {
      if (sameDay(ticket.createdAt, NOW)) expect(ticket.cashClose).toBeUndefined();
      else expect(ticket.cashClose).toBeGreaterThan(0);
    }
  });

  it('takes in the tickets of its day, after the last one, and chains the float', () => {
    const { tickets, closes } = build();
    let opening = 150_00;
    let since: Date | null = null;
    for (const close of closes) {
      const own = tickets.filter((ticket) => ticket.cashClose === close.number);
      expect(close.totals.tickets).toBe(own.length);
      expect(close.totals.firstNumber).toBe(own[0]!.number);
      expect(own.every((ticket) => sameDay(ticket.createdAt, close.createdAt))).toBe(true);
      expect(own.every((ticket) => ticket.createdAt < close.createdAt)).toBe(true);
      expect(close.openingCents).toBe(opening);
      expect(close.since).toEqual(since);
      opening = close.keptCents;
      since = close.createdAt;
    }
  });

  it('adds up like a close made by the API', () => {
    const { closes, movements } = build();
    for (const close of closes) {
      const own = movements.filter((movement) => movement.cashClose === close.number);
      const inCents = own.filter((m) => m.type === 'in').reduce((s, m) => s + m.amountCents, 0);
      const outCents = own.filter((m) => m.type === 'out').reduce((s, m) => s + m.amountCents, 0);
      expect(close.movements).toEqual({ count: own.length, inCents, outCents });
      expect(close.expectedCents).toBe(
        close.openingCents + close.totals.cashCents + inCents - outCents,
      );
      expect(countedCents(close.counts)).toBe(close.countedCents);
      expect(close.differenceCents).toBe(close.countedCents - close.expectedCents);
      expect(close.withdrawnCents).toBe(close.countedCents - close.keptCents);
      expect(close.keptCents).toBeLessThanOrEqual(close.countedCents);
      // What the API asks for: a difference over the threshold says why.
      if (needsDifferenceNote(close.differenceCents)) expect(close.note).not.toBe('');
    }
  });

  it('has closes that match, some that do not, and days with cash moved by hand', () => {
    const { closes } = build();
    expect(closes.some((close) => close.differenceCents === 0)).toBe(true);
    expect(closes.some((close) => close.differenceCents > 0)).toBe(true);
    expect(
      closes.some(
        (close) => close.differenceCents < 0 && needsDifferenceNote(close.differenceCents),
      ),
    ).toBe(true);
    expect(closes.some((close) => close.movements.count > 0)).toBe(true);
  });

  it('leaves one movement open today, never after now', () => {
    const { movements } = build();
    const open = movements.filter((movement) => movement.cashClose === undefined);
    expect(open.length).toBe(1);
    expect(open[0]!.createdAt.getTime()).toBeLessThanOrEqual(NOW.getTime());
    expect(sameDay(open[0]!.createdAt, NOW)).toBe(true);
  });
});
