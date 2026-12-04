import { DEFAULT_TIME_ZONE } from './dates';

/*
 * CSV for a Spanish spreadsheet: `;` between fields and `,` as the decimal mark, so Excel opens the
 * amounts as numbers. One writer for every export of the app (tickets, cash closes). No Zod here,
 * so the web can import it without pulling Zod into its bundle.
 */

export const CSV_SEPARATOR = ';';

/** The UTF-8 byte order mark, written as an escape so it is visible in the source. */
const BOM = '﻿';

/** One field: quoted when it holds the separator, a quote or a line break. */
export function csvField(value: string): string {
  return /[";\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/** "1234,56": an amount with no currency sign or thousands dots, so it is read as a number. */
export function csvAmount(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, '0')}`;
}

/**
 * The rows as CSV text, CRLF line ends. With `bom` it starts with a UTF-8 byte order mark, which
 * Excel needs to read the accents of a downloaded file right.
 */
export function toCsv(
  rows: readonly (readonly string[])[],
  options: { bom?: boolean } = {},
): string {
  const text = rows.map((row) => row.map(csvField).join(CSV_SEPARATOR)).join('\r\n');
  return options.bom ? `${BOM}${text}\r\n` : text;
}

const CSV_DATE_FORMATS = new Map<string, Intl.DateTimeFormat>();

/** "18/11/2026" and "10:32" in the app's time zone (or the one given). */
export function csvDate(
  iso: string | Date,
  timeZone: string = DEFAULT_TIME_ZONE,
): [string, string] {
  let format = CSV_DATE_FORMATS.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('es-ES', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone,
    });
    CSV_DATE_FORMATS.set(timeZone, format);
  }
  const parts = format.formatToParts(new Date(iso));
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return [`${part('day')}/${part('month')}/${part('year')}`, `${part('hour')}:${part('minute')}`];
}
