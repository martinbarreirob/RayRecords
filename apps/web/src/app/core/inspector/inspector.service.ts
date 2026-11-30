import { Injectable, signal } from '@angular/core';

/**
 * Whether the element inspector is picking. It lives apart from the inspector (which is loaded on
 * its own, for admins only) so the user menu of the shell can start it.
 */
@Injectable({ providedIn: 'root' })
export class InspectorService {
  /** The next click on the page picks an element instead of using it. */
  readonly picking = signal(false);
}
