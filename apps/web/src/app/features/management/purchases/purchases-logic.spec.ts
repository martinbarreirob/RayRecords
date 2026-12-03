import { purchaseTotals, type Product, type Purchase, type VatRate } from '@rayrecords/shared';
import { describe, expect, it } from 'vitest';
import {
  annulMessage,
  cellText,
  filterPurchases,
  isUntouched,
  lineBaseCents,
  lineRetailCents,
  lineTotalCents,
  newProductName,
  parseColumns,
  pickerProducts,
  productCellText,
  purchaseUnits,
  purchasesTotal,
  readCell,
  readProductCell,
  toPurchaseRows,
  toggleColumn,
} from './purchases-logic';

const ACME = '1'.repeat(24);
const BETA = '2'.repeat(24);

function product(id: number, overrides: Partial<Product>): Product {
  return {
    id: String(id).padStart(24, 'a'),
    name: 'Producto',
    categoryId: null,
    manufacturerId: null,
    quantity: 5,
    minQuantity: 0,
    priceCents: 1000,
    costCents: 0,
    vatRate: 21,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...overrides,
  };
}

const WATER = product(1, { name: 'Agua', sku: 'AG-1', manufacturerId: ACME, costCents: 30 });
const COFFEE = product(2, {
  name: 'Café molido',
  manufacturerId: BETA,
  costCents: 250,
  vatRate: 10,
});
const BATTERIES = product(3, { name: 'Pilas', sku: 'PL-9', manufacturerId: ACME, costCents: 199 });
const BREAD = product(4, { name: 'Pan', vatRate: 4 });
const stock = [WATER, COFFEE, BATTERIES, BREAD];

type LineSpec = [name: string, quantity: number, unitCostCents: number, vatRate?: VatRate];

function purchase(number: number, lines: LineSpec[], overrides: Partial<Purchase> = {}): Purchase {
  const purchaseLines = lines.map(([name, quantity, unitCostCents, vatRate = 21], index) => ({
    productId: String(index).padStart(24, 'a'),
    name,
    quantity,
    unitCostCents,
    vatRate,
  }));
  const { baseCents, vatCents, totalCents } = purchaseTotals(purchaseLines);
  return {
    id: String(number).padStart(24, '0'),
    number,
    manufacturerId: ACME,
    manufacturerName: 'Acme',
    date: '2026-11-18',
    status: 'closed',
    lines: purchaseLines,
    baseCents,
    vatCents,
    totalCents,
    createdAt: '2026-11-18T09:32:00.000Z',
    ...overrides,
  };
}

const purchases = [
  purchase(12, [['Café molido', 4, 250, 10]], { reference: 'ALB-77' }),
  purchase(
    3,
    [
      ['Agua', 24, 30],
      ['Pilas', 2, 199],
    ],
    { manufacturerId: null, manufacturerName: '' },
  ),
  purchase(1, [['Pan', 10, 50, 4]], { manufacturerName: 'Panadería Íñigo' }),
];

describe('toPurchaseRows', () => {
  it('adds the units, the date and a name for a purchase with no provider', () => {
    const rows = toPurchaseRows(purchases);
    expect(rows.map((row) => row.units)).toEqual([4, 26, 10]);
    expect(rows[0]!.when).toBe('18 nov 2026');
    expect(rows[0]!.longWhen).toBe('18 de noviembre de 2026');
    expect(rows.map((row) => row.provider)).toEqual(['Acme', 'Sin proveedor', 'Panadería Íñigo']);
  });

  it('writes the day in Spanish without the dot of the month, or leaves what is not a day', () => {
    const [newYear, odd] = toPurchaseRows([
      purchase(7, [], { date: '2026-01-01' }),
      purchase(8, [], { date: 'ayer' }),
    ]);
    expect(newYear!.when).toBe('1 ene 2026');
    expect(odd!.when).toBe('ayer');
    expect(odd!.longWhen).toBe('ayer');
  });
});

describe('filterPurchases', () => {
  const numbers = (query: string) => filterPurchases(purchases, query).map(({ number }) => number);

  it('returns everything for an empty search', () => {
    expect(numbers('  ')).toEqual([12, 3, 1]);
  });

  it('finds by number, with or without the hash', () => {
    expect(numbers('12')).toEqual([12]);
    expect(numbers('#1')).toEqual([12, 1]);
  });

  it('finds by provider, delivery note and product, ignoring accents and case', () => {
    expect(numbers('inigo')).toEqual([1]);
    expect(numbers('alb-77')).toEqual([12]);
    expect(numbers('CAFE')).toEqual([12]);
    expect(numbers('pilas')).toEqual([3]);
  });

  it('finds by the reference of a product on a line', () => {
    const withSku = purchase(5, [['Agua', 1, 30]]);
    withSku.lines[0]!.sku = 'AG-1';
    expect(filterPurchases([withSku, ...purchases], 'ag-1')).toEqual([withSku]);
  });
});

describe('totals', () => {
  it('adds up what the purchases cost with VAT', () => {
    expect(purchasesTotal(purchases)).toBe(1100 + (871 + 482) + 520);
    expect(purchasesTotal([])).toBe(0);
  });

  it('works out the base of a line', () => {
    expect(lineBaseCents({ quantity: 24, unitCostCents: 30 })).toBe(720);
  });
});

describe('annulMessage', () => {
  it('says how many units leave the stock, agreeing in number', () => {
    expect(annulMessage(purchases[1]!)).toBe(
      '¿Anular la compra n.º 3? Sus 26 unidades saldrán otra vez del stock. No se puede deshacer.',
    );
    expect(annulMessage(purchase(9, [['Pan', 1, 50]]))).toContain('Su unidad saldrá');
  });
});

describe('pickerProducts', () => {
  const names = (query: string, manufacturerId: string | null, limit?: number) =>
    pickerProducts(stock, query, manufacturerId, limit).map(({ name }) => name);

  it('lists nothing with no text and no manufacturer', () => {
    expect(names('', null)).toEqual([]);
  });

  it('lists the products of the chosen manufacturer with no text', () => {
    expect(names('', ACME)).toEqual(['Agua', 'Pilas']);
  });

  it('finds by name or reference, ignoring accents and case', () => {
    expect(names('cafe', null)).toEqual(['Café molido']);
    expect(names('pl-9', null)).toEqual(['Pilas']);
  });

  it('puts the products of the chosen manufacturer first', () => {
    expect(names('p', null)).toEqual(['Pan', 'Pilas']);
    expect(names('p', ACME)).toEqual(['Pilas', 'Pan']);
  });

  it('caps the list', () => {
    expect(names('a', null, 2)).toEqual(['Agua', 'Café molido']);
  });

  it('does not reorder the stock it is given', () => {
    const before = [...stock];
    pickerProducts(stock, 'a', ACME);
    expect(stock).toEqual(before);
  });
});

describe('the purchase screen', () => {
  const line = purchase(5, [['Agua', 24, 30]]).lines[0]!;

  it('tells a purchase started and left as it was', () => {
    expect(isUntouched(purchase(1, [], { status: 'open' }))).toBe(true);
    expect(isUntouched(purchase(1, [['Agua', 1, 30]], { status: 'open' }))).toBe(false);
    expect(isUntouched(purchase(1, [], { status: 'open', reference: 'ALB-1' }))).toBe(false);
    expect(isUntouched(purchase(1, [], { status: 'closed' }))).toBe(false);
  });

  it('adds up the units of every line', () => {
    expect(purchaseUnits(purchases[1]!)).toBe(26);
  });

  it('shows each cell of a line as text, amounts as a euro field', () => {
    expect(cellText(line, 'quantity')).toBe('24');
    expect(cellText(line, 'cost')).toBe('0,30');
    expect(cellText(line, 'vat')).toBe('21');
    expect(cellText({ ...line, unitCostCents: 0 }, 'cost')).toBe('0,00');
  });

  it('turns what is typed into the change to send, and nothing when it is the same', () => {
    expect(readCell(line, 'quantity', ' 30 ')).toEqual({ ok: true, change: { quantity: 30 } });
    expect(readCell(line, 'quantity', '24')).toEqual({ ok: true, change: null });
    expect(readCell(line, 'cost', '0,45')).toEqual({ ok: true, change: { unitCostCents: 45 } });
    expect(readCell(line, 'cost', '')).toEqual({ ok: true, change: { unitCostCents: 0 } });
    expect(readCell(line, 'vat', '10')).toEqual({ ok: true, change: { vatRate: 10 } });
  });

  it('takes whole quantities from 1 and costs from 0, an empty cost being 0', () => {
    expect(readCell(line, 'cost', '7,5')).toEqual({ ok: true, change: { unitCostCents: 750 } });
    expect(readCell(line, 'cost', '0.31')).toEqual({ ok: true, change: { unitCostCents: 31 } });
  });

  it('says why a cell cannot be taken', () => {
    for (const text of ['0', '', '1,5', '-2', '1000001']) {
      expect(readCell(line, 'quantity', text)).toMatchObject({ ok: false });
    }
    expect(readCell(line, 'cost', 'mucho')).toMatchObject({ ok: false });
    expect(readCell(line, 'cost', '-1')).toMatchObject({ ok: false });
    expect(readCell(line, 'vat', '7,5')).toMatchObject({ ok: false });
  });

  it('offers to create a product only with a name the stock does not have', () => {
    expect(newProductName(stock, '  Café   en grano ')).toBe('Café en grano');
    expect(newProductName(stock, 'cafe MOLIDO')).toBeNull();
    expect(newProductName(stock, '   ')).toBeNull();
  });
});

describe('purchase table columns', () => {
  it('reads the optional columns stored, in table order, ignoring anything else', () => {
    expect(parseColumns(null)).toEqual([]);
    expect(parseColumns('not json')).toEqual([]);
    expect(parseColumns('{"base":true}')).toEqual([]);
    expect(parseColumns('["retail","nope","base"]')).toEqual(['base', 'retail']);
  });

  it('shows and hides a column, keeping the table order', () => {
    expect(toggleColumn(['retail'], 'base')).toEqual(['base', 'retail']);
    expect(toggleColumn(['base', 'retail'], 'base')).toEqual(['retail']);
  });

  it('works out the totals of a line with its purchase VAT and at its retail price', () => {
    const line = { quantity: 3, unitCostCents: 333, vatRate: 23 };
    expect(lineBaseCents(line)).toBe(999);
    expect(lineTotalCents(line)).toBe(1229);
    expect(lineRetailCents(line, { priceCents: 1290 })).toBe(3870);
  });
});

describe('product cells of a purchase line', () => {
  const ring = { priceCents: 1290, vatRate: 21 };

  it('shows the PVP and the sale VAT', () => {
    expect(productCellText(ring, 'price')).toBe('12,90');
    expect(productCellText(ring, 'saleVat')).toBe('21');
  });

  it('reads a new PVP or sale VAT, nothing when unchanged, and refuses wrong ones', () => {
    expect(readProductCell(ring, 'price', '14,5')).toEqual({
      ok: true,
      change: { priceCents: 1450 },
    });
    expect(readProductCell(ring, 'price', '12,90')).toEqual({ ok: true, change: null });
    expect(readProductCell(ring, 'price', 'abc')).toMatchObject({ ok: false });
    expect(readProductCell(ring, 'saleVat', '10')).toEqual({ ok: true, change: { vatRate: 10 } });
    expect(readProductCell(ring, 'saleVat', '7,5')).toMatchObject({ ok: false });
  });
});
