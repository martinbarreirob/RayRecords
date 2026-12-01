import { describe, expect, it } from 'vitest';
import { isVatRate, vatBreakdown, vatSplit, withVat } from './vat';

describe('vat', () => {
  it('adds VAT to a net amount, rounding to the cent', () => {
    expect(withVat(1000, 21)).toBe(1210);
    expect(withVat(999, 21)).toBe(1209);
    expect(withVat(1000, 0)).toBe(1000);
  });

  it('splits a gross amount into a base and a VAT that add up to it', () => {
    expect(vatSplit(1210, 21)).toEqual({ baseCents: 1000, vatCents: 210 });
    expect(vatSplit(2490, 21)).toEqual({ baseCents: 2058, vatCents: 432 });
    expect(vatSplit(500, 0)).toEqual({ baseCents: 500, vatCents: 0 });
    for (const gross of [1, 99, 1234, 99999]) {
      const { baseCents, vatCents } = vatSplit(gross, 10);
      expect(baseCents + vatCents).toBe(gross);
    }
  });

  it('breaks a sale down by rate, highest first, splitting each rate once', () => {
    const rows = vatBreakdown([
      { rate: 10, grossCents: 1100 },
      { rate: 21, grossCents: 605 },
      { rate: 21, grossCents: 605 },
    ]);
    expect(rows).toEqual([
      { rate: 21, baseCents: 1000, vatCents: 210, totalCents: 1210 },
      { rate: 10, baseCents: 1000, vatCents: 100, totalCents: 1100 },
    ]);
    expect(vatBreakdown([])).toEqual([]);
  });

  it('knows the rates a product can carry', () => {
    expect([23, 21, 10, 7, 4, 0, 100].every(isVatRate)).toBe(true);
    expect([-1, 101, 7.5, Number.NaN].some(isVatRate)).toBe(false);
  });
});
