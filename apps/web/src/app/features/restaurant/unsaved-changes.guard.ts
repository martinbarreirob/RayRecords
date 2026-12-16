import type { CanDeactivateFn } from '@angular/router';

/** A screen that can hold changes not yet saved (the floor plan editor). */
export interface HasUnsavedChanges {
  hasUnsavedChanges(): boolean;
}

/** The question asked before leaving a screen with unsaved changes. */
export const UNSAVED_CHANGES_QUESTION =
  'Hay cambios sin guardar en el plano. ¿Salir sin guardarlos?';

/**
 * Asks before leaving a screen with unsaved changes. The browser's own dialog is enough here: it is
 * synchronous, keyboard friendly and the same one the tab shows on reload (`beforeunload`).
 */
export const unsavedChangesGuard: CanDeactivateFn<HasUnsavedChanges> = (component) =>
  !component?.hasUnsavedChanges() || window.confirm(UNSAVED_CHANGES_QUESTION);
