import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  AUDIT_ACTIONS,
  AUDIT_ACTION_LABELS,
  type AdminUserSummary,
  type AuditEvent,
} from '@rayrecords/shared';
import type { Subscription } from 'rxjs';
import { ApiClient, type AuditFilters } from '../../core/api/api-client';
import { apiErrorMessage } from '../../core/api/errors';
import { PageHeader } from '../../core/ui/page-header';
import { shownName } from '../../core/user-name';
import { AuditTable } from './audit-table';
import { sortUsers } from './users-logic';

interface ActivityFilters {
  userId: string;
  action: string;
  from: string;
  to: string;
}

const NO_FILTERS: ActivityFilters = { userId: '', action: '', from: '', to: '' };

/** The filters as the API takes them: empty ones left out. */
export function auditQuery(filters: ActivityFilters, before?: string): AuditFilters {
  return {
    ...(filters.userId && { userId: filters.userId }),
    ...(filters.action && { action: filters.action }),
    ...(filters.from && { from: filters.from }),
    ...(filters.to && { to: filters.to }),
    ...(before && { before }),
  };
}

/**
 * «Actividad» of the administration: the audit log, newest first, filtered by user (as actor or
 * target), action and dates. A page at a time; «Cargar más» brings the older ones.
 * `?usuario=<id>` opens it filtered by that user (the user page links here).
 */
@Component({
  selector: 'app-audit-page',
  imports: [FormsModule, PageHeader, AuditTable],
  host: { class: 'page' },
  styles: `
    .toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-end;
      gap: var(--space-2) var(--space-3);
      margin-bottom: var(--space-3);
    }

    .toolbar .field {
      flex: 0 1 12rem;
    }

    .alert {
      margin-bottom: var(--space-3);
    }

    .list {
      min-width: 0;
      overflow: hidden;
      border: 1px solid var(--line);
      border-radius: var(--radius-lg);
      background: var(--surface);
    }

    .list > .empty {
      margin: var(--space-3);
    }

    .more {
      display: flex;
      justify-content: center;
      margin-top: var(--space-3);
    }

    @media (width <= 767px) {
      .toolbar .field {
        flex: 1 1 100%;
      }

      .toolbar .field .input,
      .toolbar .field .select,
      .more .btn {
        min-height: var(--touch-target);
      }

      .more .btn {
        width: 100%;
      }
    }
  `,
  template: `
    <app-page-header title="Actividad" eyebrow="Administración" [hideEyebrowOnMobile]="true" />

    <div class="toolbar">
      <label class="field">
        <span>Usuario</span>
        <select
          class="select"
          name="userId"
          [ngModel]="filters().userId"
          (ngModelChange)="patch({ userId: $event ?? '' })"
        >
          <option value="">Todos</option>
          @for (user of users(); track user.id) {
            <option [value]="user.id">{{ name(user) }}</option>
          }
        </select>
      </label>
      <label class="field">
        <span>Acción</span>
        <select
          class="select"
          name="action"
          [ngModel]="filters().action"
          (ngModelChange)="patch({ action: $event ?? '' })"
        >
          <option value="">Todas</option>
          @for (action of actions; track action) {
            <option [value]="action">{{ actionLabels[action] }}</option>
          }
        </select>
      </label>
      <label class="field">
        <span>Desde</span>
        <input
          class="input"
          type="date"
          name="from"
          [ngModel]="filters().from"
          (ngModelChange)="patch({ from: $event ?? '' })"
        />
      </label>
      <label class="field">
        <span>Hasta</span>
        <input
          class="input"
          type="date"
          name="to"
          [ngModel]="filters().to"
          (ngModelChange)="patch({ to: $event ?? '' })"
        />
      </label>
      @if (filtered()) {
        <button type="button" class="btn ghost" (click)="clear()">Quitar filtros</button>
      }
    </div>

    @if (error(); as message) {
      <p class="alert" role="alert">{{ message }}</p>
    }

    <section class="list" aria-label="Registro de actividad" [attr.aria-busy]="loading()">
      @if (events().length) {
        <app-audit-table [events]="events()" />
      } @else if (loading()) {
        <p class="empty" role="status">Cargando la actividad…</p>
      } @else {
        <p class="empty">No hay actividad con estos filtros.</p>
      }
    </section>

    @if (nextCursor()) {
      <div class="more">
        <button type="button" class="btn load-more" [disabled]="loading()" (click)="loadMore()">
          {{ loading() ? 'Cargando…' : 'Cargar más' }}
        </button>
      </div>
    }
  `,
})
export class AuditPage {
  private readonly api = inject(ApiClient);

  /** `?usuario=` from the address: the user to filter by. */
  readonly usuario = input<string>();

  protected readonly actions = AUDIT_ACTIONS;
  protected readonly actionLabels = AUDIT_ACTION_LABELS;
  protected readonly name = shownName;
  protected readonly users = signal<AdminUserSummary[]>([]);
  protected readonly filters = signal<ActivityFilters>(NO_FILTERS);
  protected readonly events = signal<AuditEvent[]>([]);
  protected readonly nextCursor = signal<string | undefined>(undefined);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  private request: Subscription | undefined;

  constructor() {
    this.api.adminUsers().subscribe({
      next: (users) => this.users.set(sortUsers(users)),
      error: () => this.users.set([]),
    });
    effect(() => {
      const userId = this.usuario() ?? '';
      untracked(() => {
        this.filters.set({ ...NO_FILTERS, userId });
        this.load();
      });
    });
  }

  protected filtered(): boolean {
    const filters = this.filters();
    return Object.values(filters).some((value) => value !== '');
  }

  protected patch(changes: Partial<ActivityFilters>): void {
    this.filters.update((filters) => ({ ...filters, ...changes }));
    this.load();
  }

  protected clear(): void {
    this.filters.set(NO_FILTERS);
    this.load();
  }

  /** The first page for the filters on screen; an older request still on its way is dropped. */
  private load(): void {
    this.request?.unsubscribe();
    this.loading.set(true);
    this.error.set('');
    this.request = this.api.audit(auditQuery(this.filters())).subscribe({
      next: (page) => {
        this.events.set(page.events);
        this.nextCursor.set(page.nextCursor);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.events.set([]);
        this.nextCursor.set(undefined);
        this.error.set(apiErrorMessage(error, 'No se pudo cargar la actividad.'));
        this.loading.set(false);
      },
    });
  }

  protected loadMore(): void {
    const cursor = this.nextCursor();
    if (!cursor || this.loading()) return;
    this.loading.set(true);
    this.request = this.api.audit(auditQuery(this.filters(), cursor)).subscribe({
      next: (page) => {
        this.events.update((events) => [...events, ...page.events]);
        this.nextCursor.set(page.nextCursor);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.error.set(apiErrorMessage(error, 'No se pudo cargar más actividad.'));
        this.loading.set(false);
      },
    });
  }
}
