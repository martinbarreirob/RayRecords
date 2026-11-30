import { HttpErrorResponse } from '@angular/common/http';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import {
  DEFAULT_TIME_ZONE,
  todayIn,
  type CreatePurchase,
  type Manufacturer,
  type Product,
  type Purchase,
  type VatRate,
} from '@rayrecords/shared';
import { NEVER, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ApiClient, type PurchasesQuery } from '../../../core/api/api-client';
import { providePrimeNgTheme } from '../../../core/theme/provide-primeng';
import { purchaseTotals } from './purchases-logic';
import { PurchasesPage } from './purchases-page';

function manufacturer(id: number, name: string): Manufacturer {
  return {
    id: String(id).repeat(24),
    name,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
  };
}

const ACME = manufacturer(1, 'Acme');
const BETA = manufacturer(2, 'Beta');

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

const WATER = product(1, { name: 'Agua', sku: 'AG-1', manufacturerId: ACME.id, costCents: 30 });
const COFFEE = product(2, {
  name: 'Café molido',
  manufacturerId: BETA.id,
  costCents: 250,
  vatRate: 10,
});
const BATTERIES = product(3, { name: 'Pilas', manufacturerId: ACME.id, costCents: 199 });
const stock = [WATER, COFFEE, BATTERIES];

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
    manufacturerId: ACME.id,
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
  purchase(3, [['Café molido', 4, 250, 10]], {
    manufacturerId: BETA.id,
    manufacturerName: 'Beta',
    reference: 'ALB-77',
    notes: 'Llegó una caja abierta',
  }),
  purchase(2, [
    ['Agua', 24, 30],
    ['Pilas', 2, 199],
  ]),
  purchase(1, [['Pan', 10, 50, 4]], { manufacturerId: null, manufacturerName: '' }),
];

describe('PurchasesPage', () => {
  interface Options {
    load?: () => unknown;
    proveedor?: string;
    nueva?: string;
    api?: Partial<Record<keyof ApiClient, unknown>>;
  }

  function setup({ load = () => of(purchases), proveedor, nueva, api: overrides }: Options = {}) {
    const api = {
      purchases: vi.fn((_query?: PurchasesQuery) => load()),
      manufacturers: vi.fn(() => of([ACME, BETA])),
      products: vi.fn(() => of(stock)),
      createPurchase: vi.fn((_input: CreatePurchase) => of(purchase(4, [['Agua', 6, 30]]))),
      deletePurchase: vi.fn((_id: string) => of(undefined)),
      createManufacturer: vi.fn(),
      ...overrides,
    };
    TestBed.configureTestingModule({
      providers: [provideRouter([]), providePrimeNgTheme(), { provide: ApiClient, useValue: api }],
    });
    const fixture = TestBed.createComponent(PurchasesPage);
    if (proveedor) fixture.componentRef.setInput('proveedor', proveedor);
    if (nueva) fixture.componentRef.setInput('nueva', nueva);
    fixture.detectChanges();
    return { fixture, api };
  }

  type Fixture = ComponentFixture<PurchasesPage>;
  const el = (fixture: Fixture) => fixture.nativeElement as HTMLElement;
  const numbers = (fixture: Fixture) =>
    [...el(fixture).querySelectorAll('.open')].map((node) => node.textContent?.trim());
  const detailTitle = (fixture: Fixture) =>
    el(fixture).querySelector('.detail h2')?.textContent?.trim();
  const text = (node: Element | null | undefined) => node?.textContent?.replace(/\s+/g, ' ').trim();
  const dialog = () => document.querySelector<HTMLElement>('.purchase-dialog');
  const byId = <T extends HTMLElement = HTMLInputElement>(id: string) =>
    document.getElementById(id) as T;

  function type(fixture: Fixture, value: string): void {
    const input = el(fixture).querySelector<HTMLInputElement>('.search input')!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  /** Lets the forms wire the fields that were just drawn. */
  async function settle(fixture: Fixture): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function openDialog(fixture: Fixture): Promise<void> {
    el(fixture).querySelector<HTMLButtonElement>('app-add-button button')!.click();
    await settle(fixture);
  }

  async function fill(fixture: Fixture, id: string, value: string): Promise<void> {
    const input = byId(id);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await settle(fixture);
  }

  async function submit(fixture: Fixture): Promise<void> {
    byId('purchase-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await settle(fixture);
  }

  const matches = () =>
    [...document.querySelectorAll<HTMLButtonElement>('.purchase-dialog .match')].map((node) =>
      node.querySelector('.match-name')?.firstChild?.textContent?.trim(),
    );

  async function pick(fixture: Fixture, name: string): Promise<void> {
    const button = [
      ...document.querySelectorAll<HTMLButtonElement>('.purchase-dialog .match'),
    ].find((node) => node.textContent?.includes(name))!;
    button.click();
    await settle(fixture);
  }

  function accept(fixture: Fixture): void {
    fixture.detectChanges();
    document.querySelector<HTMLButtonElement>('.p-confirmdialog-accept-button')!.click();
    fixture.detectChanges();
  }

  describe('list', () => {
    it('announces the loading until the purchases arrive', () => {
      const { fixture, api } = setup({ load: () => NEVER });
      expect(api.purchases).toHaveBeenCalledTimes(1);
      expect(api.purchases).toHaveBeenCalledWith({ limit: 200 });
      expect(el(fixture).querySelector('[role="status"]')?.textContent).toContain('Cargando');
      expect(el(fixture).querySelector('.detail-empty')).toBeNull();
    });

    it('lists the purchases and opens the newest one', () => {
      const { fixture } = setup();
      expect(numbers(fixture)).toEqual(['#3', '#2', '#1']);
      const cells = [...el(fixture).querySelectorAll('tbody tr')[1]!.querySelectorAll('td')].map(
        (cell) => text(cell),
      );
      expect(cells.slice(0, 4)).toEqual(['#2', '18 nov 2026', 'Acme', '26']);
      expect(cells[4]).toContain('13,53');
      expect(text(el(fixture).querySelectorAll('tbody tr')[2]!.querySelector('.c-provider'))).toBe(
        'Sin proveedor',
      );
      expect(detailTitle(fixture)).toBe('Compra n.º 3');
      expect(text(el(fixture).querySelector('.shown'))).toContain('3 compras');
      expect(text(el(fixture).querySelector('.list .summary'))).toContain('3 compras');
    });

    it('shows the provider, the delivery note, the lines and the totals of a purchase', () => {
      const { fixture } = setup();
      const meta = text(el(fixture).querySelector('.detail .meta'));
      expect(meta).toContain('ProveedorBeta');
      expect(meta).toContain('Albarán / factura n.ºALB-77');
      expect(meta).toContain('NotasLlegó una caja abierta');

      el(fixture).querySelectorAll<HTMLButtonElement>('.open')[1]!.click();
      fixture.detectChanges();
      expect(detailTitle(fixture)).toBe('Compra n.º 2');
      expect(text(el(fixture).querySelector('.detail .meta'))).not.toContain('Albarán');
      const lines = [...el(fixture).querySelectorAll('.detail .lines li')].map((li) => text(li));
      expect(lines).toHaveLength(2);
      expect(lines[0]).toContain('24 × Agua');
      expect(lines[0]).toContain('IVA 21 %');
      expect(lines[0]).toContain('7,20');
      const foot = text(el(fixture).querySelector('.detail-foot'))!;
      expect(foot).toContain('26 unidades');
      expect(foot).toMatch(/Base ?11,18/);
      expect(foot).toMatch(/IVA ?2,35/);
      expect(foot).toMatch(/Total ?13,53/);
      expect(text(el(fixture).querySelector('tr.selected .open'))).toBe('#2');
    });

    it('searches by provider, delivery note or product', () => {
      const { fixture } = setup();
      type(fixture, 'beta');
      expect(numbers(fixture)).toEqual(['#3']);
      type(fixture, 'pilas');
      expect(numbers(fixture)).toEqual(['#2']);
      expect(detailTitle(fixture)).toBe('Compra n.º 2');
      type(fixture, 'zumo');
      expect(el(fixture).querySelector('.list .empty')?.textContent).toContain('Ninguna compra');
      expect(el(fixture).querySelector('.detail-empty')).not.toBeNull();
    });

    it('asks only for the purchases of the provider named in the address', () => {
      const { fixture, api } = setup({ proveedor: ACME.id });
      expect(api.purchases).toHaveBeenCalledTimes(1);
      expect(api.purchases).toHaveBeenCalledWith({ limit: 200, manufacturer: ACME.id });
      expect(text(el(fixture).querySelector('.filters-toggle .badge'))).toBe('1');

      const clear = [...el(fixture).querySelectorAll<HTMLButtonElement>('.toolbar button')].find(
        (button) => text(button) === 'Quitar filtros',
      )!;
      clear.click();
      fixture.detectChanges();
      expect(api.purchases).toHaveBeenLastCalledWith({ limit: 200 });
      expect(el(fixture).querySelector('.filters-toggle .badge')).toBeNull();
    });

    it('keeps the filters folded and asks the server again when a range is picked', () => {
      const { fixture, api } = setup();
      const panel = el(fixture).querySelector<HTMLElement>('#purchases-filters')!;
      expect(panel.hidden).toBe(true);
      el(fixture).querySelector<HTMLButtonElement>('.filters-toggle')!.click();
      fixture.detectChanges();
      expect(panel.hidden).toBe(false);

      const preset = (label: string) =>
        [...panel.querySelectorAll<HTMLButtonElement>('.segmented button')].find(
          (button) => text(button) === label,
        )!;
      expect(preset('Todo').getAttribute('aria-pressed')).toBe('true');
      preset('Hoy').click();
      fixture.detectChanges();
      const today = todayIn(DEFAULT_TIME_ZONE);
      expect(api.purchases).toHaveBeenLastCalledWith({ limit: 200, from: today, to: today });
      expect(preset('Hoy').getAttribute('aria-pressed')).toBe('true');
      expect(text(el(fixture).querySelector('.filters-toggle .badge'))).toBe('1');
    });

    it('says so when the filters leave no purchases', () => {
      const { fixture } = setup({ load: () => of([]), proveedor: BETA.id });
      expect(el(fixture).querySelector('.list .empty')?.textContent).toContain('esos filtros');
    });

    it('says what purchases are for when there are none', () => {
      const { fixture } = setup({ load: () => of([]) });
      expect(el(fixture).querySelector('.list .empty')?.textContent).toContain('Nueva compra');
    });

    it('shows the error when the purchases cannot be loaded', () => {
      const { fixture } = setup({ load: () => throwError(() => new Error('sin conexión')) });
      expect(el(fixture).querySelector('.alert[role="alert"]')).not.toBeNull();
    });

    it('opens the purchase as a bottom sheet on a phone and closes it with Escape', () => {
      // jsdom has no matchMedia: a phone is one that says every query matches.
      const original = window.matchMedia;
      window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia;
      try {
        const { fixture } = setup();
        const sheet = el(fixture).querySelector('.sheet')!;
        expect(sheet.classList.contains('is-closed')).toBe(true);
        el(fixture).querySelectorAll<HTMLElement>('.open')[1]!.click();
        fixture.detectChanges();
        expect(sheet.classList.contains('is-expanded')).toBe(true);
        expect(text(sheet.querySelector('.sheet-name'))).toBe('Compra n.º 2');
        expect(text(sheet.querySelector('.sheet-actions'))).toContain('Anular compra');
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        fixture.detectChanges();
        expect(sheet.classList.contains('is-closed')).toBe(true);
      } finally {
        window.matchMedia = original;
      }
    });
  });

  describe('annulling', () => {
    it('annuls a purchase after confirming that its units leave the stock', () => {
      const { fixture, api } = setup();
      el(fixture).querySelector<HTMLButtonElement>('.detail .annul')!.click();
      fixture.detectChanges();
      expect(document.querySelector('.p-confirmdialog')?.textContent).toContain(
        'Sus 4 unidades saldrán otra vez del stock',
      );
      expect(api.deletePurchase).not.toHaveBeenCalled();

      accept(fixture);
      expect(api.deletePurchase).toHaveBeenCalledWith(purchases[0]!.id);
      expect(numbers(fixture)).toEqual(['#2', '#1']);
      expect(detailTitle(fixture)).toBe('Compra n.º 2');
    });

    it('shows what the server says when some units were already sold', () => {
      const conflict = new HttpErrorResponse({
        status: 409,
        error: { error: { message: 'No se puede anular: ya se vendieron unidades de «Café»' } },
      });
      const { fixture } = setup({ api: { deletePurchase: () => throwError(() => conflict) } });
      el(fixture).querySelector<HTMLButtonElement>('.detail .annul')!.click();
      accept(fixture);
      expect(el(fixture).querySelector('.alert[role="alert"]')?.textContent).toContain(
        'ya se vendieron unidades',
      );
      expect(numbers(fixture)).toEqual(['#3', '#2', '#1']);
    });
  });

  describe('new purchase', () => {
    it('opens the dialog from the button, with the hint and today as the date', async () => {
      const { fixture, api } = setup();
      expect(dialog()).toBeNull();
      await openDialog(fixture);
      expect(dialog()?.textContent).toContain('Nueva compra');
      expect(dialog()?.textContent).toContain('las unidades se suman al stock');
      expect(api.products).toHaveBeenCalledTimes(1);
      expect(matches()).toEqual([]);
      expect(text(dialog()?.querySelector('.totals'))).toMatch(/Total ?0,00/);
    });

    it('opens the dialog when the address asks for a new purchase', async () => {
      const { fixture } = setup({ nueva: '1' });
      await settle(fixture);
      expect(dialog()?.textContent).toContain('Registrar compra');
    });

    it('does not record a purchase with no lines', async () => {
      const { fixture, api } = setup();
      await openDialog(fixture);
      await submit(fixture);
      expect(api.createPurchase).not.toHaveBeenCalled();
      expect(dialog()?.querySelector('.alert')?.textContent).toContain(
        'Añade al menos un producto',
      );
      expect(byId('purchase-search').getAttribute('aria-invalid')).toBe('true');
    });

    it('finds products, adds them once and records the purchase', async () => {
      const { fixture, api } = setup();
      await openDialog(fixture);

      await fill(fixture, 'purchase-search', 'a');
      expect(matches()).toEqual(['Agua', 'Café molido', 'Pilas']);
      await pick(fixture, 'Agua');
      // The cost of the stock is the starting point, and its VAT is shown next to it.
      expect(byId('purchase-quantity-' + WATER.id).value).toBe('1');
      expect(byId('purchase-cost-' + WATER.id).value).toBe('0,30');
      const line = dialog()!.querySelector('.lines .line')!;
      expect(text(line.querySelector('.line-name'))).toContain('AG-1 · En stock: 5');
      expect(text(line.querySelector('.gross'))).toContain('0,36');

      // Picking it again adds a unit to its line instead of a second line.
      await pick(fixture, 'Agua');
      expect(dialog()!.querySelectorAll('.lines .line')).toHaveLength(1);
      expect(byId('purchase-quantity-' + WATER.id).value).toBe('2');

      await pick(fixture, 'Café molido');
      await fill(fixture, 'purchase-quantity-' + WATER.id, '24');
      await fill(fixture, 'purchase-cost-' + COFFEE.id, '2,00');
      await fill(fixture, 'purchase-quantity-' + COFFEE.id, '4');
      await fill(fixture, 'purchase-reference', ' ALB-9 ');

      // 720 at 21 % is 871 and 800 at 10 % is 880.
      const totals = text(dialog()!.querySelector('.totals'))!;
      expect(totals).toMatch(/Base ?15,20/);
      expect(totals).toMatch(/IVA ?2,31/);
      expect(totals).toMatch(/Total ?17,51/);

      await submit(fixture);
      expect(api.createPurchase).toHaveBeenCalledWith({
        manufacturerId: null,
        date: todayIn(DEFAULT_TIME_ZONE),
        reference: 'ALB-9',
        lines: [
          { productId: WATER.id, quantity: 24, unitCostCents: 30 },
          { productId: COFFEE.id, quantity: 4, unitCostCents: 200 },
        ],
      });
      // The list is read again and the new purchase is the one shown.
      expect(api.purchases).toHaveBeenCalledTimes(2);
      expect(fixture.componentInstance['editorOpen']()).toBe(false);
    });

    it('shows the new purchase at once and selects it', async () => {
      const created = purchase(4, [['Agua', 6, 30]]);
      const { fixture } = setup({
        load: vi
          .fn()
          .mockReturnValueOnce(of(purchases))
          .mockReturnValue(of([created, ...purchases])),
      });
      // An older purchase is open when the new one is recorded.
      el(fixture).querySelectorAll<HTMLButtonElement>('.open')[2]!.click();
      await openDialog(fixture);
      await fill(fixture, 'purchase-search', 'agua');
      await pick(fixture, 'Agua');
      await submit(fixture);
      expect(numbers(fixture)).toEqual(['#4', '#3', '#2', '#1']);
      expect(detailTitle(fixture)).toBe('Compra n.º 4');
    });

    it('points at the first wrong line and does not record it', async () => {
      const { fixture, api } = setup();
      await openDialog(fixture);
      await fill(fixture, 'purchase-search', 'pilas');
      await pick(fixture, 'Pilas');
      await fill(fixture, 'purchase-quantity-' + BATTERIES.id, '0');
      await submit(fixture);
      expect(api.createPurchase).not.toHaveBeenCalled();
      expect(dialog()?.querySelector('.alert')?.textContent).toContain('La cantidad de «Pilas»');
      expect(byId('purchase-quantity-' + BATTERIES.id).getAttribute('aria-invalid')).toBe('true');
    });

    it('starts from the provider of the list and adds all its products in one go', async () => {
      const { fixture, api } = setup({ proveedor: ACME.id });
      await openDialog(fixture);
      // With no text the picker lists that provider's products.
      expect(matches()).toEqual(['Agua', 'Pilas']);
      const addAll = dialog()!.querySelector<HTMLButtonElement>('.add-all')!;
      expect(text(addAll)).toBe('Añadir todos los productos de este proveedor');
      addAll.click();
      await settle(fixture);
      expect(dialog()!.querySelectorAll('.lines .line')).toHaveLength(2);
      expect(dialog()!.querySelector('.add-all')).toBeNull();
      expect(dialog()!.querySelectorAll('.match .badge')).toHaveLength(2);

      await submit(fixture);
      expect(api.createPurchase).toHaveBeenCalledWith({
        manufacturerId: ACME.id,
        date: todayIn(DEFAULT_TIME_ZONE),
        lines: [
          { productId: WATER.id, quantity: 1, unitCostCents: 30 },
          { productId: BATTERIES.id, quantity: 1, unitCostCents: 199 },
        ],
      });
    });

    it('removes a line', async () => {
      const { fixture } = setup({ proveedor: ACME.id });
      await openDialog(fixture);
      dialog()!.querySelector<HTMLButtonElement>('.add-all')!.click();
      await settle(fixture);
      dialog()!.querySelector<HTMLButtonElement>('[aria-label^="Quitar Agua"]')!.click();
      await settle(fixture);
      const names = [...dialog()!.querySelectorAll('.lines .line .name')].map((node) => text(node));
      expect(names).toEqual(['Pilas']);
    });

    it('creates a provider without leaving the dialog and chooses it', async () => {
      const gamma = manufacturer(3, 'Gamma');
      const { fixture, api } = setup({ api: { createManufacturer: vi.fn(() => of(gamma)) } });
      await openDialog(fixture);
      await fill(fixture, 'purchase-search', 'agua');
      await pick(fixture, 'Agua');

      dialog()!.querySelector<HTMLButtonElement>('.new-provider')!.click();
      await settle(fixture);
      expect(document.querySelector('.manufacturer-dialog')?.textContent).toContain(
        'Nuevo proveedor',
      );
      await fill(fixture, 'manufacturer-name', 'Gamma');
      byId('manufacturer-form').dispatchEvent(new Event('submit', { cancelable: true }));
      await settle(fixture);
      expect(api.createManufacturer).toHaveBeenCalledWith({ name: 'Gamma' });
      // Only the provider was saved: the purchase is still being written.
      expect(api.createPurchase).not.toHaveBeenCalled();
      expect(text(dialog()!.querySelector('.provider-row .p-select-label'))).toBe('Gamma');

      await submit(fixture);
      expect(api.createPurchase).toHaveBeenCalledWith(
        expect.objectContaining({ manufacturerId: gamma.id }),
      );
    });

    it('shows the error of the server in the dialog and keeps the lines', async () => {
      const failure = new HttpErrorResponse({
        status: 404,
        error: { error: { message: 'Uno de los productos ya no existe' } },
      });
      const { fixture } = setup({ api: { createPurchase: () => throwError(() => failure) } });
      await openDialog(fixture);
      await fill(fixture, 'purchase-search', 'agua');
      await pick(fixture, 'Agua');
      await submit(fixture);
      expect(dialog()?.querySelector('.alert')?.textContent).toContain('ya no existe');
      expect(dialog()!.querySelectorAll('.lines .line')).toHaveLength(1);
    });
  });
});
