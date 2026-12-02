import type { Product, Purchase, PurchaseLine, UpdatePurchaseLine } from '@rayrecords/shared';
import { centsToField, eurosToCents } from '../../../core/format';
import { byName, normalizeText } from '../../../core/text';
import { parseQuantity, parseVatRate } from '../stock/stock-logic';

/** How many purchases the screen asks for: the newest ones. */
export const PURCHASES_LIMIT = 200;

/** How many products the search of a purchase lists at once. */
const PICKER_LIMIT = 8;

/** What a purchase bought from nobody in particular shows as its provider. */
export const NO_MANUFACTURER = 'Sin proveedor';

/** A purchase with what the list shows already worked out. */
export interface PurchaseRow extends Purchase {
  /** Units over every line. */
  units: number;
  /** "18 nov 2026" */
  when: string;
  /** "18 de noviembre de 2026", for the head of the purchase shown. */
  longWhen: string;
  /** The provider's name, or "Sin proveedor". */
  provider: string;
}

/**
 * "18 nov 2026" for a `YYYY-MM-DD` day, or "18 de noviembre de 2026" with `long`; the text itself
 * when it is not one.
 */
function formatPurchaseDate(date: string, long = false): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return date;
  const [, year, month, day] = match;
  return new Intl.DateTimeFormat('es-ES', {
    day: 'numeric',
    month: long ? 'long' : 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
    .format(new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))))
    .replace(/\./g, '');
}

export function toPurchaseRows(purchases: readonly Purchase[]): PurchaseRow[] {
  return purchases.map((purchase) => ({
    ...purchase,
    units: purchaseUnits(purchase),
    when: formatPurchaseDate(purchase.date),
    longWhen: formatPurchaseDate(purchase.date, true),
    provider: purchase.manufacturerName.trim() || NO_MANUFACTURER,
  }));
}

/**
 * Search by purchase number ("12" or "#12"), provider, delivery note or a product on it (name or
 * reference), ignoring accents and case.
 */
export function filterPurchases<T extends Purchase>(purchases: readonly T[], query: string): T[] {
  const needle = normalizeText(query).replace(/^#\s*/, '');
  if (needle === '') return [...purchases];
  const has = (text: string | undefined): boolean =>
    text !== undefined && normalizeText(text).includes(needle);
  return purchases.filter(
    (purchase) =>
      String(purchase.number).includes(needle) ||
      has(purchase.manufacturerName) ||
      has(purchase.reference) ||
      purchase.lines.some((line) => has(line.name) || has(line.sku)),
  );
}

/** What the purchases add up to, VAT included. */
export function purchasesTotal(purchases: readonly Purchase[]): number {
  return purchases.reduce((sum, purchase) => sum + purchase.totalCents, 0);
}

/** What a line cost before VAT. */
export function lineBaseCents(line: Pick<PurchaseLine, 'quantity' | 'unitCostCents'>): number {
  return line.quantity * line.unitCostCents;
}

/** What the confirmation says before a purchase is annulled. */
export function annulMessage(purchase: Pick<Purchase, 'number' | 'lines'>): string {
  const units = purchaseUnits(purchase);
  const effect =
    units === 1
      ? 'Su unidad saldrá otra vez del stock.'
      : `Sus ${units} unidades saldrán otra vez del stock.`;
  return `¿Anular la compra n.º ${purchase.number}? ${effect} No se puede deshacer.`;
}

// The purchase screen

/**
 * A purchase started and left as it was: open, with nothing on it and nothing written. It is not
 * kept, and it does not count as a purchase made to its manufacturer.
 */
export function isUntouched(
  purchase: Pick<Purchase, 'status' | 'lines' | 'reference' | 'notes'>,
): boolean {
  return (
    purchase.status === 'open' && !purchase.lines.length && !purchase.reference && !purchase.notes
  );
}

/** Units over every line. */
export function purchaseUnits(purchase: Pick<Purchase, 'lines'>): number {
  return purchase.lines.reduce((sum, line) => sum + line.quantity, 0);
}

/**
 * What the product search of a purchase offers: the products whose name or reference holds the
 * text, the manufacturer's own first and each group by name. With no text it lists only that
 * manufacturer's products, so it never opens on the whole stock.
 */
export function pickerProducts<T extends Pick<Product, 'name' | 'sku' | 'manufacturerId'>>(
  products: readonly T[],
  query: string,
  manufacturerId: string | null,
  limit: number = PICKER_LIMIT,
): T[] {
  const needle = normalizeText(query);
  const own = (product: T): boolean =>
    manufacturerId !== null && product.manufacturerId === manufacturerId;
  const matches =
    needle === ''
      ? products.filter(own)
      : products.filter((product) =>
          [product.name, product.sku ?? ''].some((text) => normalizeText(text).includes(needle)),
        );
  return matches.sort((a, b) => Number(own(b)) - Number(own(a)) || byName(a, b)).slice(0, limit);
}

/**
 * The name to create a product with from the search, or `null` when there is nothing typed or a
 * product of the stock already has that name.
 */
export function newProductName(
  products: readonly Pick<Product, 'name'>[],
  query: string,
): string | null {
  const name = query.trim().replace(/\s+/g, ' ');
  if (name === '' || name.length > 120) return null;
  const key = normalizeText(name);
  return products.some((product) => normalizeText(product.name) === key) ? null : name;
}

/** Whole number of units bought: 1 or more. `null` if it is not one. */
function parseBoughtQuantity(text: string): number | null {
  const quantity = parseQuantity(text);
  return quantity === null || quantity < 1 ? null : quantity;
}

/** Cost of one unit typed in euros, in cents: empty counts as 0. `null` if it is not an amount. */
function parseUnitCost(text: string): number | null {
  if (text.trim() === '') return 0;
  const cents = eurosToCents(text);
  return cents === null || cents < 0 ? null : cents;
}

/** The figures of a line that are typed straight into the table. */
export type LineCell = 'quantity' | 'cost' | 'vat';

/** What a cell shows while it is not being edited. */
export function cellText(line: PurchaseLine, cell: LineCell): string {
  switch (cell) {
    case 'quantity':
      return String(line.quantity);
    case 'cost':
      return centsToField(line.unitCostCents);
    case 'vat':
      return String(line.vatRate);
  }
}

export type CellResult =
  { ok: true; change: UpdatePurchaseLine | null } | { ok: false; message: string };

/**
 * Reads what was typed into a cell: the change to send, `null` when it says what the line already
 * has, or why it cannot be taken.
 */
export function readCell(line: PurchaseLine, cell: LineCell, text: string): CellResult {
  switch (cell) {
    case 'quantity': {
      const quantity = parseBoughtQuantity(text);
      if (quantity === null) {
        return { ok: false, message: 'La cantidad debe ser un número entero, 1 o más' };
      }
      return { ok: true, change: quantity === line.quantity ? null : { quantity } };
    }
    case 'cost': {
      const unitCostCents = parseUnitCost(text);
      if (unitCostCents === null) {
        return { ok: false, message: 'El coste no es válido; por ejemplo 7,50' };
      }
      return {
        ok: true,
        change: unitCostCents === line.unitCostCents ? null : { unitCostCents },
      };
    }
    case 'vat': {
      const vatRate = parseVatRate(text);
      if (vatRate === null) {
        return { ok: false, message: 'El IVA debe ser un número entero de 0 a 100' };
      }
      return { ok: true, change: vatRate === line.vatRate ? null : { vatRate } };
    }
  }
}
