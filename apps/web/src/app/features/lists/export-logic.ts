import type { Item, List } from '@rayrecords/shared';
import { itemsInColumn } from './board-logic';
import { formatField, toInputValue } from './field-format';
import { LEGACY_PRIORITY_KEY, PRIORITY_LABELS, priorityOf } from './priority-logic';

/**
 * Pure export of a list: its items as CSV (one row each, for a spreadsheet) or as Markdown text
 * (grouped by column on a board, to paste into a chat or an assistant), and one item alone as
 * Markdown. All of them are built from the same columns, so a field added to the lists shows up in
 * the three.
 */

interface ExportColumn {
  label: string;
  /** Plain value for a CSV cell (amounts as `12.50`). */
  raw: (item: Item) => string;
  /** Value as the app shows it (`12,50 €`). */
  shown: (item: Item) => string;
}

function column(label: string, raw: ExportColumn['raw'], shown = raw): ExportColumn {
  return { label, raw, shown };
}

/** What the side panel calls a card whose column no longer exists. */
const NO_COLUMN = 'Sin estado';

/** The state of a card (the label of its column); a plain list has none. */
function stateColumns(list: List): ExportColumn[] {
  if (!list.board) return [];
  const labels = new Map(list.board.columns.map(({ key, label }) => [key, label]));
  return [column('Estado', (item) => labels.get(item.column ?? '') ?? NO_COLUMN)];
}

/** The data of an item besides its title, state and notes; a board adds the priority. */
function factColumns(list: List): ExportColumn[] {
  const board = !!list.board;
  const priority = column('Prioridad', (item) => {
    const value = priorityOf(item);
    return value ? PRIORITY_LABELS[value] : '';
  });
  return [
    ...(board ? [priority] : []),
    ...list.fieldDefs
      .filter((def) => !board || def.key !== LEGACY_PRIORITY_KEY)
      .map((def) =>
        column(
          def.label,
          (item) => toInputValue(def, item.extra[def.key]),
          (item) => formatField(def, item.extra[def.key]),
        ),
      ),
    column('Fecha', (item) => [item.dueDate, item.time].filter(Boolean).join(' ')),
    column('Etiquetas', (item) => item.tags.join(', ')),
    column('Enlace', (item) => item.url ?? ''),
  ];
}

/** `Label: value` for each column the item has something in. */
function facts(columns: readonly ExportColumn[], item: Item): string[] {
  return columns
    .map(({ label, shown }) => ({ label, value: shown(item) }))
    .filter(({ value }) => value !== '')
    .map(({ label, value }) => `${label}: ${value}`);
}

/** The items in the order of the board (column by column); as they come on a plain list. */
function groups(list: List, items: readonly Item[]): { label: string; items: Item[] }[] {
  if (!list.board) return [{ label: '', items: [...items] }];
  const keys = new Set(list.board.columns.map(({ key }) => key));
  const lost = items.filter((item) => !item.column || !keys.has(item.column));
  return [
    ...list.board.columns.map(({ key, label }) => ({ label, items: itemsInColumn(items, key) })),
    ...(lost.length ? [{ label: NO_COLUMN, items: lost }] : []),
  ];
}

function csvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/** RFC 4180 CSV with a header row. */
export function itemsToCsv(list: List, items: readonly Item[]): string {
  const columns = [
    column('Título', (item) => item.title),
    ...stateColumns(list),
    column('Hecho', (item) => (item.doneAt ? 'Sí' : 'No')),
    ...factColumns(list),
    column('Notas', (item) => item.text ?? ''),
  ];
  const rows = groups(list, items)
    .flatMap((group) => group.items)
    .map((item) => columns.map(({ raw }) => raw(item)));
  return [columns.map(({ label }) => label), ...rows]
    .map((row) => row.map(csvCell).join(','))
    .join('\r\n');
}

/** Markdown: a heading per column and a checkbox line per item, with its data and notes under it. */
export function itemsToText(list: List, items: readonly Item[]): string {
  const columns = factColumns(list);
  const lines = [`# ${list.name}`, ''];
  for (const group of groups(list, items)) {
    if (group.label) lines.push(`## ${group.label} (${group.items.length})`, '');
    for (const item of group.items) {
      lines.push(`- [${item.doneAt ? 'x' : ' '}] ${item.title}`);
      const data = facts(columns, item);
      if (data.length) lines.push(`  ${data.join(' · ')}`);
      const notes = item.text?.trim();
      if (notes) lines.push(...notes.split(/\r?\n/).map((line) => `  > ${line}`.trimEnd()));
    }
    if (group.items.length) lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/**
 * One item on its own, as Markdown: its title, where it stands and its notes as they were written.
 * Meant to be handed over (to a person or an assistant) without the rest of the list.
 */
export function itemToText(list: List, item: Item): string {
  const data = [
    `Lista: ${list.name}`,
    ...facts(stateColumns(list), item),
    ...(item.doneAt ? ['Hecho: Sí'] : []),
    ...facts(factColumns(list), item),
  ].map((fact) => `- ${fact}`);
  const parts = [`# ${item.title}`, data.join('\n'), item.text?.trim()].filter(Boolean);
  return `${parts.join('\n\n')}\n`;
}

/** `tareas-2026-11-29.csv`: the slug of the list and the day of the export. */
export function exportFileName(list: List, extension: 'csv' | 'md', today: string): string {
  return `${list.slug}-${today}.${extension}`;
}
