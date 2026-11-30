/**
 * Limits of an item, with no dependencies. They live apart from the Zod schemas so the web app can
 * use them without pulling Zod into its bundle (the package is `sideEffects: false`).
 */

export const ITEM_TITLE_MAX = 300;
/** The notes of an item (its description). */
export const ITEM_TEXT_MAX = 20_000;
