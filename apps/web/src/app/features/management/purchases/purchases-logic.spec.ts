import type { Product, Purchase, VatRate } from '@rayrecords/shared';
import { describe, expect, it } from 'vitest';
import {
  addMissingProducts,
  addProduct,
  annulMessage,
  centsToField,
  draftLineOf,
  draftTotals,
  emptyPurchaseDraft,
  filterPurchases,
  formatPurchaseDate,
  lineBaseCents,
  lineField,
  parseBoughtQuantity,
  parseUnitCost,
  pickerProducts,
  productsOf,
  purchaseTotals,
  purchasesTotal,
  readPurchaseDraft,
  toPurchaseRows,
  viewDraftLines,
  type PurchaseDraft,
} from './purchases-logic';

const ACME = '1'.repeat(24);
const BETA = '2'.repeat(24);
const TODAY = '2026-11-30';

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

describe('formatPurchaseDate', () => {
  it('writes the day in Spanish without the dot of the month', () => {
    expect(formatPurchaseDate('2026-11-18')).toBe('18 nov 2026');
    expect(formatPurchaseDate('2026-01-01')).toBe('1 ene 2026');
  });

  it('leaves a text that is not a day as it is', () => {
    expect(formatPurchaseDate('ayer')).toBe('ayer');
  });
});

describe('toPurchaseRows', () => {
  it('adds the units, the date and a name for a purchase with no provider', () => {
    const rows = toPurchaseRows(purchases);
    expect(rows.map((row) => row.units)).toEqual([4, 26, 10]);
    expect(rows[0]!.when).toBe('18 nov 2026');
    expect(rows.map((row) => row.provider)).toEqual(['Acme', 'Sin proveedor', 'Panadería Íñigo']);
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

  it('taxes each rate once, so the rows add up to the total', () => {
    const totals = purchaseTotals([
      { quantity: 3, unitCostCents: 33, vatRate: 21 },
      { quantity: 1, unitCostCents: 33, vatRate: 21 },
      { quantity: 2, unitCostCents: 105, vatRate: 10 },
    ]);
    // 21 %: 99 → 120 and 33 → 40, 160 together; 10 %: 210 → 231.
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
});

describe('annulMessage', () => {
  it('says how many units leave the stock, agreeing in number', () => {
    expect(annulMessage(purchases[1]!)).toBe(
      '¿Anular la compra n.º 3? Sus 26 unidades saldrán otra vez del stock. No se puede deshacer.',
    );
    expect(annulMessage(purchase(9, [['Pan', 1, 50]]))).toContain('Su unidad saldrá');
  });
});

describe('draft lines', () => {
  it('writes cents as the text of a euro field', () => {
    expect(centsToField(750)).toBe('7,50');
    expect(centsToField(5)).toBe('0,05');
    expect(centsToField(0)).toBe('');
  });

  it('starts a line with one unit at the cost of the stock', () => {
    expect(draftLineOf(COFFEE)).toEqual({ productId: COFFEE.id, quantity: '1', cost: '2,50' });
    expect(draftLineOf(BREAD).cost).toBe('');
  });

  it('adds a product as a new line at the end', () => {
    const lines = addProduct([draftLineOf(WATER)], COFFEE);
    expect(lines.map((line) => line.productId)).toEqual([WATER.id, COFFEE.id]);
  });

  it('adds one unit to the line of a product that is already there', () => {
    const lines = addProduct([{ productId: WATER.id, quantity: '5', cost: '0,25' }], WATER);
    expect(lines).toEqual([{ productId: WATER.id, quantity: '6', cost: '0,25' }]);
  });

  it('leaves a line alone when its quantity is not a number yet', () => {
    const lines = [{ productId: WATER.id, quantity: 'dos', cost: '0,25' }];
    expect(addProduct(lines, WATER)).toEqual(lines);
  });

  it('adds only the products that have no line', () => {
    const lines = addMissingProducts(
      [{ productId: WATER.id, quantity: '7', cost: '0,10' }],
      [WATER, BATTERIES],
    );
    expect(lines).toEqual([
      { productId: WATER.id, quantity: '7', cost: '0,10' },
      { productId: BATTERIES.id, quantity: '1', cost: '1,99' },
    ]);
  });
});

describe('productsOf', () => {
  it('lists the products of a manufacturer by name', () => {
    expect(productsOf([BATTERIES, COFFEE, WATER], ACME)).toEqual([WATER, BATTERIES]);
  });

  it('is empty with no manufacturer', () => {
    expect(productsOf(stock, null)).toEqual([]);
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

describe('parseBoughtQuantity and parseUnitCost', () => {
  it('takes whole quantities from 1', () => {
    expect(parseBoughtQuantity(' 12 ')).toBe(12);
    expect(parseBoughtQuantity('0')).toBeNull();
    expect(parseBoughtQuantity('')).toBeNull();
    expect(parseBoughtQuantity('1,5')).toBeNull();
    expect(parseBoughtQuantity('-2')).toBeNull();
    expect(parseBoughtQuantity('1000001')).toBeNull();
  });

  it('takes amounts from 0, an empty one being 0', () => {
    expect(parseUnitCost('7,5')).toBe(750);
    expect(parseUnitCost('0.30')).toBe(30);
    expect(parseUnitCost('')).toBe(0);
    expect(parseUnitCost('-1')).toBeNull();
    expect(parseUnitCost('siete')).toBeNull();
  });
});

describe('viewDraftLines and draftTotals', () => {
  const lines = [
    { productId: WATER.id, quantity: '24', cost: '0,30' },
    { productId: COFFEE.id, quantity: '4', cost: '2,50' },
  ];

  it('works out the cost with VAT and the base of each line', () => {
    const [water, coffee] = viewDraftLines(lines, stock);
    expect(water).toMatchObject({
      product: WATER,
      quantityValue: 24,
      unitCostCents: 30,
      unitGrossCents: 36,
      baseCents: 720,
    });
    expect(coffee).toMatchObject({ unitGrossCents: 275, baseCents: 1000 });
  });

  it('leaves blank what cannot be worked out yet', () => {
    const [line] = viewDraftLines([{ productId: WATER.id, quantity: '', cost: 'x' }], stock);
    expect(line).toMatchObject({ quantityValue: null, unitCostCents: null, baseCents: null });
    expect(line!.unitGrossCents).toBeNull();
  });

  it('keeps a line whose product is gone from the stock', () => {
    const [line] = viewDraftLines([{ productId: 'f'.repeat(24), quantity: '1', cost: '1' }], stock);
    expect(line!.product).toBeUndefined();
    expect(line!.unitGrossCents).toBeNull();
  });

  it('adds up base, VAT by rate and total', () => {
    // 720 at 21 % is 871; 1000 at 10 % is 1100.
    expect(draftTotals(viewDraftLines(lines, stock))).toMatchObject({
      baseCents: 1720,
      vatCents: 251,
      totalCents: 1971,
    });
  });

  it('counts only the lines that read as numbers', () => {
    const views = viewDraftLines(
      [...lines, { productId: BATTERIES.id, quantity: 'muchas', cost: '1,99' }],
      stock,
    );
    expect(draftTotals(views).baseCents).toBe(1720);
  });
});

describe('readPurchaseDraft', () => {
  const draft = (overrides: Partial<PurchaseDraft> = {}): PurchaseDraft => ({
    ...emptyPurchaseDraft(TODAY),
    lines: [{ productId: WATER.id, quantity: '24', cost: '0,30' }],
    ...overrides,
  });
  const names = new Map(stock.map(({ id, name }) => [id, name]));

  it('starts an empty draft today, with no provider', () => {
    expect(emptyPurchaseDraft(TODAY)).toEqual({
      manufacturerId: null,
      date: TODAY,
      reference: '',
      notes: '',
      lines: [],
    });
  });

  it('reads a full draft into what the API takes', () => {
    const result = readPurchaseDraft(
      draft({
        manufacturerId: ACME,
        date: '2026-11-28',
        reference: ' ALB-1 ',
        notes: ' Llegó tarde ',
        lines: [
          { productId: WATER.id, quantity: '24', cost: '0,30' },
          { productId: BREAD.id, quantity: '3', cost: '' },
        ],
      }),
      TODAY,
    );
    expect(result).toEqual({
      ok: true,
      values: {
        manufacturerId: ACME,
        date: '2026-11-28',
        reference: 'ALB-1',
        notes: 'Llegó tarde',
        lines: [
          { productId: WATER.id, quantity: 24, unitCostCents: 30 },
          { productId: BREAD.id, quantity: 3, unitCostCents: 0 },
        ],
      },
    });
  });

  it('leaves the empty reference and notes out', () => {
    const result = readPurchaseDraft(draft(), TODAY);
    expect(result.ok && Object.keys(result.values)).toEqual(['manufacturerId', 'date', 'lines']);
  });

  it('asks for a date that is not in the future', () => {
    expect(readPurchaseDraft(draft({ date: '' }), TODAY)).toMatchObject({
      ok: false,
      field: 'date',
    });
    expect(readPurchaseDraft(draft({ date: '2026-12-01' }), TODAY)).toMatchObject({
      ok: false,
      field: 'date',
      message: 'La fecha de recepción no puede ser futura',
    });
  });

  it('asks for at least one line, pointing at the search', () => {
    expect(readPurchaseDraft(draft({ lines: [] }), TODAY)).toEqual({
      ok: false,
      field: 'search',
      message: 'Añade al menos un producto a la compra',
    });
  });

  it('points at the first wrong quantity, naming its product', () => {
    const result = readPurchaseDraft(
      draft({
        lines: [
          { productId: WATER.id, quantity: '2', cost: '0,30' },
          { productId: COFFEE.id, quantity: '0', cost: 'x' },
        ],
      }),
      TODAY,
      names,
    );
    expect(result).toEqual({
      ok: false,
      field: lineField('quantity', COFFEE.id),
      message: 'La cantidad de «Café molido» debe ser un número entero, 1 o más',
    });
  });

  it('points at a cost that is not an amount', () => {
    const result = readPurchaseDraft(
      draft({ lines: [{ productId: WATER.id, quantity: '2', cost: '-3' }] }),
      TODAY,
    );
    expect(result).toEqual({
      ok: false,
      field: `cost-${WATER.id}`,
      message: 'El coste no es válido; por ejemplo 7,50',
    });
  });

  it('rejects texts longer than the API takes', () => {
    expect(readPurchaseDraft(draft({ reference: 'x'.repeat(61) }), TODAY)).toMatchObject({
      ok: false,
      field: 'reference',
    });
    expect(readPurchaseDraft(draft({ notes: 'x'.repeat(501) }), TODAY)).toMatchObject({
      ok: false,
      field: 'notes',
    });
  });
});
