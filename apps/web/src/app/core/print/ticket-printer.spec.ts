import { TestBed } from '@angular/core/testing';
import type { Ticket } from '@rayrecords/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../api/api-client';
import { BusinessStore } from '../business/business.store';
import { PrintSettingsStore } from './print-settings';
import { TicketPrinter } from './ticket-printer';

const ticket: Ticket = {
  id: 'a'.repeat(24),
  number: 12,
  lines: [{ productId: 'b'.repeat(24), name: 'Café', quantity: 2, unitPriceCents: 150 }],
  totalCents: 300,
  createdAt: '2026-11-19T10:30:00.000Z',
};

describe('TicketPrinter', () => {
  // jsdom cannot print: the frame's window is a stand-in that records what is asked of it.
  const view = { addEventListener: vi.fn(), focus: vi.fn(), print: vi.fn() };

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: {} }] });
    localStorage.clear();
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue(
      view as unknown as Window,
    );
  });
  afterEach(() => {
    document.querySelectorAll('iframe').forEach((frame) => frame.remove());
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('puts the receipt in a hidden frame, with the shop and the roll chosen', async () => {
    TestBed.inject(BusinessStore).business.set({
      logo: '',
      name: 'Tienda Ray',
      address: '',
      taxId: '',
      footer: '',
      giftDays: 15,
      giftNote: '',
      voucherDays: 180,
      voucherNote: '',
    });
    TestBed.inject(PrintSettingsStore).save({ width: 58, text: 'consolas' });
    TestBed.inject(TicketPrinter).print(ticket);
    await vi.advanceTimersByTimeAsync(0);

    const frame = document.querySelector('iframe')!;
    expect(frame.getAttribute('aria-hidden')).toBe('true');
    expect(frame.srcdoc).toContain('Tienda Ray');
    expect(frame.srcdoc).toContain('size: 58mm auto');
    expect(frame.srcdoc).toContain('Consolas');
    expect(frame.srcdoc).toContain('N.º 000012');
  });

  it('prints a gift ticket as two copies in one job, the second without prices', async () => {
    TestBed.inject(TicketPrinter).print({ ...ticket, giftCode: 'RG-7K3Q9X' });
    await vi.advanceTimersByTimeAsync(0);
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
    const html = document.querySelector('iframe')!.srcdoc;
    expect(html).toContain('Factura simplificada');
    expect(html).toContain('Ticket regalo</p>');
    expect(html).toContain('RG-7K3Q9X');
  });

  it('prints only the copy asked for: the ticket, or the gift receipt', async () => {
    const gift: Ticket = { ...ticket, giftCode: 'RG-7K3Q9X' };
    const printer = TestBed.inject(TicketPrinter);
    printer.print(gift, { reprint: true, only: 'customer' });
    await vi.advanceTimersByTimeAsync(0);
    let html = document.querySelector('iframe')!.srcdoc;
    expect(html).toContain('Factura simplificada');
    expect(html).not.toContain('Ticket regalo</p>');
    document.querySelectorAll('iframe').forEach((frame) => frame.remove());

    printer.print(gift, { reprint: true, only: 'gift' });
    await vi.advanceTimersByTimeAsync(0);
    html = document.querySelector('iframe')!.srcdoc;
    expect(html).toContain('Ticket regalo</p>');
    expect(html).toContain('RG-7K3Q9X');
    expect(html).not.toContain('<title>Factura simplificada');
  });

  it('prints the voucher of an exchange with the sale, but not on a reprint', async () => {
    const exchange: Ticket = {
      ...ticket,
      totalCents: -500,
      voucherIssued: { code: 'VL-4M8T2Q', amountCents: 500, expiresAt: null },
    };
    const printer = TestBed.inject(TicketPrinter);
    printer.print(exchange);
    await vi.advanceTimersByTimeAsync(0);
    expect(document.querySelector('iframe')!.srcdoc).toContain('<title>Factura simplificada');
    expect(document.querySelector('iframe')!.srcdoc).toContain('<p class="kind">Vale</p>');
    document.querySelectorAll('iframe').forEach((frame) => frame.remove());

    printer.print(exchange, { reprint: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(document.querySelector('iframe')!.srcdoc).not.toContain('<p class="kind">Vale</p>');
  });

  it('prints a plain ticket as a single copy', async () => {
    TestBed.inject(TicketPrinter).print(ticket);
    await vi.advanceTimersByTimeAsync(0);
    expect(document.querySelector('iframe')!.srcdoc).not.toContain('Fecha de compra');
  });

  it('prints the frame once it has loaded and removes it afterwards', async () => {
    TestBed.inject(TicketPrinter).print(ticket);
    await vi.advanceTimersByTimeAsync(0);

    const frame = document.querySelector('iframe')!;
    frame.dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(0);
    expect(view.print).toHaveBeenCalledTimes(1);

    const afterPrint = view.addEventListener.mock.calls.find(([name]) => name === 'afterprint')![1];
    afterPrint();
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('removes the frame if the print dialog never reports back', async () => {
    TestBed.inject(TicketPrinter).print(ticket);
    await vi.advanceTimersByTimeAsync(0);
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
    vi.advanceTimersByTime(60_000);
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
  });

  it('still prints the original logo when it cannot be converted', async () => {
    // jsdom decodes no pictures, so the black-and-white copy fails and the stored logo is kept.
    const logo = 'data:image/png;base64,iVBORw0KGgo=';
    TestBed.inject(BusinessStore).business.set({
      logo,
      name: '',
      address: '',
      taxId: '',
      footer: '',
      giftDays: 15,
      giftNote: '',
      voucherDays: 180,
      voucherNote: '',
    });
    TestBed.inject(TicketPrinter).print(ticket);
    await vi.advanceTimersByTimeAsync(0);

    expect(document.querySelector('iframe')!.srcdoc).toContain(`src="${logo}"`);
  });
});
