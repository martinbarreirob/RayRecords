import { DestroyRef, Injectable, inject } from '@angular/core';
import { Subject } from 'rxjs';

const CHANNEL = 'rayrecords-session';

/**
 * Tells the app when the session it shows may have changed under it: another tab of the app switched
 * to viewing it as another user, back, or signed out; or the browser showed this page again from its
 * back/forward cache, as it was before. The shell then asks the server again (see `AuthStore.refresh`).
 */
@Injectable({ providedIn: 'root' })
export class SessionSync {
  private readonly channel =
    typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);

  /**
   * Emits each time the session should be read again: `tab` when another tab changed it, `restored`
   * when the browser showed this page again from its back/forward cache.
   */
  readonly changed = new Subject<'tab' | 'restored'>();

  constructor() {
    const fromTab = () => this.changed.next('tab');
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) this.changed.next('restored');
    };
    this.channel?.addEventListener('message', fromTab);
    window.addEventListener('pageshow', onPageShow);
    inject(DestroyRef).onDestroy(() => {
      this.channel?.close();
      window.removeEventListener('pageshow', onPageShow);
    });
  }

  /** Tells the other tabs of the app that this one changed the session. */
  announce(): void {
    this.channel?.postMessage('changed');
  }
}
