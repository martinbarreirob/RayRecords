import { Injectable, inject, signal } from '@angular/core';
import { EMPTY_SHOP, type ReceiptShop } from '@rayrecords/shared';
import { tap, type Observable } from 'rxjs';
import { ApiClient } from '../api/api-client';

/**
 * The business of the account (name, address, tax id, closing line and logo): it heads the receipts
 * and brands the app. It lives on the server, so it follows the user to every device; this keeps the
 * copy the screens read.
 */
@Injectable({ providedIn: 'root' })
export class BusinessStore {
  private readonly api = inject(ApiClient);

  readonly business = signal<ReceiptShop>(EMPTY_SHOP);
  private requested = false;

  /** Reads it once per session; a failure leaves it empty and the next call tries again. */
  load(): void {
    if (this.requested) return;
    this.requested = true;
    this.api.business().subscribe({
      next: (business) => this.business.set(business),
      error: () => (this.requested = false),
    });
  }

  save(business: ReceiptShop): Observable<ReceiptShop> {
    return this.api.saveBusiness(business).pipe(tap((saved) => this.business.set(saved)));
  }

  /** Forgets it (session closed): the next user must not see this one's logo. */
  reset(): void {
    this.requested = false;
    this.business.set(EMPTY_SHOP);
  }
}
