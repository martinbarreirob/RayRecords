import type { CashClose } from '@rayrecords/shared';
import { describe, expect, it } from 'vitest';
import {
  COINS,
  NOTES,
  balanceChip,
  balanceOf,
  closesSummary,
  countRows,
  countStatus,
  keepPresets,
  monthOptions,
  nextDenomination,
  quantityFrom,
  quarterOptions,
  rangeLabel,
  readCountDraft,
  yearOptions,
} from './cash-logic';

describe('cash logic', () => {
  it('splits the denominations into notes and coins', () => {
    expect(NOTES).toEqual([50000, 20000, 10000, 5000, 2000, 1000, 500]);
    expect(COINS).toEqual([200, 100, 50, 20, 10, 5, 2, 1]);
  });

  it('reads a typed quantity as a whole number from zero up', () => {
    expect(quantityFrom(3)).toBe(3);
    expect(quantityFrom('4')).toBe(4);
    expect(quantityFrom(2.7)).toBe(2);
    expect(quantityFrom(-1)).toBe(0);
    expect(quantityFrom('')).toBe(0);
    expect(quantityFrom(null)).toBe(0);
    expect(quantityFrom('abc')).toBe(0);
  });

  it('turns the count into rows, only what there is and largest first', () => {
    expect(countRows({ 1: 3, 5000: 2, 200: 0 })).toEqual([
      { valueCents: 5000, quantity: 2 },
      { valueCents: 1, quantity: 3 },
    ]);
    expect(countRows({})).toEqual([]);
  });

  it('says whether the drawer matches', () => {
    expect(balanceOf(0)).toBe('exact');
    expect(balanceOf(10)).toBe('over');
    expect(balanceOf(-10)).toBe('short');
  });

  it('names the balance with its amount', () => {
    const money = (cents: number) => `${cents / 100} €`;
    expect(balanceChip(0, money)).toBe('Cuadra');
    expect(balanceChip(120, money)).toBe('Sobra 1.2 €');
    expect(balanceChip(-520, money)).toBe('Falta 5.2 €');
  });

  it('moves from a note or coin to the next one, and stops after the last', () => {
    expect(nextDenomination(50000)).toBe(20000);
    expect(nextDenomination(500)).toBe(200);
    expect(nextDenomination(1)).toBeNull();
    expect(nextDenomination(3)).toBeNull();
  });

  it('reads the stored count only for its own period', () => {
    const stored = JSON.stringify({
      period: 4,
      counts: { 5000: 2, 3: 9, 100: -1 },
      saved: true,
      expectedCents: 10000,
    });
    const empty = { counts: {}, saved: false, expectedCents: null };
    expect(readCountDraft(stored, 4)).toEqual({
      period: 4,
      counts: { 5000: 2 },
      saved: true,
      expectedCents: 10000,
    });
    expect(readCountDraft(stored, 5)).toEqual({ period: 5, ...empty });
    expect(readCountDraft('not json', 4)).toEqual({ period: 4, ...empty });
    expect(readCountDraft(null, 0)).toEqual({ period: 0, ...empty });
  });

  it('reads a saved count with no expected amount, as before it was kept, as unknown', () => {
    const old = JSON.stringify({ period: 4, counts: { 5000: 2 }, saved: true });
    expect(readCountDraft(old, 4)).toEqual({
      period: 4,
      counts: { 5000: 2 },
      saved: true,
      expectedCents: null,
    });
    const odd = JSON.stringify({ period: 4, counts: {}, saved: true, expectedCents: '10000' });
    expect(readCountDraft(odd, 4).expectedCents).toBeNull();
    const unsaved = JSON.stringify({ period: 4, counts: {}, saved: false, expectedCents: 10000 });
    expect(readCountDraft(unsaved, 4).expectedCents).toBeNull();
  });

  it('takes a saved count as good only while the drawer should hold the same', () => {
    expect(countStatus(false, null, 8000)).toBe('none');
    expect(countStatus(false, 8000, 8000)).toBe('none');
    expect(countStatus(true, 8000, 8000)).toBe('current');
    expect(countStatus(true, 8000, 6500)).toBe('stale');
    expect(countStatus(true, null, 8000)).toBe('stale');
  });

  it('sums up the closes with what they sold and what went to the bank', () => {
    const money = (cents: number) => `${cents / 100} €`;
    const totals = { cashCents: 1000, cardCents: 2000, voucherPaidCents: 500, totalCents: 9999 };
    const closes = [
      { totals, withdrawnCents: 700 },
      { totals, withdrawnCents: 300 },
    ] as unknown as CashClose[];
    expect(closesSummary(closes, money)).toBe('2 cierres · 70 € vendidos · 10 € al banco');
    expect(closesSummary([], money)).toBe('');
  });

  it('offers the same float, 200 € or nothing to stay in the drawer', () => {
    expect(keepPresets(15000).map((preset) => preset.cents)).toEqual([15000, 20000, 0]);
  });

  it('lists the months, quarters and years up to today, newest first', () => {
    expect(monthOptions('2026-01-15', 2)).toEqual([
      { key: '2026-01', label: 'Enero 2026', from: '2026-01-01', to: '2026-01-31' },
      { key: '2025-12', label: 'Diciembre 2025', from: '2025-12-01', to: '2025-12-31' },
    ]);
    expect(monthOptions('2028-02-10', 1)[0]!.to).toBe('2028-02-29');
    expect(quarterOptions('2026-02-03', 2)).toEqual([
      { key: '2026-T1', label: '1.er trimestre 2026', from: '2026-01-01', to: '2026-03-31' },
      { key: '2025-T4', label: '4.º trimestre 2025', from: '2025-10-01', to: '2025-12-31' },
    ]);
    expect(yearOptions('2026-12-04', 1)).toEqual([
      { key: '2026', label: 'Año 2026', from: '2026-01-01', to: '2026-12-31' },
    ]);
  });

  it('labels a range of days', () => {
    expect(rangeLabel('2026-11-03', '2026-11-30')).toBe('3 nov 2026 – 30 nov 2026');
    expect(rangeLabel('2026-11-03', '2026-11-03')).toBe('3 nov 2026');
  });
});
