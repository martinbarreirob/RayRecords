/** Same rule as `CaptureAlias` in shared (copied here to keep Zod out of the web bundle). */
const ALIAS = /^[a-z][a-z0-9]{1,19}$/;

/** Text typed in the alias field → lowercase without spaces (`Peli ` → `peli`). */
export function cleanAlias(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, '');
}

/** Why a capture alias is not valid (empty is valid: the list has no alias). */
export function aliasError(alias: string): string | null {
  if (alias === '' || ALIAS.test(alias)) return null;
  if (!/^[a-z]/.test(alias)) return 'Debe empezar por una letra';
  if (alias.length < 2) return 'Necesita al menos 2 caracteres';
  if (alias.length > 20) return 'Máximo 20 caracteres';
  return 'Solo letras sin tilde y números, sin espacios';
}

/** «3 elementos», «1 elemento». */
export function itemsCountText(count: number): string {
  return `${count} ${count === 1 ? 'elemento' : 'elementos'}`;
}

/** The minimum needed from a list to sort it by recency. */
export interface Recent {
  /** ISO 8601 UTC string: it sorts correctly as text. */
  updatedAt: string;
  /** Manual order from the time lists could be dragged; it only breaks ties now. */
  order: number;
}

/**
 * Copy of the lists with the most recently edited first. Edited means the list itself or any of
 * its items (the API bumps `updatedAt` for both). Ties keep the old manual `order`, then the
 * incoming position (stable).
 */
export function sortByRecent<T extends Recent>(lists: readonly T[]): T[] {
  return [...lists].sort((a, b) =>
    a.updatedAt === b.updatedAt ? a.order - b.order : a.updatedAt < b.updatedAt ? 1 : -1,
  );
}
