import { randomInt } from 'node:crypto';

/** No 0/O, 1/I/L: a code read off a printed receipt must not be ambiguous. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const LENGTH = 6;

/**
 * A random code like `RG-7K3Q9X`: 31^6 (almost 900 million) combinations, so guessing one is not
 * worth trying. Uniqueness is the job of the collection's index; callers retry on a clash.
 */
export function newCode(prefix: 'RG' | 'VL'): string {
  let code = '';
  for (let i = 0; i < LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return `${prefix}-${code}`;
}
