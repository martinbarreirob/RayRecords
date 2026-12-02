import { describe, expect, it } from 'vitest';
import {
  isVatRate,
  purchaseTotals,
  vatBreakdown,
  vatBreakdownOnBase,
  vatSplit,
  withVat,
} from './vat';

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

  it('taxes the summed base of each rate once, like a supplier invoice', () => {
    expect(
      vatBreakdownOnBase([
        { rate: 10, baseCents: 1000 },
        { rate: 23, baseCents: 399 },
        { rate: 23, baseCents: 850 },
      ]),
    ).toEqual([
      { rate: 23, baseCents: 1249, vatCents: 287, totalCents: 1536 },
      { rate: 10, baseCents: 1000, vatCents: 100, totalCents: 1100 },
    ]);
    // Line by line, 399 and 850 would carry 92 + 196 = 288 of VAT instead of 287.
    expect(vatBreakdownOnBase([])).toEqual([]);
  });

  it('knows the rates a product can carry', () => {
    expect([23, 21, 10, 7, 4, 0, 100].every(isVatRate)).toBe(true);
    expect([-1, 101, 7.5, Number.NaN].some(isVatRate)).toBe(false);
  });
});

describe('purchaseTotals', () => {
  it('taxes each rate once, so the rows add up to the total', () => {
    const totals = purchaseTotals([
      { quantity: 3, unitCostCents: 33, vatRate: 21 },
      { quantity: 1, unitCostCents: 33, vatRate: 21 },
      { quantity: 2, unitCostCents: 105, vatRate: 10 },
    ]);
    // 21 %: 99 + 33 = 132 → 160; 10 %: 210 → 231.
    expect(totals.baseCents).toBe(342);
    expect(totals.totalCents).toBe(391);
    expect(totals.vatCents).toBe(49);
    expect(totals.byRate.map((row) => [row.rate, row.totalCents])).toEqual([
      [21, 160],
      [10, 231],
    ]);
  });

  it('is all zeros with no lines', () => {
    expect(purchaseTotals([])).toEqual({ baseCents: 0, vatCents: 0, totalCents: 0, byRate: [] });
  });

  it('matches a real 62-line supplier invoice to the cent', () => {
    // [quantity, unit cost in cents], all at 23 %: invoice base 738,40, VAT 169,83, total 908,23.
    // prettier-ignore
    const invoice = [
      [1, 399], [2, 425], [2, 299], [2, 399], [2, 350], [2, 399], [1, 375], [2, 499], [3, 650],
      [2, 425], [2, 599], [2, 375], [2, 450], [4, 499], [9, 450], [1, 425], [1, 499], [2, 575],
      [1, 425], [2, 250], [3, 299], [4, 275], [3, 250], [36, 199], [3, 475], [5, 275], [2, 199],
      [2, 399], [11, 199], [6, 150], [1, 299], [1, 375], [1, 499], [1, 599], [3, 450], [3, 375],
      [1, 750], [12, 125], [2, 299], [2, 250], [1, 299], [2, 150], [3, 175], [14, 199],
      [13, 199], [4, 275], [7, 299], [2, 450], [1, 399], [5, 225], [15, 199], [3, 100], [1, 599],
      [2, 250], [51, 150], [11, 150], [6, 199], [2, 299], [1, 350], [2, 350], [1, 250], [1, 150],
    ] as const;
    const totals = purchaseTotals(
      invoice.map(([quantity, unitCostCents]) => ({ quantity, unitCostCents, vatRate: 23 })),
    );
    expect(invoice).toHaveLength(62);
    expect(totals).toMatchObject({ baseCents: 73840, vatCents: 16983, totalCents: 90823 });
  });
});
