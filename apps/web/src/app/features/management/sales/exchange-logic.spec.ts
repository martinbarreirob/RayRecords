import { describe, expect, it } from 'vitest';
import {
  exchangeBalance,
  isPastPeriod,
  parseLookup,
  returnedCents,
  ticketAgeDays,
  type ReturnPick,
} from './exchange-logic';

describe('parseLookup', () => {
  it('reads a number, with or without the hash', () => {
    expect(parseLookup('12')).toEqual({ number: 12 });
    expect(parseLookup(' #12 ')).toEqual({ number: 12 });
    expect(parseLookup('# 7')).toEqual({ number: 7 });
  });

  it('reads a gift code however it was typed', () => {
    for (const text of ['RG-7K3Q9X', 'rg-7k3q9x', 'rg7k3q9x', '7k3q9x']) {
      expect(parseLookup(text)).toEqual({ giftCode: 'RG-7K3Q9X' });
    }
  });

  it('finds nothing in an empty, zero or symbol-only text', () => {
    for (const text of ['', '   ', '0', '#', '---']) expect(parseLookup(text)).toBeNull();
  });
});

describe('the exchange period', () => {
  const now = Date.parse('2026-12-02T12:00:00.000Z');
  const sold = (iso: string) => ({ createdAt: iso });

  it('counts whole days', () => {
    expect(ticketAgeDays(sold('2026-12-02T08:00:00.000Z'), now)).toBe(0);
    expect(ticketAgeDays(sold('2026-11-17T12:00:00.000Z'), now)).toBe(15);
    expect(ticketAgeDays(sold('2027-01-01T00:00:00.000Z'), now)).toBe(0);
  });

  it('is past the period only after the last day, and never with 0 days', () => {
    expect(isPastPeriod(sold('2026-11-17T12:00:00.000Z'), 15, now)).toBe(false);
    expect(isPastPeriod(sold('2026-11-16T12:00:00.000Z'), 15, now)).toBe(true);
    expect(isPastPeriod(sold('2020-01-01T00:00:00.000Z'), 0, now)).toBe(false);
  });

  it('ends on the day the gift receipt prints, whatever the hour', () => {
    // Sold on 17 Nov at 13:00 (Madrid): the receipt says "Cambios hasta el 2 dic".
    const sale = sold('2026-11-17T12:00:00.000Z');
    expect(isPastPeriod(sale, 15, Date.parse('2026-12-02T22:00:00.000Z'))).toBe(false);
    expect(isPastPeriod(sale, 15, Date.parse('2026-12-03T10:00:00.000Z'))).toBe(true);
  });
});

describe('what is given back', () => {
  const picks: ReturnPick[] = [
    { productId: 'a', name: 'Disco', quantity: 2, unitPriceCents: 1000, restock: true },
    { productId: 'b', name: 'Libro', quantity: 1, unitPriceCents: 1500, restock: false },
  ];

  it('adds up the value', () => {
    expect(returnedCents(picks)).toBe(3500);
    expect(returnedCents([])).toBe(0);
  });

  it('leaves the customer to pay the difference or owed what is over', () => {
    expect(exchangeBalance(5000, 3500)).toEqual({ payCents: 1500, owedCents: 0 });
    expect(exchangeBalance(3500, 3500)).toEqual({ payCents: 0, owedCents: 0 });
    expect(exchangeBalance(1000, 3500)).toEqual({ payCents: 0, owedCents: 2500 });
  });
});
