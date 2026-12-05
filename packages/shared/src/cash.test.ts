import { describe, expect, it } from 'vitest';
import {
  cashExportCsv,
  cashMovementTotals,
  cashSuggestions,
  cashTotals,
  changeCents,
  countedCents,
  expectedCashCents,
  needsDifferenceNote,
  salesCents,
  ticketPayment,
} from './cash';
import { csvAmount } from './csv';
import { buildReceipt, EMPTY_SHOP } from './receipt';
import type { Ticket } from './schemas/sales';

const line = (quantity: number, unitPriceCents: number, vatRate = 21) => ({
  productId: 'a'.repeat(24),
  name: 'X',
  quantity,
  unitPriceCents,
  vatRate,
});

const ticket = (number: number, extra: Partial<Ticket> = {}): Ticket => ({
  id: String(number).padStart(24, '0'),
  number,
  lines: [line(1, 1000)],
  totalCents: 1000,
  createdAt: `2026-12-0${number}T10:00:00.000Z`,
  ...extra,
});

describe('payments', () => {
  it('reads a ticket without a payment as cash', () => {
    expect(ticketPayment({})).toBe('cash');
    expect(ticketPayment({ payment: 'card' })).toBe('card');
  });

  it('works out the change, never below zero', () => {
    expect(changeCents(2000, 1290)).toBe(710);
    expect(changeCents(1000, 1290)).toBe(0);
  });

  it('suggests the exact amount and the usual notes above it', () => {
    expect(cashSuggestions(1290)).toEqual([1290, 1300, 1500, 2000, 5000]);
    expect(cashSuggestions(2000)).toEqual([2000, 5000, 10000]);
    expect(cashSuggestions(0)).toEqual([]);
  });

  it('prints how a ticket was paid and the change on its receipt', () => {
    const paid = buildReceipt(ticket(1, { payment: 'cash', cashGivenCents: 2000 }), EMPTY_SHOP);
    expect(paid.payment).toEqual({ method: 'cash', givenCents: 2000, changeCents: 1000 });
    expect(buildReceipt(ticket(1, { payment: 'card' }), EMPTY_SHOP).payment).toEqual({
      method: 'card',
      givenCents: null,
      changeCents: null,
    });
    // A voucher that pays it all leaves nothing to pay.
    const voucher = ticket(1, {
      voucherPaid: { code: 'VL-AAAAAA', amountCents: 1000, balanceCents: 0 },
    });
    expect(buildReceipt(voucher, EMPTY_SHOP).payment).toBeNull();
  });
});

describe('cashTotals', () => {
  it('adds up the counted notes and coins', () => {
    expect(
      countedCents([
        { valueCents: 2000, quantity: 3 },
        { valueCents: 50, quantity: 4 },
      ]),
    ).toBe(6200);
  });

  it('is empty with no tickets', () => {
    const totals = cashTotals([]);
    expect(totals.tickets).toBe(0);
    expect(totals.firstNumber).toBeNull();
    expect(totals.vat).toEqual([]);
  });

  it('splits what the till took by method and keeps vouchers apart', () => {
    const totals = cashTotals([
      ticket(2, { payment: 'card' }),
      ticket(1),
      ticket(3, {
        payment: 'cash',
        voucherPaid: { code: 'VL-AAAAAA', amountCents: 400, balanceCents: 0 },
      }),
    ]);
    expect(totals).toMatchObject({
      tickets: 3,
      firstNumber: 1,
      lastNumber: 3,
      firstAt: '2026-12-01T10:00:00.000Z',
      lastAt: '2026-12-03T10:00:00.000Z',
      totalCents: 3000,
      cashCents: 1000 + 600,
      cardCents: 1000,
      voucherPaidCents: 400,
    });
  });

  it('keeps what compensation vouchers paid out of the vouchers and out of the sales', () => {
    const totals = cashTotals([
      ticket(1),
      ticket(2, {
        payment: 'card',
        voucherPaid: { code: 'VL-AAAAAA', amountCents: 300, balanceCents: 0, compensation: true },
      }),
      ticket(3, {
        voucherPaid: { code: 'VL-BBBBBB', amountCents: 200, balanceCents: 0 },
      }),
    ]);
    expect(totals).toMatchObject({
      totalCents: 3000,
      cashCents: 1000 + 800,
      cardCents: 700,
      voucherPaidCents: 200,
      compensationCents: 300,
    });
    expect(salesCents(totals)).toBe(2700);
  });

  it('counts exchanges, the vouchers they issued and the VAT net of returns', () => {
    const exchange = ticket(4, {
      lines: [line(1, 500, 10)],
      returns: [{ ...line(1, 2000), restock: true }],
      exchangeOf: { ticketId: 'b'.repeat(24), number: 1 },
      totalCents: -1500,
      voucherIssued: { code: 'VL-BBBBBB', amountCents: 1500, expiresAt: null },
    });
    const totals = cashTotals([ticket(1), exchange]);
    expect(totals).toMatchObject({
      totalCents: -500,
      cashCents: 1000,
      exchanges: 1,
      returnedCents: 2000,
      vouchersIssued: 1,
      vouchersIssuedCents: 1500,
    });
    expect(totals.vat).toEqual([
      { rate: 21, baseCents: 826 - 1653, vatCents: 174 - 347, totalCents: -1000 },
      { rate: 10, baseCents: 455, vatCents: 45, totalCents: 500 },
    ]);
  });
});

describe('cash movements', () => {
  it('adds up what went in and what went out apart', () => {
    expect(
      cashMovementTotals([
        { type: 'out', amountCents: 4500 },
        { type: 'in', amountCents: 2000 },
        { type: 'out', amountCents: 500 },
      ]),
    ).toEqual({ count: 3, inCents: 2000, outCents: 5000 });
    expect(cashMovementTotals([])).toEqual({ count: 0, inCents: 0, outCents: 0 });
  });

  it('expects the float plus the cash taken plus what went in minus what went out', () => {
    expect(expectedCashCents(15000, 41250, { inCents: 2000, outCents: 4500 })).toBe(53750);
  });

  it('asks for a reason only above 2 euros of difference either way', () => {
    expect(needsDifferenceNote(0)).toBe(false);
    expect(needsDifferenceNote(200)).toBe(false);
    expect(needsDifferenceNote(-200)).toBe(false);
    expect(needsDifferenceNote(201)).toBe(true);
    expect(needsDifferenceNote(-520)).toBe(true);
  });
});

describe('cash export CSV', () => {
  it('writes amounts with comma decimals and no thousands separator', () => {
    expect(csvAmount(123456)).toBe('1234,56');
    expect(csvAmount(5)).toBe('0,05');
    expect(csvAmount(-520)).toBe('-5,20');
    expect(csvAmount(0)).toBe('0,00');
  });

  it('starts with a byte order mark and separates fields with semicolons', () => {
    const csv = cashExportCsv({
      columns: [
        { label: 'N.º', kind: 'int' },
        { label: 'Nota', kind: 'text' },
        { label: 'Total', kind: 'money' },
      ],
      rows: [
        [41, 'Cambio; mal "dado"', 102260],
        [40, null, 5],
      ],
      footer: [['Total', '', 102265]],
    });
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.slice(1).split('\r\n')).toEqual([
      'N.º;Nota;Total',
      '41;"Cambio; mal ""dado""";1022,60',
      '40;;0,05',
      'Total;;1022,65',
      '',
    ]);
  });
});
