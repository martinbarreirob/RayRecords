/**
 * How a manufacturer is shown in short: its initials on a colored square. Kept apart from the Zod
 * schemas so the web app can use it without pulling Zod into its bundle.
 */
import { CATEGORY_COLOR_PAIRS } from './category-look';

/** The square of a manufacturer created without choosing a color: the first pair of the palette. */
export const DEFAULT_MANUFACTURER_COLOR = CATEGORY_COLOR_PAIRS[0]!.color;
export const DEFAULT_MANUFACTURER_TEXT_COLOR = CATEGORY_COLOR_PAIRS[0]!.iconColor;

/** Small words that do not give an initial ("Lácteos del Valle" is LV, not LD). */
const LINK_WORDS = new Set([
  'de',
  'del',
  'la',
  'las',
  'el',
  'los',
  'y',
  'e',
  'da',
  'das',
  'do',
  'dos',
  'of',
  'the',
  'and',
]);

const lettersOf = (word: string): string[] => [...word.replace(/[^\p{L}\p{N}]/gu, '')];

/**
 * Two letters for a manufacturer: the initials of its first two words ("Distribuciones Norte" is
 * DN), or the first two letters of a one-word name ("Bijusol" is BI). Link words are skipped.
 */
export function manufacturerInitials(name: string): string {
  const words = name
    .trim()
    .split(/[\s\-_.,;:&/+]+/)
    .filter((word) => lettersOf(word).length > 0);
  const strong = words.filter((word) => !LINK_WORDS.has(word.toLocaleLowerCase('es')));
  const [first, second] = strong.length ? strong : words;
  if (!first) return '?';
  const initials = second
    ? `${lettersOf(first)[0]}${lettersOf(second)[0]}`
    : lettersOf(first).slice(0, 2).join('');
  return initials.toLocaleUpperCase('es');
}
