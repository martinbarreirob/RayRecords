const euros = new Intl.NumberFormat('es-ES', {
  style: 'currency',
  currency: 'EUR',
  // es-ES does not group 4-digit thousands by default. The `lib.dom` type still only allows booleans.
  useGrouping: 'always' as unknown as boolean,
});

/** Cents to "1.234,56 €". */
export function formatCents(cents: number): string {
  return euros.format(cents / 100);
}

/** Euro amount text ("89,50" or "89.5") to cents, or `null` if it is not a number. */
export function eurosToCents(text: string): number | null {
  const normalized = text.trim().replace(/\s/g, '').replace(',', '.');
  if (normalized === '') return null;
  const value = Number(normalized);
  return Number.isFinite(value) ? Math.round(value * 100) : null;
}

/** Cents as the text of a euro field, the inverse of `eurosToCents`: 750 is "7,50". */
export function centsToField(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',');
}

const units = new Intl.NumberFormat('es-ES');

/** A whole count with thousands grouping: "1.234". */
export function formatUnits(value: number): string {
  return units.format(value);
}
