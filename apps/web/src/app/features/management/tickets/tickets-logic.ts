import {
  DEFAULT_TIME_ZONE,
  EMPTY_SHOP,
  addDays,
  buildReceipt,
  ticketNumberLabel,
  type Ticket,
} from '@rayrecords/shared';
import { normalizeText } from '../../../core/text';

/** How many tickets the screen asks for: the newest ones. */
export const TICKETS_LIMIT = 200;
/** How many an export asks for (the API's maximum): every ticket of a range, in practice. */
export const EXPORT_LIMIT = 5000;

/** A ticket with what the list shows already worked out. */
export interface TicketRow extends Ticket {
  /** Units over every line. */
  units: number;
  /** "18 nov 2026, 10:32" */
  when: string;
}

/** One formatter per time zone: building one is far slower than using it. */
const DATE_FORMATS = new Map<string, Intl.DateTimeFormat>();

/** "18 nov 2026, 10:32" in the app's time zone (or the one given). */
export function formatTicketDate(iso: string, timeZone: string = DEFAULT_TIME_ZONE): string {
  let format = DATE_FORMATS.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('es-ES', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone,
    });
    DATE_FORMATS.set(timeZone, format);
  }
  return format.format(new Date(iso)).replace(/\./g, '');
}

export function toTicketRows(tickets: readonly Ticket[], timeZone?: string): TicketRow[] {
  return tickets.map((ticket) => ({
    ...ticket,
    units: ticket.lines.reduce((sum, line) => sum + line.quantity, 0),
    when: formatTicketDate(ticket.createdAt, timeZone),
  }));
}

/** How long the search waits after the last keystroke before it asks the server for a number. */
export const LOOKUP_DELAY_MS = 300;

/**
 * Search by ticket number as it is shown ("51", "#51" or "000051" find number 51; "51" also finds
 * 151 and 510), by the code of a gift ticket ("RG-7K3Q9X", with or without the dash) or by a
 * product on it, ignoring accents and case.
 */
export function filterTickets<T extends Ticket>(tickets: readonly T[], query: string): T[] {
  const needle = normalizeText(query).replace(/^#\s*/, '');
  if (needle === '') return [...tickets];
  const code = needle.replace(/-/g, '');
  return tickets.filter(
    (ticket) =>
      ticketNumberLabel(ticket.number).includes(needle) ||
      (code.length >= 3 &&
        !!ticket.giftCode &&
        normalizeText(ticket.giftCode).replace(/-/g, '').includes(code)) ||
      ticket.lines.some((line) => normalizeText(line.name).includes(needle)),
  );
}

export function ticketsTotal(tickets: readonly Ticket[]): number {
  return tickets.reduce((sum, ticket) => sum + ticket.totalCents, 0);
}

/** Days to show, both included, as `YYYY-MM-DD`; an empty end has no limit on that side. */
export interface DateRange {
  from: string;
  to: string;
}

export const ALL_DATES: DateRange = { from: '', to: '' };

export type RangePreset = 'all' | 'today' | '7d' | '30d' | 'month';

export const RANGE_PRESETS: readonly { id: RangePreset; label: string }[] = [
  { id: 'all', label: 'Todo' },
  { id: 'today', label: 'Hoy' },
  { id: '7d', label: '7 días' },
  { id: '30d', label: '30 días' },
  { id: 'month', label: 'Este mes' },
];

/** The range of a shortcut; "7 días" is today and the six days before it. */
export function presetRange(preset: RangePreset, today: string): DateRange {
  switch (preset) {
    case 'all':
      return ALL_DATES;
    case 'today':
      return { from: today, to: today };
    case '7d':
      return { from: addDays(today, -6), to: today };
    case '30d':
      return { from: addDays(today, -29), to: today };
    case 'month':
      return { from: `${today.slice(0, 7)}-01`, to: today };
  }
}

/** The shortcut a range matches, if any (so its button shows as pressed). */
export function presetOf(range: DateRange, today: string): RangePreset | null {
  return (
    RANGE_PRESETS.find(({ id }) => {
      const preset = presetRange(id, today);
      return preset.from === range.from && preset.to === range.to;
    })?.id ?? null
  );
}

/** A range typed backwards is read the right way round. */
export function orderedRange(range: DateRange): DateRange {
  return range.from && range.to && range.from > range.to
    ? { from: range.to, to: range.from }
    : range;
}

export function isRangeActive(range: DateRange): boolean {
  return range.from !== '' || range.to !== '';
}

/** "3 unidades", "1 unidad". */
export function unitsLabel(units: number): string {
  return units === 1 ? '1 unidad' : `${units} unidades`;
}

/** Which tickets to show by whether they were made out to a customer. */
export type InvoiceFilter = 'all' | 'with' | 'without';

export const INVOICE_CHOICES: readonly { id: InvoiceFilter; label: string }[] = [
  { id: 'all', label: 'Todos' },
  { id: 'with', label: 'Con factura' },
  { id: 'without', label: 'Sin factura' },
];

/** The `invoice` parameter of the tickets request for a choice; nothing for "all". */
export function invoiceParam(filter: InvoiceFilter): { invoice?: boolean } {
  return filter === 'all' ? {} : { invoice: filter === 'with' };
}

// Export. Spanish spreadsheets read `;` as the separator and `,` as the decimal mark, so the files
// open with the amounts as numbers.

const SEPARATOR = ';';

function csvCell(value: string): string {
  return /[";\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function toCsv(rows: readonly (readonly string[])[]): string {
  return rows.map((row) => row.map(csvCell).join(SEPARATOR)).join('\r\n');
}

/** "12,50": an amount with no currency sign or thousands dots, so it is read as a number. */
export function csvAmount(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',');
}

/** "18/11/2026" and "10:32" in the app's time zone (or the one given). */
export function csvDate(iso: string, timeZone: string = DEFAULT_TIME_ZONE): [string, string] {
  const parts = new Intl.DateTimeFormat('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  }).formatToParts(new Date(iso));
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return [`${part('day')}/${part('month')}/${part('year')}`, `${part('hour')}:${part('minute')}`];
}

/**
 * One row per ticket, for the accountant: number, issue date, units, base, VAT and total, the
 * base and the VAT of each rate there is in the export, and the customer when it has one.
 */
export function ticketsToCsv(tickets: readonly Ticket[], timeZone?: string): string {
  const receipts = tickets.map((ticket) => buildReceipt(ticket, EMPTY_SHOP));
  const rates = [
    ...new Set(receipts.flatMap((receipt) => receipt.vat.map((row) => row.rate))),
  ].sort((a, b) => b - a);
  const header = [
    'N.º',
    'Fecha de expedición',
    'Hora',
    'Artículos',
    'Base imponible',
    'IVA',
    'Total',
    ...rates.flatMap((rate) => [`Base ${rate} %`, `IVA ${rate} %`]),
    'Cliente',
    'NIF cliente',
    'Domicilio cliente',
  ];
  const rows = receipts.map((receipt) => {
    const [date, time] = csvDate(receipt.createdAt, timeZone);
    return [
      ticketNumberLabel(receipt.number),
      date,
      time,
      String(receipt.units),
      csvAmount(receipt.baseCents),
      csvAmount(receipt.vatCents),
      csvAmount(receipt.totalCents),
      ...rates.flatMap((rate) => {
        const row = receipt.vat.find((entry) => entry.rate === rate);
        return row ? [csvAmount(row.baseCents), csvAmount(row.vatCents)] : ['', ''];
      }),
      receipt.customer?.name ?? '',
      receipt.customer?.taxId ?? '',
      receipt.customer?.address ?? '',
    ];
  });
  return toCsv([header, ...rows]);
}

/** One row per line sold: the item, its reference, unit price, VAT rate and amount, units and total. */
export function ticketLinesToCsv(tickets: readonly Ticket[], timeZone?: string): string {
  const header = [
    'N.º ticket',
    'Fecha de expedición',
    'Elemento',
    'Referencia',
    'Precio unidad',
    '% IVA',
    'Cantidad de IVA',
    'Cantidad',
    'Total',
    'Base imponible',
  ];
  const rows = tickets.flatMap((ticket) => {
    const receipt = buildReceipt(ticket, EMPTY_SHOP);
    const [date] = csvDate(receipt.createdAt, timeZone);
    return receipt.lines.map((line) => [
      ticketNumberLabel(receipt.number),
      date,
      line.name,
      line.sku,
      csvAmount(line.unitPriceCents),
      String(line.vatRate),
      csvAmount(line.vatCents),
      String(line.quantity),
      csvAmount(line.totalCents),
      csvAmount(line.totalCents - line.vatCents),
    ]);
  });
  return toCsv([header, ...rows]);
}

/** "tickets-2026-11-01_2026-11-30.csv": what was exported and the days it covers. */
export function ticketsFileName(
  kind: 'tickets' | 'lineas',
  range: DateRange,
  today: string,
): string {
  const span =
    range.from && range.to
      ? `${range.from}_${range.to}`
      : range.from
        ? `desde-${range.from}`
        : range.to
          ? `hasta-${range.to}`
          : today;
  return `${kind === 'tickets' ? 'tickets' : 'tickets-lineas'}-${span}.csv`;
}
