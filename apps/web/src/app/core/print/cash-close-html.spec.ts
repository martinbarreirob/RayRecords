import type { CashClose } from '@rayrecords/shared';
import { describe, expect, it } from 'vitest';
import { denominationLabel } from '../format';
import { cashCloseHtml, signedMoney } from './cash-close-html';
import type { ReceiptFormat } from './receipt-html';

const format: ReceiptFormat = {
  money: (cents) => `${(cents / 100).toFixed(2).replace('.', ',')} €`,
  date: () => '19 nov 2026, 21:00',
};

const close: CashClose = {
  id: 'c'.repeat(24),
  number: 3,
  since: '2026-11-18T21:00:00.000Z',
  totals: {
    tickets: 4,
    firstNumber: 10,
    lastNumber: 13,
    firstAt: '2026-11-19T10:00:00.000Z',
    lastAt: '2026-11-19T19:00:00.000Z',
    totalCents: 12000,
    cashCents: 5000,
    cardCents: 6000,
    voucherPaidCents: 1000,
    exchanges: 1,
    returnedCents: 1500,
    vouchersIssued: 1,
    vouchersIssuedCents: 500,
    vat: [{ rate: 21, baseCents: 9917, vatCents: 2083, totalCents: 12000 }],
  },
  openingCents: 10000,
  movements: { count: 0, inCents: 0, outCents: 0 },
  expectedCents: 15000,
  counts: [
    { valueCents: 5000, quantity: 2 },
    { valueCents: 200, quantity: 24 },
    { valueCents: 50, quantity: 1 },
  ],
  countedCents: 14850,
  differenceCents: -150,
  keptCents: 10000,
  withdrawnCents: 4850,
  note: 'Faltan <b>1,50</b>',
  createdAt: '2026-11-19T21:00:00.000Z',
};

const shop = { name: 'Tienda Ray', taxId: 'B12345678' };
const text = (html: string) =>
  new DOMParser().parseFromString(html, 'text/html').body.textContent!.replace(/\s+/g, ' ');

describe('denominationLabel', () => {
  it('shows the decimals only for coins under a euro', () => {
    expect(denominationLabel(5000)).toBe('50 €');
    expect(denominationLabel(200)).toBe('2 €');
    expect(denominationLabel(50)).toBe('0,50 €');
    expect(denominationLabel(1)).toBe('0,01 €');
  });
});

describe('signedMoney', () => {
  it('signs what is over and what is short, and leaves zero alone', () => {
    expect(signedMoney(120, format.money)).toBe('+1,20 €');
    expect(signedMoney(-50, format.money)).toBe('−0,50 €');
    expect(signedMoney(0, format.money)).toBe('0,00 €');
  });
});

describe('cashCloseHtml', () => {
  const html = cashCloseHtml(close, shop, 80, format);
  const body = text(html);

  it('heads the report with the shop, the number, the period and the tickets', () => {
    expect(body).toContain('Tienda Ray');
    expect(body).toContain('NIF B12345678');
    expect(body).toContain('Cierre de caja (Z)');
    expect(body).toContain('N.º 000003');
    expect(body).toContain('Tickets: 4 (000010 – 000013)');
  });

  it('lists the sales by payment, the exchanges and the VAT', () => {
    expect(body).toContain('Efectivo50,00 €');
    expect(body).toContain('Tarjeta60,00 €');
    expect(body).toContain('Pagado con vales10,00 €');
    expect(body).toContain('Total ventas120,00 €');
    expect(body).toContain('Cambios (1)−15,00 €');
    expect(body).toContain('21 %99,17 €20,83 €');
  });

  it('prints as «Total ventas» what the screen shows: cash, card and vouchers', () => {
    const exchanged = cashCloseHtml(
      { ...close, totals: { ...close.totals, totalCents: 10500 } },
      shop,
      80,
      format,
    );
    expect(text(exchanged)).toContain('Total ventas120,00 €');
  });

  it('prints the compensations apart after the total, only when there were some', () => {
    expect(body).not.toContain('Compensaciones');
    const compensated = text(
      cashCloseHtml(
        { ...close, totals: { ...close.totals, compensationCents: 800 } },
        shop,
        80,
        format,
      ),
    );
    expect(compensated).toContain('Total ventas120,00 € Compensaciones (no son ventas)8,00 €');
    // Its VAT is in the table: the Z says so.
    expect(body).not.toContain('El IVA incluye');
    expect(compensated).toContain('El IVA incluye lo pagado con vales de compensación');
  });

  it('starts from the roll stylesheet the receipts use', () => {
    expect(html).toContain('size: 80mm auto');
    expect(html).toContain("font: bold 12px/1.35 'Courier New'");
    expect(cashCloseHtml(close, shop, 80, format, 'large')).toContain('font: 13px/1.35');
  });

  it('counts the drawer by notes and coins against what it should hold', () => {
    expect(body).toContain('2 × 50 €100,00 €');
    expect(body).toContain('24 × 2 €48,00 €');
    expect(body).toContain('1 × 0,50 €0,50 €');
    expect(body).toContain('Billetes100,00 €');
    expect(body).toContain('Monedas48,50 €');
    expect(body).toContain('Esperado en caja150,00 €');
    expect(body).toContain('Contado148,50 €');
    expect(body).toContain('Descuadre−1,50 €');
    expect(body).toContain('Retirado48,50 €');
  });

  it('escapes the note and says when there were no tickets', () => {
    expect(html).toContain('Faltan &lt;b&gt;1,50&lt;/b&gt;');
    const empty = cashCloseHtml(
      {
        ...close,
        since: null,
        note: '',
        totals: { ...close.totals, tickets: 0, firstNumber: null, lastNumber: null },
      },
      { name: '', taxId: '' },
      58,
      format,
    );
    expect(text(empty)).toContain('Tickets: 0 (ninguno)');
    expect(text(empty)).toContain('Desde: el primer ticket');
    expect(empty).toContain('size: 58mm auto');
  });
  it('lists the cash put in and taken out by hand, only when there was some', () => {
    expect(cashCloseHtml(close, { name: '', taxId: '' }, 80, format)).not.toContain(
      'Salidas de caja',
    );
    const moved = cashCloseHtml(
      { ...close, movements: { count: 2, inCents: 2000, outCents: 4500 }, expectedCents: 12500 },
      { name: '', taxId: '' },
      80,
      format,
    );
    expect(moved).toContain('<span>Entradas de caja</span><span>+20,00 €</span>');
    expect(moved).toContain('<span>Salidas de caja</span><span>−45,00 €</span>');
  });
});
