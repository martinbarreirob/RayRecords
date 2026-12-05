import { EMPTY_SHOP, type Voucher } from '@rayrecords/shared';
import { describe, expect, it } from 'vitest';
import type { ReceiptFormat } from './receipt-html';
import { voucherHtml } from './voucher-html';

const format: ReceiptFormat = {
  money: (cents) => `${(cents / 100).toFixed(2).replace('.', ',')} €`,
  date: () => '5 dic 2026, 10:00',
  day: (iso) => (iso.startsWith('2027') ? '3 jun 2027' : '5 dic 2026'),
};

const voucher: Voucher = {
  id: 'a'.repeat(24),
  code: 'VL-7K3Q9X',
  amountCents: 1250,
  balanceCents: 1250,
  expiresAt: '2027-06-03T21:59:59.999Z',
  issuedBy: null,
  compensation: { reason: 'Disco rayado' },
  redemptions: [],
  createdAt: '2026-12-05T10:00:00.000Z',
};

const shop = {
  ...EMPTY_SHOP,
  name: 'Tienda <Ray>',
  address: 'Calle Mayor 1',
  taxId: 'B12345678',
  footer: 'Gracias por su visita',
  voucherNote: 'No canjeable por dinero',
};

const text = (html: string) =>
  new DOMParser().parseFromString(html, 'text/html').body.textContent!.replace(/\s+/g, ' ');

describe('voucherHtml', () => {
  it('is titled as a compensation voucher and heads it with the shop', () => {
    const html = voucherHtml(voucher, shop, 80, format);
    expect(html).toContain('<title>Vale de compensación VL-7K3Q9X</title>');
    const body = text(html);
    expect(body).toContain('Vale de compensación');
    expect(body).toContain('Calle Mayor 1');
    expect(body).toContain('NIF B12345678');
  });

  it('escapes what the user wrote', () => {
    const html = voucherHtml(voucher, shop, 80, format);
    expect(html).toContain('Tienda &lt;Ray&gt;');
    expect(html).not.toContain('<Ray>');
  });

  it('shows the code, the amount, the note and the closing line', () => {
    const body = text(voucherHtml(voucher, shop, 58, format));
    expect(body).toContain('VL-7K3Q9X');
    expect(body).toContain('IMPORTE12,50 €');
    expect(body).toContain('No canjeable por dinero');
    expect(body).toContain('Gracias por su visita');
  });

  it('says until when it is accepted, or that it never expires', () => {
    expect(text(voucherHtml(voucher, shop, 80, format))).toContain('Válido hasta el 3 jun 2027');
    const forever = text(voucherHtml({ ...voucher, expiresAt: null }, shop, 80, format));
    expect(forever).toContain('Sin caducidad');
    expect(forever).not.toContain('Válido hasta');
  });

  it('leaves out what the shop has not filled in', () => {
    const html = voucherHtml(voucher, EMPTY_SHOP, 80, format);
    expect(html).not.toContain('<h1>');
    expect(html).not.toContain('NIF');
    expect(html).not.toContain('<footer');
  });
});
