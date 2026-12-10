import { Injectable, signal } from '@angular/core';
import type { IconName } from './tabler-icons.generated';

/** A link after the text of a notice: following it closes the notice. */
export interface NoticeAction {
  label: string;
  url: string;
  queryParams?: Record<string, string>;
}

export interface Notice {
  text: string;
  icon: IconName;
  action?: NoticeAction;
}

/**
 * Notices raised outside any screen (the HTTP interceptor, a guard): the shell shows the current one
 * in its toast. A new notice replaces the one on screen and starts its count again.
 */
@Injectable({ providedIn: 'root' })
export class NoticeService {
  readonly current = signal<Notice | null>(null);

  show(text: string, icon: IconName = 'info-circle', action?: NoticeAction): void {
    this.current.set({ text, icon, ...(action && { action }) });
  }

  clear(): void {
    this.current.set(null);
  }
}
