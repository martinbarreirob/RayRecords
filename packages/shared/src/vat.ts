/*
 * VAT arithmetic, in integer cents. No Zod here, so the web can import it without pulling Zod into
 * its bundle. Retail prices include VAT; purchase costs do not.
 */

/** The VAT rates a product can carry, as whole percentages: general, reduced, super-reduced, exempt. */
export const VAT_RATES = [21, 10, 4, 0] as const;
export type VatRate = (typeof VAT_RATES)[number];

/** What a product gets when nothing is said, and how sales made before rates existed are read. */
export const DEFAULT_VAT_RATE: VatRate = 21;

export function isVatRate(value: number): value is VatRate {
  return (VAT_RATES as readonly number[]).includes(value);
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
