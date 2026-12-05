import { HttpErrorResponse } from '@angular/common/http';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type {
  CashClose,
  CashMovement,
  CashTotals,
  CreateCashClose,
  CurrentCash,
} from '@rayrecords/shared';
import { NEVER, of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../../../core/api/api-client';
import { TicketPrinter } from '../../../core/print/ticket-printer';
import { providePrimeNgTheme } from '../../../core/theme/provide-primeng';
import { CashPage } from './cash-page';

const totals: CashTotals = {
  tickets: 3,
  firstNumber: 7,
  lastNumber: 9,
  firstAt: '2026-11-19T10:00:00.000Z',
  lastAt: '2026-11-19T18:00:00.000Z',
  totalCents: 9000,
  cashCents: 3000,
  cardCents: 6000,
  voucherPaidCents: 0,
  exchanges: 0,
  returnedCents: 0,
  vouchersIssued: 0,
  vouchersIssuedCents: 0,
  vat: [{ rate: 21, baseCents: 7438, vatCents: 1562, totalCents: 9000 }],
};

const current: CurrentCash = {
  totals,
  openingCents: 5000,
  movements: { count: 0, inCents: 0, outCents: 0 },
  expectedCents: 8000,
  lastClose: { number: 2, createdAt: '2026-11-18T21:00:00.000Z' },
};

function close(number: number, overrides: Partial<CashClose> = {}): CashClose {
  return {
    id: String(number).padStart(24, '0'),
    number,
    since: null,
    totals,
    openingCents: 5000,
    movements: { count: 0, inCents: 0, outCents: 0 },
    expectedCents: 8000,
    counts: [{ valueCents: 5000, quantity: 1 }],
    countedCents: 5000,
    differenceCents: -3000,
    keptCents: 5000,
    withdrawnCents: 0,
    note: '',
    createdAt: '2026-11-18T21:00:00.000Z',
    ...overrides,
  };
}

describe('CashPage', () => {
  beforeEach(() => localStorage.clear());

  function setup(overrides: Partial<Record<keyof ApiClient, unknown>> = {}) {
    const api = {
      currentCash: vi.fn(() => of(current)),
      cashCloses: vi.fn(() => of([close(2), close(1)])),
      cashMovements: vi.fn(() => of([])),
      createCashClose: vi.fn((input: CreateCashClose) =>
        of(close(3, { keptCents: input.keptCents, withdrawnCents: 3000 })),
      ),
      business: vi.fn(() => of({ logo: '', name: '', address: '', taxId: '', footer: '' })),
      ...overrides,
    };
    const printer = { printCashClose: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        providePrimeNgTheme(),
        { provide: ApiClient, useValue: api },
        { provide: TicketPrinter, useValue: printer },
      ],
    });
    const fixture = TestBed.createComponent(CashPage);
    fixture.detectChanges();
    return { fixture, api, printer };
  }

  type Fixture = ComponentFixture<CashPage>;
  const el = (fixture: Fixture) => fixture.nativeElement as HTMLElement;
  const text = (node: Element | null | undefined) => node?.textContent?.replace(/\s+/g, ' ').trim();
  const dialog = (title: string) =>
    [...document.querySelectorAll<HTMLElement>('.p-dialog')].find((node) =>
      node.querySelector('.p-dialog-title')?.textContent?.includes(title),
    );

  function button(root: ParentNode, label: string): HTMLButtonElement | undefined {
    return [...root.querySelectorAll<HTMLButtonElement>('button')].find((node) =>
      node.textContent?.includes(label),
    );
  }

  async function press(fixture: Fixture, root: ParentNode, label: string): Promise<void> {
    button(root, label)!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function type(
    fixture: Fixture,
    input: HTMLInputElement | HTMLTextAreaElement,
    value: string,
  ): void {
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function count(fixture: Fixture, label: string, quantity: string): void {
    type(
      fixture,
      document.querySelector<HTMLInputElement>('input[aria-label="Cantidad de ' + label + '"]')!,
      quantity,
    );
  }

  /** Opens the count, types it and takes it as good. */
  async function countDrawer(fixture: Fixture, notes: Record<string, string>): Promise<void> {
    await press(fixture, el(fixture), 'Contar efectivo');
    for (const [label, quantity] of Object.entries(notes)) count(fixture, label, quantity);
    await press(fixture, dialog('Contar efectivo')!, 'Guardar recuento');
  }

  it('announces the loading until the till arrives', () => {
    const { fixture } = setup({ currentCash: vi.fn(() => NEVER) });
    expect(text(el(fixture).querySelector('.sr-only[role="status"]'))).toBe('Cargando la caja…');
  });

  it('sums up the open till since the last close', () => {
    const { fixture } = setup();
    const today = text(el(fixture).querySelector('app-cash-today-card'));
    expect(today).toContain('Desde el cierre n.º 2');
    expect(today).toContain('3 tickets, del n.º 000007 al n.º 000009');
    expect(today).toMatch(/Efectivo\s*30,00\s€/);
    expect(today).toMatch(/Tarjeta\s*60,00\s€/);
    expect(today).toMatch(/Total ventas\s*90,00\s€/);
    expect(today).toMatch(/Fondo\s*50,00\s€/);
    expect(today).toMatch(/Debería haber en caja\s*80,00\s€/);
    expect(today).not.toContain('Compensaciones');
  });

  it('shows the compensations apart, outside the total sold', () => {
    const { fixture } = setup({
      currentCash: vi.fn(() => of({ ...current, totals: { ...totals, compensationCents: 800 } })),
    });
    const today = el(fixture).querySelector('app-cash-today-card')!;
    const aside = today.querySelector('.aside');
    expect(text(aside)).toMatch(/Compensaciones \(no son ventas\)\s*8,00\s€/);
    expect(aside?.getAttribute('title')).toBe('Pagado con vales de compensación: no es venta');
    expect(text(today)).toMatch(/Total ventas\s*90,00\s€/);
  });

  it('adds the compensations of a close to what its detail lists', async () => {
    const { fixture } = setup({
      cashCloses: vi.fn(() => of([close(2, { totals: { ...totals, compensationCents: 800 } })])),
    });
    const table = el(fixture).querySelector('app-cash-closes-table')!;
    await press(fixture, table.querySelector('tbody tr.close-row')!, '#2');
    expect(text(table.querySelector('.detail .acts'))).toMatch(/Compensaciones\s8,00\s€/);
  });

  it('says so when nothing was sold since the last close', () => {
    const { fixture } = setup({
      currentCash: vi.fn(() =>
        of({ ...current, totals: { ...totals, tickets: 0, firstNumber: null, lastNumber: null } }),
      ),
    });
    const today = el(fixture).querySelector('app-cash-today-card')!;
    expect(text(today.querySelector('.empty'))).toContain('Ningún ticket desde el último cierre');
    expect(button(today, 'Cerrar caja')).toBeUndefined();
  });

  it('shows how many movements the period has on their button', () => {
    const { fixture } = setup({
      currentCash: vi.fn(() =>
        of({
          ...current,
          movements: { count: 2, inCents: 0, outCents: 1500 },
          expectedCents: 6500,
        }),
      ),
    });
    expect(text(button(el(fixture), 'Movimientos')!.querySelector('.badge'))).toBe('2');
    expect(text(el(fixture).querySelector('app-cash-today-card'))).toMatch(
      /Entradas y salidas\s*−15,00\s€/,
    );
  });

  it('counts the drawer and says what is short or over', async () => {
    const { fixture } = setup();
    await press(fixture, el(fixture), 'Contar efectivo');
    const result = () => text(dialog('Contar efectivo')!.querySelector('app-cash-balance'));
    count(fixture, '50 €', '1');
    count(fixture, '20 €', '1');
    expect(result()).toMatch(/Contado\s*70,00\s€/);
    expect(result()).toMatch(/Falta\s*−10,00\s€/);
    count(fixture, '10 €', '2');
    expect(result()).toMatch(/Sobra\s*\+10,00\s€/);
    count(fixture, '10 €', '1');
    expect(result()).toMatch(/Cuadra\s*0,00\s€/);
  });

  it('keeps the count across a reload of the page', async () => {
    const first = setup();
    await countDrawer(first.fixture, { '50 €': '1', '10 €': '3' });
    first.fixture.destroy();
    TestBed.resetTestingModule();
    const { fixture } = setup();
    await press(fixture, el(fixture), 'Cerrar caja');
    expect(text(dialog('Cerrar caja'))).toMatch(/Cuadra\s*0,00\s€/);
  });

  it('sends to count before closing when the drawer was not counted', async () => {
    const { fixture } = setup();
    await press(fixture, el(fixture), 'Cerrar caja');
    const confirm = dialog('Cerrar caja')!;
    expect(text(confirm)).toContain('Todavía no has contado el efectivo');
    expect(button(confirm, 'Cerrar e imprimir')!.disabled).toBe(true);
    await press(fixture, confirm, 'Contar ahora');
    count(fixture, '50 €', '1');
    count(fixture, '10 €', '3');
    await press(fixture, dialog('Contar efectivo')!, 'Guardar recuento');
    expect(text(dialog('Cerrar caja'))).toMatch(/Cuadra\s*0,00\s€/);
  });

  it('closes with what stays and what goes to the bank, prints the Z and loads again', async () => {
    const { fixture, api, printer } = setup();
    await countDrawer(fixture, { '50 €': '1', '10 €': '3' });
    await press(fixture, el(fixture), 'Cerrar caja');
    const confirm = dialog('Cerrar caja')!;
    expect(text(confirm)).toContain('Se cierran 3 tickets');
    expect(confirm.querySelector<HTMLInputElement>('#cash-kept')!.value).toBe('50,00');
    expect(text(confirm.querySelector('.bank'))).toMatch(/30,00\s€/);
    type(fixture, confirm.querySelector('textarea')!, ' Todo bien ');
    await press(fixture, confirm, 'Cerrar e imprimir');
    expect(api.createCashClose).toHaveBeenCalledWith({
      counts: [
        { valueCents: 5000, quantity: 1 },
        { valueCents: 1000, quantity: 3 },
      ],
      keptCents: 5000,
      note: 'Todo bien',
    });
    expect(printer.printCashClose).toHaveBeenCalledWith(expect.objectContaining({ number: 3 }));
    expect(api.currentCash).toHaveBeenCalledTimes(2);
    expect(api.cashCloses).toHaveBeenCalledTimes(1);
    const numbers = [...el(fixture).querySelectorAll('tbody tr.close-row td:first-child')];
    expect(numbers.map((cell) => text(cell))).toEqual(['#3', '#2', '#1']);
    expect(JSON.parse(localStorage.getItem('rayrecords.cashCount')!)).toMatchObject({ counts: {} });
    expect(text(el(fixture).querySelector('.alert.success'))).toContain('Cierre n.º 3 hecho');
  });

  it('does not let more stay in the drawer than was counted', async () => {
    const { fixture } = setup();
    await countDrawer(fixture, { '50 €': '1', '10 €': '3' });
    await press(fixture, el(fixture), 'Cerrar caja');
    const confirm = dialog('Cerrar caja')!;
    type(fixture, confirm.querySelector<HTMLInputElement>('#cash-kept')!, '90');
    expect(text(confirm)).toContain('No se puede dejar más de lo contado.');
    expect(button(confirm, 'Cerrar e imprimir')!.disabled).toBe(true);
  });

  it('asks why when the difference is over the threshold', async () => {
    const { fixture } = setup();
    await countDrawer(fixture, { '50 €': '1', '20 €': '1' });
    await press(fixture, el(fixture), 'Cerrar caja');
    const confirm = dialog('Cerrar caja')!;
    expect(text(confirm)).toContain('Motivo del descuadre');
    expect(button(confirm, 'Cerrar e imprimir')!.disabled).toBe(true);
    type(fixture, confirm.querySelector('textarea')!, 'Cambio mal dado');
    expect(button(confirm, 'Cerrar e imprimir')!.disabled).toBe(false);
  });

  it('shows why a close failed and stays in the confirmation', async () => {
    const { fixture } = setup({
      createCashClose: vi.fn(() =>
        throwError(
          () =>
            new HttpErrorResponse({
              status: 400,
              error: { error: { message: 'No se puede dejar más de lo contado' } },
            }),
        ),
      ),
    });
    await countDrawer(fixture, { '50 €': '1', '10 €': '3' });
    await press(fixture, el(fixture), 'Cerrar caja');
    await press(fixture, dialog('Cerrar caja')!, 'Cerrar e imprimir');
    const confirm = dialog('Cerrar caja')!;
    expect(text(confirm.querySelector('.alert[role="alert"]'))).toContain(
      'No se puede dejar más de lo contado',
    );
    expect(button(confirm, 'Cerrar e imprimir')!.disabled).toBe(false);
  });

  it('lists the closes made, opens one and prints its Z again', async () => {
    const { fixture, printer } = setup();
    const table = el(fixture).querySelector('app-cash-closes-table')!;
    const rows = [...table.querySelectorAll('tbody tr.close-row')];
    expect(rows.map((row) => text(row.querySelector('td')))).toEqual(['#2', '#1']);
    expect(text(rows[0])).toMatch(/Falta\s*30,00\s€/);
    await press(fixture, rows[1]!, '#1');
    const detail = table.querySelector('tr.detail-row')!;
    expect(text(detail)).toMatch(/Se dejó en caja\s*50,00\s€/);
    await press(fixture, detail, 'Z');
    expect(printer.printCashClose).toHaveBeenCalledWith(expect.objectContaining({ number: 1 }));
  });

  it('asks for the next page of closes', async () => {
    const page = Array.from({ length: 20 }, (_, i) => close(30 - i));
    const cashCloses = vi.fn(() => of(page));
    cashCloses.mockReturnValueOnce(of(page)).mockReturnValueOnce(of([close(10)]));
    const { fixture } = setup({ cashCloses });
    await press(fixture, el(fixture), 'Ver más');
    expect(cashCloses).toHaveBeenLastCalledWith({ limit: 20, before: 11 });
    expect(el(fixture).querySelectorAll('tbody tr.close-row').length).toBe(21);
    expect(button(el(fixture), 'Ver más')).toBeUndefined();
  });

  it('says when there are no closes yet', () => {
    const { fixture } = setup({ cashCloses: vi.fn(() => of([])) });
    expect(text(el(fixture).querySelector('app-cash-closes-table .none'))).toContain(
      'Todavía no hay cierres',
    );
  });

  it('opens the count with C and the movements with E', async () => {
    const { fixture, api } = setup();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'c' }));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(dialog('Contar efectivo')).toBeDefined();
    await press(fixture, dialog('Contar efectivo')!, 'Cancelar');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'e' }));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(api.cashMovements).toHaveBeenCalled();
  });

  it('updates what the drawer should hold from the movements, without asking the till again', async () => {
    const out: CashMovement = {
      id: 'm'.repeat(24),
      type: 'out',
      reason: 'supplier',
      amountCents: 1500,
      note: '',
      createdAt: '2026-11-19T12:00:00.000Z',
    };
    const { fixture, api } = setup({ createCashMovement: vi.fn(() => of(out)) });
    await press(fixture, el(fixture), 'Movimientos');
    const moves = dialog('Entradas y salidas')!;
    type(fixture, moves.querySelector<HTMLInputElement>('input[name="amount"]')!, '15');
    await press(fixture, moves, 'Añadir');
    expect(api.currentCash).toHaveBeenCalledTimes(1);
    expect(text(button(el(fixture), 'Movimientos')!.querySelector('.badge'))).toBe('1');
    const today = text(el(fixture).querySelector('app-cash-today-card'));
    expect(today).toMatch(/Entradas y salidas\s*−15,00\s€/);
    expect(today).toMatch(/Debería haber en caja\s*65,00\s€/);
  });

  it('asks to count again when there were movements after the count was saved', async () => {
    const out: CashMovement = {
      id: 'm'.repeat(24),
      type: 'out',
      reason: 'supplier',
      amountCents: 1500,
      note: '',
      createdAt: '2026-11-19T12:00:00.000Z',
    };
    const { fixture } = setup({ createCashMovement: vi.fn(() => of(out)) });
    await countDrawer(fixture, { '50 €': '1', '10 €': '3' });
    await press(fixture, el(fixture), 'Movimientos');
    const moves = dialog('Entradas y salidas')!;
    type(fixture, moves.querySelector<HTMLInputElement>('input[name="amount"]')!, '15');
    await press(fixture, moves, 'Añadir');
    await press(fixture, moves, 'Hecho');
    await press(fixture, el(fixture), 'Cerrar caja');
    const confirm = dialog('Cerrar caja')!;
    expect(text(confirm)).toContain(
      'Ha habido ventas o movimientos desde el recuento: vuelve a contar.',
    );
    expect(button(confirm, 'Cerrar e imprimir')!.disabled).toBe(true);
    await press(fixture, confirm, 'Contar ahora');
    const quantity = document.querySelector<HTMLInputElement>(
      'input[aria-label="Cantidad de 50 €"]',
    );
    expect(quantity!.value).toBe('1');
    count(fixture, '10 €', '1');
    count(fixture, '5 €', '1');
    await press(fixture, dialog('Contar efectivo')!, 'Guardar recuento');
    expect(text(dialog('Cerrar caja'))).toMatch(/Cuadra\s*0,00\s€/);
    expect(JSON.parse(localStorage.getItem('rayrecords.cashCount')!)).toMatchObject({
      saved: true,
      expectedCents: 6500,
    });
  });

  it('takes a stored count from before the expected amount was kept as out of date', async () => {
    localStorage.setItem(
      'rayrecords.cashCount',
      JSON.stringify({ period: 2, counts: { 5000: 1, 1000: 3 }, saved: true }),
    );
    const { fixture } = setup();
    await press(fixture, el(fixture), 'Cerrar caja');
    expect(text(dialog('Cerrar caja'))).toContain('vuelve a contar');
  });

  it('does not overwrite the stored count before reading it back', () => {
    const stored = JSON.stringify({ period: 2, counts: { 5000: 1 }, saved: true });
    localStorage.setItem('rayrecords.cashCount', stored);
    const { fixture } = setup({ currentCash: vi.fn(() => NEVER) });
    fixture.detectChanges();
    expect(localStorage.getItem('rayrecords.cashCount')).toBe(stored);
  });
});
