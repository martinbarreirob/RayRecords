import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { Ticket } from '@rayrecords/shared';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ApiClient, type TicketsQuery } from '../../../core/api/api-client';
import { providePrimeNgTheme } from '../../../core/theme/provide-primeng';
import { ExchangeDialog } from './exchange-dialog';
import type { ExchangeDraft } from './exchange-logic';

const DAY = 86_400_000;
const sold = (daysAgo: number): Ticket => ({
  id: 'f'.repeat(24),
  number: 12,
  lines: [
    {
      productId: '1'.repeat(24),
      name: 'Disco',
      quantity: 3,
      unitPriceCents: 1000,
      returnedQuantity: 1,
    },
    {
      productId: '2'.repeat(24),
      name: 'Libro',
      quantity: 1,
      unitPriceCents: 1500,
      returnedQuantity: 1,
    },
  ],
  totalCents: 4500,
  giftCode: 'RG-7K3Q9X',
  createdAt: new Date(Date.now() - daysAgo * DAY).toISOString(),
});

describe('ExchangeDialog', () => {
  function setup(found: Ticket[]) {
    const api = {
      tickets: vi.fn((_query?: TicketsQuery) => of(found)),
      business: () =>
        of({
          logo: '',
          name: '',
          address: '',
          taxId: '',
          footer: '',
          giftDays: 15,
          giftNote: '',
          voucherDays: 180,
          voucherNote: '',
        }),
    };
    TestBed.configureTestingModule({
      providers: [providePrimeNgTheme(), { provide: ApiClient, useValue: api }],
    });
    const fixture = TestBed.createComponent(ExchangeDialog);
    const confirmed: ExchangeDraft[] = [];
    fixture.componentInstance.confirmed.subscribe((draft) => confirmed.push(draft));
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();
    return { fixture, api, confirmed };
  }

  const doc = () => document.body;
  const find = (fixture: ComponentFixture<ExchangeDialog>, text: string) => {
    fixture.detectChanges();
    return [...doc().querySelectorAll<HTMLButtonElement>('button')].find((node) =>
      node.textContent?.trim().startsWith(text),
    )!;
  };

  /** Lets the ngModel of the box register before it is typed in, then types and searches. */
  async function search(fixture: ComponentFixture<ExchangeDialog>, text: string): Promise<void> {
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    const input = doc().querySelector<HTMLInputElement>('#exchange-query')!;
    input.value = text;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    doc().querySelector<HTMLFormElement>('form.search')!.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
  }

  it('looks the ticket up by number or by gift code', async () => {
    const { fixture, api } = setup([sold(1)]);
    await search(fixture, '#12');
    expect(api.tickets).toHaveBeenLastCalledWith({ number: 12, limit: 1 });
    await search(fixture, 'rg7k3q9x');
    expect(api.tickets).toHaveBeenLastCalledWith({ giftCode: 'RG-7K3Q9X', limit: 1 });
    expect(doc().textContent).toContain('Ticket n.º 000012');
  });

  it('says so when there is no such ticket', async () => {
    const { fixture } = setup([]);
    await search(fixture, '99');
    expect(doc().querySelector('[role="alert"]')?.textContent).toContain('No hay ningún ticket');
  });

  it('shows what is left to return and blocks what was already given back', async () => {
    const { fixture } = setup([sold(1)]);
    await search(fixture, '12');
    expect(doc().textContent).toContain('quedan 2');
    expect(doc().textContent).toContain('ya devuelto');
    const boxes = [...doc().querySelectorAll<HTMLInputElement>('li > input[type="checkbox"]')];
    expect(boxes.map((box) => box.disabled)).toEqual([false, true]);
  });

  it('warns past the exchange period but lets the cashier go on', async () => {
    const { fixture } = setup([sold(20)]);
    await search(fixture, '12');
    expect(doc().querySelector('.alert.warning')?.textContent).toContain(
      'plazo de cambio es de 15',
    );
    expect(find(fixture, 'Añadir al cambio').disabled).toBe(true);
  });

  it('does not warn within the period', async () => {
    const { fixture } = setup([sold(3)]);
    await search(fixture, '12');
    expect(doc().querySelector('.alert.warning')).toBeNull();
  });

  it('hands back the chosen units at the price paid, with the restock choice', async () => {
    const { fixture, confirmed } = setup([sold(1)]);
    await search(fixture, '12');
    const box = doc().querySelector<HTMLInputElement>('li > input[type="checkbox"]')!;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    const restock = doc().querySelector<HTMLInputElement>('.options input[type="checkbox"]')!;
    restock.checked = false;
    restock.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(doc().textContent).toContain('Defectuoso');

    find(fixture, 'Añadir al cambio').click();
    expect(confirmed).toEqual([
      {
        ticketId: 'f'.repeat(24),
        ticketNumber: 12,
        returns: [
          {
            productId: '1'.repeat(24),
            name: 'Disco',
            quantity: 1,
            unitPriceCents: 1000,
            restock: false,
          },
        ],
      },
    ]);
  });
});
