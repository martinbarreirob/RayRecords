import {
  vatBreakdown,
  withVat,
  type CreatePurchase,
  type Product,
  type Purchase,
  type PurchaseLine,
  type VatRow,
} from '@rayrecords/shared';
import { eurosToCents } from '../../../core/format';
import { normalizeText } from '../../../core/text';
import { parseQuantity } from '../stock/stock-logic';

/** How many purchases the screen asks for: the newest ones. */
export const PURCHASES_LIMIT = 200;

/** The most lines one purchase can carry (the API's limit). */
export const MAX_PURCHASE_LINES = 200;

/** How many products the picker of the dialog lists at once. */
export const PICKER_LIMIT = 30;

/** What a purchase bought from nobody in particular shows as its provider. */
export const NO_MANUFACTURER = 'Sin proveedor';

/** A purchase with what the list shows already worked out. */
export interface PurchaseRow extends Purchase {
  /** Units over every line. */
  units: number;
  /** "18 nov 2026" */
  when: string;
  /** The provider's name, or "Sin proveedor". */
  provider: string;
}

/** "18 nov 2026" for a `YYYY-MM-DD` day; the text itself when it is not one. */
export function formatPurchaseDate(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return date;
  const [, year, month, day] = match;
  return new Intl.DateTimeFormat('es-ES', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
    .format(new Date(Date.UTC(Number(year), Number(month) - 1, Number(day))))
    .replace(/\./g, '');
}

export function toPurchaseRows(purchases: readonly Purchase[]): PurchaseRow[] {
  return purchases.map((purchase) => ({
    ...purchase,
    units: purchase.lines.reduce((sum, line) => sum + line.quantity, 0),
    when: formatPurchaseDate(purchase.date),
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

/** Base, VAT and total of some lines: each rate is added up and taxed once, as the server does. */
export interface PurchaseTotals {
  baseCents: number;
  vatCents: number;
  totalCents: number;
  /** The same amounts by VAT rate, highest first. */
  byRate: VatRow[];
}

export function purchaseTotals(
  lines: readonly Pick<PurchaseLine, 'quantity' | 'unitCostCents' | 'vatRate'>[],
): PurchaseTotals {
  const byRate = vatBreakdown(
    lines.map((line) => ({
      rate: line.vatRate,
      grossCents: withVat(lineBaseCents(line), line.vatRate),
    })),
  );
  const baseCents = lines.reduce((sum, line) => sum + lineBaseCents(line), 0);
  const totalCents = byRate.reduce((sum, row) => sum + row.totalCents, 0);
  return { baseCents, vatCents: totalCents - baseCents, totalCents, byRate };
}

/** What the confirmation says before a purchase is annulled. */
export function annulMessage(purchase: Pick<Purchase, 'number' | 'lines'>): string {
  const units = purchase.lines.reduce((sum, line) => sum + line.quantity, 0);
  const effect =
    units === 1
      ? 'Su unidad saldrá otra vez del stock.'
      : `Sus ${units} unidades saldrán otra vez del stock.`;
  return `¿Anular la compra n.º ${purchase.number}? ${effect} No se puede deshacer.`;
}

// The new-purchase dialog

/** One line of the dialog as the user types it. */
export interface PurchaseDraftLine {
  productId: string;
  quantity: string;
  /** Cost of one unit before VAT, in euros. */
  cost: string;
}

/** The new-purchase form as the user types it. */
export interface PurchaseDraft {
  manufacturerId: string | null;
  /** `YYYY-MM-DD` */
  date: string;
  reference: string;
  notes: string;
  lines: PurchaseDraftLine[];
}

export function emptyPurchaseDraft(today: string): PurchaseDraft {
  return { manufacturerId: null, date: today, reference: '', notes: '', lines: [] };
}

/** Cents as the text of a euro field: 750 is "7,50"; 0 leaves it empty. */
export function centsToField(cents: number): string {
  return cents ? (cents / 100).toFixed(2).replace('.', ',') : '';
}

/** A new line for a product: one unit at the cost the stock has for it. */
export function draftLineOf(product: Pick<Product, 'id' | 'costCents'>): PurchaseDraftLine {
  return { productId: product.id, quantity: '1', cost: centsToField(product.costCents) };
}

/**
 * Adds a product to the lines. A product is only ever on one line: picking it again adds one unit
 * to the line it has (or leaves it alone when its quantity is not a number yet).
 */
export function addProduct(
  lines: readonly PurchaseDraftLine[],
  product: Pick<Product, 'id' | 'costCents'>,
): PurchaseDraftLine[] {
  if (!lines.some((line) => line.productId === product.id)) {
    return [...lines, draftLineOf(product)];
  }
  return lines.map((line) => {
    if (line.productId !== product.id) return line;
    const quantity = parseQuantity(line.quantity);
    return quantity === null ? line : { ...line, quantity: String(quantity + 1) };
  });
}

/** Adds the products that have no line yet; the ones already there keep theirs untouched. */
export function addMissingProducts(
  lines: readonly PurchaseDraftLine[],
  products: readonly Pick<Product, 'id' | 'costCents'>[],
): PurchaseDraftLine[] {
  const present = new Set(lines.map((line) => line.productId));
  return [...lines, ...products.filter(({ id }) => !present.has(id)).map(draftLineOf)];
}

/** The products bought from a manufacturer, by name. */
export function productsOf<T extends Pick<Product, 'manufacturerId' | 'name'>>(
  products: readonly T[],
  manufacturerId: string | null,
): T[] {
  if (!manufacturerId) return [];
  return products.filter((product) => product.manufacturerId === manufacturerId).sort(byName);
}

function byName(a: { name: string }, b: { name: string }): number {
  return a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });
}

/**
 * What the product picker lists: the products whose name or reference holds the text, the chosen
 * manufacturer's first and each group by name. With no text it lists only that manufacturer's
 * products (nothing when there is none), so the dialog does not open on the whole stock.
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

/** Whole number of units bought: 1 or more. `null` if it is not one. */
export function parseBoughtQuantity(text: string): number | null {
  const quantity = parseQuantity(text);
  return quantity === null || quantity < 1 ? null : quantity;
}

/** Cost of one unit typed in euros, in cents: empty counts as 0. `null` if it is not an amount. */
export function parseUnitCost(text: string): number | null {
  if (text.trim() === '') return 0;
  const cents = eurosToCents(text);
  return cents === null || cents < 0 ? null : cents;
}

/** A draft line with its figures worked out; `null` where what is typed is not a number yet. */
export interface DraftLineView extends PurchaseDraftLine {
  /** The product of the line; `undefined` once it is gone from the stock. */
  product: Product | undefined;
  quantityValue: number | null;
  unitCostCents: number | null;
  /** One unit with its VAT. */
  unitGrossCents: number | null;
  /** Quantity times unit cost, before VAT. */
  baseCents: number | null;
}

export function viewDraftLines(
  lines: readonly PurchaseDraftLine[],
  products: readonly Product[],
): DraftLineView[] {
  const byId = new Map(products.map((product) => [product.id, product]));
  return lines.map((line) => {
    const product = byId.get(line.productId);
    const quantityValue = parseBoughtQuantity(line.quantity);
    const unitCostCents = parseUnitCost(line.cost);
    return {
      ...line,
      product,
      quantityValue,
      unitCostCents,
      unitGrossCents:
        unitCostCents === null || !product ? null : withVat(unitCostCents, product.vatRate),
      baseCents:
        quantityValue === null || unitCostCents === null ? null : quantityValue * unitCostCents,
    };
  });
}

/** The totals of the lines that already read as numbers; the rest wait until they do. */
export function draftTotals(lines: readonly DraftLineView[]): PurchaseTotals {
  return purchaseTotals(
    lines.flatMap((line) =>
      line.product && line.quantityValue !== null && line.unitCostCents !== null
        ? [
            {
              quantity: line.quantityValue,
              unitCostCents: line.unitCostCents,
              vatRate: line.product.vatRate,
            },
          ]
        : [],
    ),
  );
}

/** The fields of the dialog that can be wrong, as the suffix of their element id. */
export type PurchaseField = 'date' | 'search' | 'reference' | 'notes' | (string & {});

/** The id suffix of a line's input, so the first wrong one can take the focus. */
export function lineField(input: 'quantity' | 'cost', productId: string): PurchaseField {
  return `${input}-${productId}`;
}

export type PurchaseDraftResult =
  { ok: true; values: CreatePurchase } | { ok: false; field: PurchaseField; message: string };

/**
 * Reads the draft into what the API takes, or says which field is wrong first. `today` is the
 * latest day goods can have arrived. Names are only used in the messages.
 */
export function readPurchaseDraft(
  draft: PurchaseDraft,
  today: string,
  names: ReadonlyMap<string, string> = new Map(),
): PurchaseDraftResult {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) {
    return { ok: false, field: 'date', message: 'Indica la fecha de recepción' };
  }
  if (draft.date > today) {
    return { ok: false, field: 'date', message: 'La fecha de recepción no puede ser futura' };
  }
  const reference = draft.reference.trim();
  if (reference.length > 60) {
    return {
      ok: false,
      field: 'reference',
      message: 'El número de albarán o factura no puede pasar de 60 caracteres',
    };
  }
  const notes = draft.notes.trim();
  if (notes.length > 500) {
    return { ok: false, field: 'notes', message: 'Las notas no pueden pasar de 500 caracteres' };
  }
  if (draft.lines.length === 0) {
    return { ok: false, field: 'search', message: 'Añade al menos un producto a la compra' };
  }
  if (draft.lines.length > MAX_PURCHASE_LINES) {
    return {
      ok: false,
      field: 'search',
      message: `Una compra no puede tener más de ${MAX_PURCHASE_LINES} productos`,
    };
  }
  const lines: CreatePurchase['lines'] = [];
  for (const line of draft.lines) {
    const name = names.get(line.productId);
    const of = name ? ` de «${name}»` : '';
    const quantity = parseBoughtQuantity(line.quantity);
    if (quantity === null) {
      return {
        ok: false,
        field: lineField('quantity', line.productId),
        message: `La cantidad${of} debe ser un número entero, 1 o más`,
      };
    }
    const unitCostCents = parseUnitCost(line.cost);
    if (unitCostCents === null) {
      return {
        ok: false,
        field: lineField('cost', line.productId),
        message: `El coste${of} no es válido; por ejemplo 7,50`,
      };
    }
    lines.push({ productId: line.productId, quantity, unitCostCents });
  }
  return {
    ok: true,
    values: {
      manufacturerId: draft.manufacturerId,
      date: draft.date,
      ...(reference && { reference }),
      ...(notes && { notes }),
      lines,
    },
  };
}
