import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { AuditEvent } from '@rayrecords/shared';
import { ApiClient } from '../../core/api/api-client';
import { Icon } from '../../core/ui/icon';
import { AuditTable } from './audit-table';

/** How many of the user's latest events the tab shows. */
export const RECENT_ACTIVITY = 10;

/**
 * The Actividad tab of the user page: the user's latest events, read each time the tab opens (so
 * the changes just made show), with a link to the full «Actividad» screen filtered by them.
 */
@Component({
  selector: 'app-user-activity-tab',
  imports: [RouterLink, Icon, AuditTable],
  styleUrl: './user-tab.scss',
  styles: `
    @use '../../core/ui/breakpoints' as bp;

    /* The activity scrolls in its card, so the tab never pushes the page down. */
    @include bp.from(laptop) {
      .activity-scroll {
        max-height: max(16rem, calc(100dvh - 22rem));
        overflow-y: auto;
      }
    }
  `,
  template: `
    <section class="card" aria-labelledby="user-activity">
      <div class="card-head">
        <h2 id="user-activity">Actividad reciente</h2>
        <a class="btn sm" routerLink="/admin/actividad" [queryParams]="{ usuario: userId() }">
          <app-icon name="history" />
          Ver toda
        </a>
      </div>
      @if (events().length) {
        <div class="activity-scroll">
          <app-audit-table [events]="events()" [compact]="true" />
        </div>
      } @else {
        <p class="hint">Sin actividad registrada.</p>
      }
    </section>
  `,
})
export class UserActivityTab {
  private readonly api = inject(ApiClient);

  readonly userId = input.required<string>();

  protected readonly events = signal<AuditEvent[]>([]);

  constructor() {
    effect(() => {
      const userId = this.userId();
      untracked(() =>
        this.api.audit({ userId, limit: RECENT_ACTIVITY }).subscribe({
          next: (page) => this.events.set(page.events),
          error: () => this.events.set([]),
        }),
      );
    });
  }
}
