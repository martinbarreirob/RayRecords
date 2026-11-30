import {
  DEFAULT_VAT_RATE,
  addDays,
  todayIn,
  vatBreakdown,
  type Dashboard,
  type SalesTotals,
} from '@rayrecords/shared';
import type { ProductDoc, PurchaseDoc, TicketDoc } from '../../db/documents';

const TOP_PRODUCTS = 5;
const TOP_STOCK = 6;
const RECENT_TICKETS = 6;
const LOW_STOCK = 8;

const empty = (): SalesTotals => ({
  totalCents: 0,
  vatCents: 0,
  costCents: 0,
  tickets: 0,
  units: 0,
});
const unitsOf = (ticket: TicketDoc) => ticket.lines.reduce((sum, line) => sum + line.quantity, 0);

/**
 * What the units of a line cost the business: the unit cost of the moment of the sale. A ticket
 * made before costs were recorded uses the product's current cost (0 if it was deleted).
 */
function costOf(
  line: TicketDoc['lines'][number],
  productById: ReadonlyMap<string, ProductDoc>,
): number {
  const unit = line.unitCostCents ?? productById.get(line.productId.toHexString())?.costCents ?? 0;
  return line.quantity * unit;
}

/** The VAT inside a ticket, worked out once per rate like on its receipt. */
function vatOf(ticket: TicketDoc): number {
  return vatBreakdown(
    ticket.lines.map((line) => ({
      rate: line.vatRate ?? DEFAULT_VAT_RATE,
      grossCents: line.quantity * line.unitPriceCents,
    })),
  ).reduce((sum, row) => sum + row.vatCents, 0);
}

function add(
  totals: SalesTotals,
  ticket: TicketDoc,
  productById: ReadonlyMap<string, ProductDoc>,
): void {
  totals.totalCents += ticket.totalCents;
  totals.vatCents += vatOf(ticket);
  totals.costCents += ticket.lines.reduce((sum, line) => sum + costOf(line, productById), 0);
  totals.tickets += 1;
  totals.units += unitsOf(ticket);
}

/**
 * The dashboard, from the tickets and the products. Pure: the route only fetches. `tickets` must
 * hold at least the period and the same span before it (older ones are ignored), newest first
 * or in any order; `purchases` are the ones of the period.
 */
export function summarize(
  tickets: readonly TicketDoc[],
  products: readonly ProductDoc[],
  days: number,
  timeZone: string,
  now: Date = new Date(),
  purchases: readonly PurchaseDoc[] = [],
): Dashboard {
  const to = todayIn(timeZone, now);
  const from = addDays(to, -(days - 1));
  const previousFrom = addDays(from, -days);

  const productById = new Map(products.map((product) => [product._id.toHexString(), product]));
  const byDay = new Map<string, SalesTotals>();
  for (let offset = 0; offset < days; offset++) byDay.set(addDays(from, offset), empty());
  const totals = empty();
  const previous = empty();

  const sold = new Map<string, { name: string; units: number; totalCents: number }>();
  const byCategory = new Map<string | null, { units: number; totalCents: number }>();
  const byManufacturer = new Map<string | null, { units: number; totalCents: number }>();

  for (const ticket of tickets) {
    const day = todayIn(timeZone, ticket.createdAt);
    if (day > to || day < previousFrom) continue;
    if (day < from) {
      add(previous, ticket, productById);
      continue;
    }
    add(totals, ticket, productById);
    add(byDay.get(day)!, ticket, productById);
    for (const line of ticket.lines) {
      const id = line.productId.toHexString();
      const cents = line.quantity * line.unitPriceCents;
      // The name of the moment of the sale; the last one seen wins if it was renamed.
      const product = sold.get(id) ?? { name: line.name, units: 0, totalCents: 0 };
      product.units += line.quantity;
      product.totalCents += cents;
      sold.set(id, product);

      // A product deleted since has no category any more.
      const categoryId = productById.get(id)?.categoryId?.toHexString() ?? null;
      const category = byCategory.get(categoryId) ?? { units: 0, totalCents: 0 };
      category.units += line.quantity;
      category.totalCents += cents;
      byCategory.set(categoryId, category);

      const manufacturerId = productById.get(id)?.manufacturerId?.toHexString() ?? null;
      const manufacturer = byManufacturer.get(manufacturerId) ?? { units: 0, totalCents: 0 };
      manufacturer.units += line.quantity;
      manufacturer.totalCents += cents;
      byManufacturer.set(manufacturerId, manufacturer);
    }
  }

  const stock = {
    products: products.length,
    units: 0,
    valueCents: 0,
    costValueCents: 0,
    ok: 0,
    low: 0,
    out: 0,
  };
  for (const product of products) {
    stock.units += product.quantity;
    stock.valueCents += product.quantity * product.priceCents;
    stock.costValueCents += product.quantity * (product.costCents ?? 0);
    if (product.quantity === 0) stock.out += 1;
    else if (product.minQuantity > 0 && product.quantity <= product.minQuantity) stock.low += 1;
    else stock.ok += 1;
  }

  return {
    from,
    to,
    days: [...byDay].map(([date, day]) => ({ date, ...day })),
    totals,
    previous,
    today: byDay.get(to)!,
    topProducts: [...sold]
      .map(([productId, product]) => ({
        productId,
        ...product,
        categoryId: productById.get(productId)?.categoryId?.toHexString() ?? null,
      }))
      .sort((a, b) => b.units - a.units || b.totalCents - a.totalCents)
      .slice(0, TOP_PRODUCTS),
    categories: [...byCategory]
      .map(([categoryId, category]) => ({ categoryId, ...category }))
      .sort((a, b) => b.totalCents - a.totalCents),
    manufacturers: [...byManufacturer]
      .map(([manufacturerId, manufacturer]) => ({ manufacturerId, ...manufacturer }))
      .sort((a, b) => b.totalCents - a.totalCents),
    purchases: {
      count: purchases.length,
      units: purchases.reduce(
        (sum, purchase) => sum + purchase.lines.reduce((units, line) => units + line.quantity, 0),
        0,
      ),
      totalCents: purchases.reduce((sum, purchase) => sum + purchase.totalCents, 0),
    },
    lowStock: products
      .filter(
        (product) =>
          product.quantity === 0 ||
          (product.minQuantity > 0 && product.quantity <= product.minQuantity),
      )
      .sort((a, b) => a.quantity - b.quantity || a.name.localeCompare(b.name, 'es'))
      .slice(0, LOW_STOCK)
      .map((product) => ({
        id: product._id.toHexString(),
        name: product.name,
        quantity: product.quantity,
        minQuantity: product.minQuantity,
      })),
    stock,
    // A product deleted since has no stock to show.
    topStock: [...sold]
      .flatMap(([id, item]) => {
        const product = productById.get(id);
        return product ? [{ product, units: item.units, totalCents: item.totalCents }] : [];
      })
      .sort((a, b) => b.units - a.units || b.totalCents - a.totalCents)
      .slice(0, TOP_STOCK)
      .map(({ product, units }) => ({
        id: product._id.toHexString(),
        name: product.name,
        units,
        quantity: product.quantity,
        minQuantity: product.minQuantity,
      })),
    recentTickets: [...tickets]
      .sort((a, b) => b.number - a.number)
      .slice(0, RECENT_TICKETS)
      .map((ticket) => ({
        id: ticket._id.toHexString(),
        number: ticket.number,
        createdAt: ticket.createdAt.toISOString(),
        totalCents: ticket.totalCents,
        units: unitsOf(ticket),
      })),
  };
}
