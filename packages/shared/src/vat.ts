/*
 * VAT arithmetic, in integer cents. No Zod here, so the web can import it without pulling Zod into
 * its bundle. Retail prices include VAT; purchase costs do not.
 */

/** A VAT rate as a whole percentage, from 0 (exempt) to 100. Rates differ by country and product. */
export type VatRate = number;

export const MAX_VAT_RATE = 100;

/** What a product gets when nothing is said, and how sales made before rates existed are read. */
export const DEFAULT_VAT_RATE: VatRate = 21;

export function isVatRate(value: number): value is VatRate {
  return Number.isInteger(value) && value >= 0 && value <= MAX_VAT_RATE;
}

/** A net amount with its VAT added. */
export function withVat(netCents: number, rate: number): number {
  return Math.round((netCents * (100 + rate)) / 100);
}

export interface VatSplit {
  /** The amount before VAT (the taxable base). */
  baseCents: number;
  vatCents: number;
}

/** Splits an amount that includes VAT into its base and its VAT; both always add up to it. */
export function vatSplit(grossCents: number, rate: number): VatSplit {
  const baseCents = Math.round((grossCents * 100) / (100 + rate));
  return { baseCents, vatCents: grossCents - baseCents };
}

export interface VatRow extends VatSplit {
  rate: number;
  /** Base plus VAT. */
  totalCents: number;
}

/**
 * The VAT of a sale by rate, highest rate first: the amounts of each rate are added up and split
 * once, so the rows add up to the total to the cent.
 */
export function vatBreakdown(lines: readonly { rate: number; grossCents: number }[]): VatRow[] {
  const byRate = new Map<number, number>();
  for (const line of lines) byRate.set(line.rate, (byRate.get(line.rate) ?? 0) + line.grossCents);
  return [...byRate]
    .sort(([a], [b]) => b - a)
    .map(([rate, totalCents]) => ({ rate, ...vatSplit(totalCents, rate), totalCents }));
}

/**
 * The VAT of a purchase by rate, highest rate first, worked out like a supplier's invoice: the
 * bases of each rate are added up and the rate is applied once to that sum. Rounding line by
 * line instead drifts by a cent every few lines on a long invoice.
 */
export function vatBreakdownOnBase(
  lines: readonly { rate: number; baseCents: number }[],
): VatRow[] {
  const byRate = new Map<number, number>();
  for (const line of lines) byRate.set(line.rate, (byRate.get(line.rate) ?? 0) + line.baseCents);
  return [...byRate]
    .sort(([a], [b]) => b - a)
    .map(([rate, baseCents]) => {
      const totalCents = withVat(baseCents, rate);
      return { rate, baseCents, vatCents: totalCents - baseCents, totalCents };
    });
}

/** Base, VAT and total of a purchase, with the same figures by rate (highest first). */
export interface PurchaseTotals {
  baseCents: number;
  vatCents: number;
  totalCents: number;
  byRate: VatRow[];
}

/** What some purchase lines add up to, taxed like an invoice (see `vatBreakdownOnBase`). */
export function purchaseTotals(
  lines: readonly { quantity: number; unitCostCents: number; vatRate: number }[],
): PurchaseTotals {
  const byRate = vatBreakdownOnBase(
    lines.map((line) => ({ rate: line.vatRate, baseCents: line.quantity * line.unitCostCents })),
  );
  const sum = (key: 'baseCents' | 'totalCents') =>
    byRate.reduce((total, row) => total + row[key], 0);
  const baseCents = sum('baseCents');
  const totalCents = sum('totalCents');
  return { baseCents, vatCents: totalCents - baseCents, totalCents, byRate };
}
