import { signal } from '@angular/core';
import type { Observable } from 'rxjs';
import { apiErrorMessage } from '../../core/api/errors';

/**
 * One request at a time with its outcome on screen: `busy` while it runs (the buttons wait for it)
 * and the API's message in `error` when it fails. A second call while one is running is ignored.
 */
export class Pending {
  readonly busy = signal(false);
  readonly error = signal('');

  run<T>(
    request: Observable<T>,
    fallback: string,
    done: (result: T) => void,
    failed?: (error: unknown) => void,
  ): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    request.subscribe({
      next: (result) => {
        this.busy.set(false);
        done(result);
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.error.set(apiErrorMessage(error, fallback));
        failed?.(error);
      },
    });
  }
}
