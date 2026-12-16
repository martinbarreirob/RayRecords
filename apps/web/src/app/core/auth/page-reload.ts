import { Injectable } from '@angular/core';

/**
 * Loads an address from scratch, dropping everything the app keeps in memory. Switching whose app is
 * on view (an admin viewing it as another user, and back) goes through here, so no screen or store
 * keeps the data of the previous user. A service of its own so specs can replace it.
 */
@Injectable({ providedIn: 'root' })
export class PageReload {
  go(url: string): void {
    window.location.assign(url);
  }
}
