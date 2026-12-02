import type { Manufacturer } from '@rayrecords/shared';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_MANUFACTURER_DRAFT,
  filterManufacturers,
  manufacturerDraftOf,
  productCounts,
  productsLabel,
  readManufacturerDraft,
  toCreateManufacturer,
  toManufacturerRows,
  toUpdateManufacturer,
  movePurchase,
} from './manufacturers-logic';

function manufacturer(id: number, overrides: Partial<Manufacturer>): Manufacturer {
  return {
    id: String(id).padStart(24, '0'),
    name: 'Proveedor',
    purchaseCount: 0,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...overrides,
  };
}

const ACME = manufacturer(1, {
  name: 'Distribuciones Ácme',
  contact: 'Lucía Peña',
  phone: '600 111 222',
  email: 'pedidos@acme.example',
  taxId: 'B12345678',
});
const ZETA = manufacturer(2, { name: 'zeta café' });
const BETA = manufacturer(3, { name: 'Beta', notes: 'Reparte los martes' });

describe('productCounts', () => {
  it('counts the products of each manufacturer and skips the ones without', () => {
    const counts = productCounts([
      { manufacturerId: ACME.id },
      { manufacturerId: ACME.id },
      { manufacturerId: null },
      { manufacturerId: BETA.id },
    ]);
    expect(counts.get(ACME.id)).toBe(2);
    expect(counts.get(BETA.id)).toBe(1);
    expect(counts.size).toBe(2);
  });
});

describe('toManufacturerRows', () => {
  it('sorts by name without minding case or accents and adds the product count', () => {
    const rows = toManufacturerRows(
      [ZETA, ACME, BETA],
      [{ manufacturerId: ACME.id }, { manufacturerId: ACME.id }],
    );
    expect(rows.map((row) => row.name)).toEqual(['Beta', 'Distribuciones Ácme', 'zeta café']);
    expect(rows.map((row) => row.productCount)).toEqual([0, 2, 0]);
  });
});

describe('filterManufacturers', () => {
  const all = [ACME, ZETA, BETA];

  it('returns everything for an empty search', () => {
    expect(filterManufacturers(all, '  ')).toEqual(all);
  });

  it('finds by name ignoring accents and case', () => {
    expect(filterManufacturers(all, 'acme')).toEqual([ACME]);
    expect(filterManufacturers(all, 'CAFE')).toEqual([ZETA]);
  });

  it('finds by contact, phone, email and tax id', () => {
    expect(filterManufacturers(all, 'lucia')).toEqual([ACME]);
    expect(filterManufacturers(all, '600 111')).toEqual([ACME]);
    expect(filterManufacturers(all, 'pedidos@')).toEqual([ACME]);
    expect(filterManufacturers(all, 'b1234')).toEqual([ACME]);
  });

  it('does not look at the notes', () => {
    expect(filterManufacturers(all, 'martes')).toEqual([]);
  });
});

describe('movePurchase', () => {
  it('counts the purchase for the new manufacturer and no longer for the old one', () => {
    const a = manufacturer(1, { purchaseCount: 3 });
    const b = manufacturer(2, { purchaseCount: 0 });
    const counts = (list: Manufacturer[]) => list.map((m) => m.purchaseCount);
    expect(counts(movePurchase([a, b], a.id, b.id))).toEqual([2, 1]);
    expect(counts(movePurchase([a, b], null, a.id))).toEqual([4, 0]);
    expect(counts(movePurchase([a, b], b.id, null))).toEqual([3, 0]);
  });
});

describe('productsLabel', () => {
  it('agrees in number', () => {
    expect(productsLabel(0)).toBe('Sin productos');
    expect(productsLabel(1)).toBe('1 producto');
    expect(productsLabel(4)).toBe('4 productos');
  });
});

describe('manufacturerDraftOf', () => {
  it('turns the missing fields into empty text', () => {
    expect(manufacturerDraftOf(ZETA)).toEqual({ ...EMPTY_MANUFACTURER_DRAFT, name: 'zeta café' });
    expect(manufacturerDraftOf(ACME).contact).toBe('Lucía Peña');
  });
});

describe('readManufacturerDraft', () => {
  it('asks for a name', () => {
    expect(readManufacturerDraft({ ...EMPTY_MANUFACTURER_DRAFT, name: '   ' })).toEqual({
      ok: false,
      field: 'name',
      message: 'El nombre no puede estar vacío',
    });
  });

  it('trims the texts and reads the empty ones as null', () => {
    const result = readManufacturerDraft({
      name: '  Beta  ',
      contact: ' Ana ',
      phone: '',
      email: '  ',
      taxId: '',
      notes: '',
    });
    expect(result).toEqual({
      ok: true,
      values: { name: 'Beta', contact: 'Ana', phone: null, email: null, taxId: null, notes: null },
    });
  });

  it('rejects a text longer than the API takes', () => {
    const result = readManufacturerDraft({ ...EMPTY_MANUFACTURER_DRAFT, name: 'x'.repeat(81) });
    expect(result).toMatchObject({ ok: false, field: 'name' });
    const phone = readManufacturerDraft({
      ...EMPTY_MANUFACTURER_DRAFT,
      name: 'Beta',
      phone: '9'.repeat(41),
    });
    expect(phone).toMatchObject({ ok: false, field: 'phone' });
  });

  it('rejects an email that is not one', () => {
    const result = readManufacturerDraft({
      ...EMPTY_MANUFACTURER_DRAFT,
      name: 'Beta',
      email: 'pedidos',
    });
    expect(result).toEqual({ ok: false, field: 'email', message: 'El email no es válido' });
  });
});

describe('toCreateManufacturer and toUpdateManufacturer', () => {
  const values = {
    name: 'Beta',
    contact: 'Ana',
    phone: null,
    email: null,
    taxId: 'B1',
    notes: null,
  };

  it('leaves the empty fields out of a new manufacturer', () => {
    expect(toCreateManufacturer(values)).toEqual({ name: 'Beta', contact: 'Ana', taxId: 'B1' });
  });

  it('sends the empty fields of an edit as null, so they are cleared', () => {
    expect(toUpdateManufacturer(values)).toEqual(values);
  });
});
