import {
  PAYMENT_LABELS,
  cashTotals,
  csvDate,
  salesCents,
  ticketNumberLabel,
  ticketPayment,
  ticketVatRows,
  type CashClose,
  type CashExportCell,
  type CashExportKind,
  type CashExportStats,
  type CashExportTable,
  type CashTotals,
  type TicketForTotals,
} from '@rayrecords/shared';

/*
 * The exports of the till as tables: one row per close, the VAT by day and rate for the
 * accountant, or every ticket. The same table is written as CSV and shown as a preview, which
 * formats only its first rows: the count and the totals come from the data, not from the rows.
 */

/** How many rows the preview of an export shows. */
export const PREVIEW_ROWS = 8;

/** What an export reads of a ticket: what the till adds up, and the close that took it in. */
export type ExportTicket = TicketForTotals & { cashClose?: number };

/** The closes and tickets of the period, oldest first, and what the tickets add up to. */
export interface ExportData {
  closes: readonly CashClose[];
  tickets: readonly ExportTicket[];
  totals: CashTotals;
}

/** A table with how many rows it has in all; `rows` holds only the first `limit` when given. */
export type ExportTable = CashExportTable & { rowCount: number };

const sum = <T>(items: readonly T[], value: (item: T) => number) =>
  items.reduce((total, item) => total + value(item), 0);

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** The first `limit` items, or all of them. */
const firstRows = <T>(items: readonly T[], limit?: number): T[] => items.slice(0, limit);

/**
 * One row per close, in the order given (oldest first): payments, what compensation vouchers paid
 * (not a sale, so outside the total), movements, the count and what went to the bank.
 */
export function closesTable(
  closes: readonly CashClose[],
  timeZone: string,
  limit?: number,
): ExportTable {
  return {
    columns: [
      { label: 'N.º', kind: 'int' },
      { label: 'Fecha', kind: 'text' },
      { label: 'Hora', kind: 'text' },
      { label: 'Tickets', kind: 'int' },
      { label: 'Efectivo', kind: 'money' },
      { label: 'Tarjeta', kind: 'money' },
      { label: 'Vales', kind: 'money' },
      { label: 'Total', kind: 'money' },
      { label: 'Compensaciones', kind: 'money' },
      { label: 'Entradas', kind: 'money' },
      { label: 'Salidas', kind: 'money' },
      { label: 'Fondo', kind: 'money' },
      { label: 'Debería haber', kind: 'money' },
      { label: 'Contado', kind: 'money' },
      { label: 'Arqueo', kind: 'signed' },
      { label: 'Se deja en caja', kind: 'money' },
      { label: 'Al banco', kind: 'money' },
      { label: 'Nota', kind: 'text' },
    ],
    rows: firstRows(closes, limit).map((close) => [
      close.number,
      ...csvDate(close.createdAt, timeZone),
      close.totals.tickets,
      close.totals.cashCents,
      close.totals.cardCents,
      close.totals.voucherPaidCents,
      salesCents(close.totals),
      close.totals.compensationCents ?? 0,
      close.movements.inCents,
      close.movements.outCents,
      close.openingCents,
      close.expectedCents,
      close.countedCents,
      close.differenceCents,
      close.keptCents,
      close.withdrawnCents,
      close.note,
    ]),
    rowCount: closes.length,
    footer: closes.length
      ? [
          [
            'Total',
            plural(closes.length, 'cierre', 'cierres'),
            null,
            sum(closes, (c) => c.totals.tickets),
            sum(closes, (c) => c.totals.cashCents),
            sum(closes, (c) => c.totals.cardCents),
            sum(closes, (c) => c.totals.voucherPaidCents),
            sum(closes, (c) => salesCents(c.totals)),
            sum(closes, (c) => c.totals.compensationCents ?? 0),
            sum(closes, (c) => c.movements.inCents),
            sum(closes, (c) => c.movements.outCents),
            null,
            null,
            null,
            sum(closes, (c) => c.differenceCents),
            null,
            sum(closes, (c) => c.withdrawnCents),
            null,
          ],
        ]
      : [],
  };
}

/**
 * Base, VAT and total of the tickets of each day by rate, then the period (`totals`) by rate and
 * in all. The tickets come oldest first.
 */
export function vatTable(
  tickets: readonly ExportTicket[],
  totals: CashTotals,
  timeZone: string,
  limit?: number,
): ExportTable {
  const byDay = new Map<string, ExportTicket[]>();
  for (const ticket of tickets) {
    const [day] = csvDate(ticket.createdAt, timeZone);
    const list = byDay.get(day);
    if (list) list.push(ticket);
    else byDay.set(day, [ticket]);
  }
  const rows: CashExportCell[][] = [];
  for (const [day, dayTickets] of byDay) {
    for (const row of cashTotals(dayTickets).vat) {
      rows.push([day, `${row.rate} %`, row.baseCents, row.vatCents, row.totalCents]);
    }
  }
  const period = totals.vat;
  const footer: CashExportCell[][] = period.map((row) => [
    'Total',
    `${row.rate} %`,
    row.baseCents,
    row.vatCents,
    row.totalCents,
  ]);
  if (period.length) {
    footer.push([
      'Total periodo',
      null,
      sum(period, (r) => r.baseCents),
      sum(period, (r) => r.vatCents),
      sum(period, (r) => r.totalCents),
    ]);
  }
  return {
    columns: [
      { label: 'Día', kind: 'text' },
      { label: 'Tipo', kind: 'text' },
      { label: 'Base', kind: 'money' },
      { label: 'Cuota', kind: 'money' },
      { label: 'Total', kind: 'money' },
    ],
    rows: firstRows(rows, limit),
    rowCount: rows.length,
    footer,
  };
}

/**
 * Every ticket, in the order given (oldest first), with its close, how it was paid (a voucher and
 * a compensation voucher apart) and its VAT; the total row is the period's `totals`.
 */
export function ticketsTable(
  tickets: readonly ExportTicket[],
  totals: CashTotals,
  timeZone: string,
  limit?: number,
): ExportTable {
  return {
    columns: [
      { label: 'Ticket', kind: 'text' },
      { label: 'Fecha', kind: 'text' },
      { label: 'Hora', kind: 'text' },
      { label: 'Cierre', kind: 'int' },
      { label: 'Pago', kind: 'text' },
      { label: 'Vale', kind: 'money' },
      { label: 'Compensación', kind: 'money' },
      { label: 'Base', kind: 'money' },
      { label: 'IVA', kind: 'money' },
      { label: 'Total', kind: 'money' },
    ],
    rows: firstRows(tickets, limit).map((ticket) => {
      const vat = ticketVatRows(ticket);
      const voucherCents = ticket.voucherPaid?.amountCents ?? 0;
      const compensation = !!ticket.voucherPaid?.compensation;
      return [
        ticketNumberLabel(ticket.number),
        ...csvDate(ticket.createdAt, timeZone),
        ticket.cashClose ?? null,
        PAYMENT_LABELS[ticketPayment(ticket)],
        compensation ? 0 : voucherCents,
        compensation ? voucherCents : 0,
        sum(vat, (r) => r.baseCents),
        sum(vat, (r) => r.vatCents),
        ticket.totalCents,
      ];
    }),
    rowCount: tickets.length,
    footer: tickets.length
      ? [
          [
            'Total',
            plural(tickets.length, 'ticket', 'tickets'),
            null,
            null,
            null,
            totals.voucherPaidCents,
            totals.compensationCents ?? 0,
            sum(totals.vat, (r) => r.baseCents),
            sum(totals.vat, (r) => r.vatCents),
            totals.totalCents,
          ],
        ]
      : [],
  };
}

export function exportTable(
  kind: CashExportKind,
  data: ExportData,
  timeZone: string,
  limit?: number,
): ExportTable {
  if (kind === 'vat') return vatTable(data.tickets, data.totals, timeZone, limit);
  if (kind === 'tickets') return ticketsTable(data.tickets, data.totals, timeZone, limit);
  return closesTable(data.closes, timeZone, limit);
}

/**
 * The figures of a period: its closes, its tickets, what they took in (cash, card and vouchers,
 * as the screens and the closes add it up) and their VAT.
 */
export function exportStats(data: Pick<ExportData, 'closes' | 'totals'>): CashExportStats {
  return {
    closes: data.closes.length,
    tickets: data.totals.tickets,
    totalCents: salesCents(data.totals),
    vatCents: sum(data.totals.vat, (r) => r.vatCents),
  };
}
