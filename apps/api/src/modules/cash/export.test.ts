import { cashTotals, type CashClose, type Ticket } from '@rayrecords/shared';
import { describe, expect, it } from 'vitest';
import { closesTable, exportStats, exportTable, ticketsTable, vatTable } from './export';

const TZ = 'Europe/Madrid';

const ticket = (number: number, createdAt: string, extra: Partial<Ticket> = {}): Ticket => ({
  id: String(number).padStart(24, '0'),
  number,
  lines: [{ productId: 'a'.repeat(24), name: 'Disco', quantity: 1, unitPriceCents: 1210 }],
  totalCents: 1210,
  createdAt,
  ...extra,
});

const close = (number: number, overrides: Partial<CashClose> = {}): CashClose => ({
  id: String(number).padStart(24, '0'),
  number,
  since: null,
  totals: {
    tickets: 2,
    firstNumber: 1,
    lastNumber: 2,
    firstAt: null,
    lastAt: null,
    totalCents: 3000,
    cashCents: 1000,
    cardCents: 1500,
    voucherPaidCents: 500,
    exchanges: 0,
    returnedCents: 0,
    vouchersIssued: 0,
    vouchersIssuedCents: 0,
    vat: [],
  },
  openingCents: 15000,
  movements: { count: 1, inCents: 0, outCents: 450 },
  expectedCents: 15550,
  counts: [],
  countedCents: 15500,
  differenceCents: -50,
  keptCents: 15000,
  withdrawnCents: 500,
  note: '',
  createdAt: '2026-12-03T19:47:00.000Z',
  ...overrides,
});

describe('cash exports', () => {
  it('lists the closes in the order given with a total row', () => {
    const table = closesTable([close(40, { differenceCents: 0 }), close(41)], TZ);
    expect(table.rows.map((row) => row[0])).toEqual([40, 41]);
    expect(table.rowCount).toBe(2);
    expect(table.rows[1]).toEqual([
      41,
      '03/12/2026',
      '20:47',
      2,
      1000,
      1500,
      500,
      3000,
      0,
      0,
      450,
      15000,
      15550,
      15500,
      -50,
      15000,
      500,
      '',
    ]);
    expect(table.footer[0]!.slice(0, 4)).toEqual(['Total', '2 cierres', null, 4]);
    expect(table.footer[0]![14]).toBe(-50);
    expect(closesTable([], TZ).footer).toEqual([]);
  });

  it('gives the compensations of each close apart, outside the total', () => {
    const base = close(42);
    const table = closesTable(
      [base, close(43, { totals: { ...base.totals, compensationCents: 800 } })],
      TZ,
    );
    const column = table.columns.findIndex((c) => c.label === 'Compensaciones');
    const total = table.columns.findIndex((c) => c.label === 'Total');
    // A close made before compensations existed reads as 0.
    expect(table.rows.map((row) => row[column])).toEqual([0, 800]);
    expect(table.rows[1]![total]).toBe(3000);
    expect(table.footer[0]![column]).toBe(800);
  });

  it('formats only the first rows of a preview, with the count and totals of all', () => {
    const closes = [close(1), close(2), close(3)];
    const table = closesTable(closes, TZ, 2);
    expect(table.rows.map((row) => row[0])).toEqual([1, 2]);
    expect(table.rowCount).toBe(3);
    expect(table.footer[0]!.slice(0, 2)).toEqual(['Total', '3 cierres']);

    const tickets = [1, 2, 3].map((n) => ticket(n, '2026-11-03T10:00:00.000Z'));
    const preview = exportTable('tickets', { closes, tickets, totals: cashTotals(tickets) }, TZ, 1);
    expect(preview.rows).toHaveLength(1);
    expect(preview.rowCount).toBe(3);
    expect(preview.footer[0]!.at(-1)).toBe(3630);
  });

  it('adds up the VAT by day and rate, then the period', () => {
    const tickets = [
      ticket(1, '2026-11-03T10:00:00.000Z'),
      ticket(2, '2026-11-03T12:00:00.000Z'),
      // 00:30 of the 4th in Madrid: the day is the shop's, not UTC's.
      ticket(3, '2026-11-03T23:30:00.000Z'),
    ];
    const table = vatTable(tickets, cashTotals(tickets), TZ);
    expect(table.rows).toEqual([
      ['03/11/2026', '21 %', 2000, 420, 2420],
      ['04/11/2026', '21 %', 1000, 210, 1210],
    ]);
    expect(table.footer).toEqual([
      ['Total', '21 %', 3000, 630, 3630],
      ['Total periodo', null, 3000, 630, 3630],
    ]);
  });

  it('lists every ticket with its close, its payment and its VAT', () => {
    const tickets = [
      ticket(1, '2026-11-03T10:00:00.000Z', {
        voucherPaid: { code: 'VL1', amountCents: 500, balanceCents: 0 },
      }),
      ticket(2, '2026-11-03T12:00:00.000Z', { payment: 'card', cashClose: 38 }),
    ];
    const table = ticketsTable(tickets, cashTotals(tickets), TZ);
    expect(table.rows).toEqual([
      ['000001', '03/11/2026', '11:00', null, 'Efectivo', 500, 0, 1000, 210, 1210],
      ['000002', '03/11/2026', '13:00', 38, 'Tarjeta', 0, 0, 1000, 210, 1210],
    ]);
    expect(table.footer).toEqual([
      ['Total', '2 tickets', null, null, null, 500, 0, 2000, 420, 2420],
    ]);
  });

  it('gives what a compensation voucher paid in its own column, not as a voucher', () => {
    const tickets = [
      ticket(1, '2026-11-03T10:00:00.000Z', {
        voucherPaid: { code: 'VL1', amountCents: 300, balanceCents: 0, compensation: true },
      }),
      ticket(2, '2026-11-03T12:00:00.000Z', {
        voucherPaid: { code: 'VL2', amountCents: 200, balanceCents: 0 },
      }),
    ];
    const totals = cashTotals(tickets);
    const table = ticketsTable(tickets, totals, TZ);
    expect(table.rows.map((row) => row.slice(5, 7))).toEqual([
      [0, 300],
      [200, 0],
    ]);
    expect(table.footer[0]!.slice(5, 7)).toEqual([200, 300]);
    // Compensations are not sales.
    expect(exportStats({ closes: [], totals }).totalCents).toBe(2420 - 300);
  });

  it('gives the figures of the period', () => {
    expect(
      exportStats({
        closes: [close(1)],
        totals: cashTotals([ticket(1, '2026-11-03T10:00:00.000Z')]),
      }),
    ).toEqual({ closes: 1, tickets: 1, totalCents: 1210, vatCents: 210 });
  });

  it('gives as the total what was taken in, as the screens and the closes do', () => {
    // An exchange that gave back more than it took: a voucher, not a sale, and no money out.
    const tickets = [
      ticket(1, '2026-11-03T10:00:00.000Z', { payment: 'card' }),
      ticket(2, '2026-11-03T11:00:00.000Z', {
        totalCents: -500,
        returns: [
          {
            productId: 'a'.repeat(24),
            name: 'Disco',
            quantity: 1,
            unitPriceCents: 1710,
            restock: true,
          },
        ],
        exchangeOf: { ticketId: 'b'.repeat(24), number: 1 },
        voucherIssued: { code: 'VL2', amountCents: 500, expiresAt: null },
      }),
    ];
    const totals = cashTotals(tickets);
    expect(totals.totalCents).toBe(710);
    expect(exportStats({ closes: [], totals }).totalCents).toBe(1210);
  });
});
