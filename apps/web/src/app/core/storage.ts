/**
 * What this browser remembers (a preference, the last choice). The storage can be missing or
 * blocked (private mode, quota): reading then gives `null` and writing does nothing, so the choice
 * only lasts for the visit.
 */

export function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Nothing to do: see above.
  }
}
