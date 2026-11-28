import { DestroyRef, inject, signal, type Signal } from '@angular/core';
import { QUERIES } from './breakpoints';

/** The phone layout, with the same breakpoint as the style files. */
export const PHONE_QUERY = QUERIES.phone;

/**
 * Whether the window matches a media query, kept up to date while the component lives. It is
 * `false` where `matchMedia` does not exist (jsdom). Call it in an injection context, as a field
 * initializer.
 */
export function injectMediaQuery(media: string): Signal<boolean> {
  const matches = signal(false);
  if (typeof matchMedia === 'function') {
    const query = matchMedia(media);
    const sync = () => matches.set(!!query?.matches);
    sync();
    query?.addEventListener?.('change', sync);
    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(() => query?.removeEventListener?.('change', sync));
  }
  return matches;
}

/** Whether the window is a phone's. */
export function injectIsPhone(): Signal<boolean> {
  return injectMediaQuery(PHONE_QUERY);
}

/** The user asked for less motion: animations are skipped or made instant. */
export function prefersReducedMotion(): boolean {
  return (
    typeof matchMedia === 'function' && !!matchMedia('(prefers-reduced-motion: reduce)')?.matches
  );
}
