import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import {
  SERVICE_IDS,
  SERVICE_LABELS,
  type AdminUserDetail,
  type AdminUserSummary,
} from '@rayrecords/shared';
import { ApiClient } from '../../core/api/api-client';
import { apiErrorMessage } from '../../core/api/errors';
import { formatDateTime } from '../../core/format';
import { AddButton } from '../../core/ui/add-button';
import { PageHeader } from '../../core/ui/page-header';
import { ROLE_LABELS, shownName } from '../../core/user-name';
import { NewUserDialog } from './new-user-dialog';
import {
  NO_FILTERS,
  STATUS_FILTERS,
  filterUsers,
  indexUsers,
  shownLabel,
  statusBadges,
  statusFilterOf,
  type UserFilters,
} from './users-logic';

/**
 * «Usuarios» of the administration: every account in a table (name and username, contact, role,
 * services, state and last sign-in) with a search and filters by role, state and service. New
 * accounts are created in a dialog; each row opens the user's page.
 */
@Component({
  selector: 'app-users-page',
  imports: [FormsModule, RouterLink, PageHeader, AddButton, NewUserDialog],
  host: { class: 'page' },
  styles: `
    .alert {
      margin-bottom: var(--space-3);
    }

    .toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-2) var(--space-3);
      margin-bottom: var(--space-3);
    }

    .search {
      flex: 0 1 320px;
      min-width: 12rem;
    }

    .search .input {
      appearance: none;
    }

    .filter {
      flex: 0 0 auto;
      width: auto;
      min-width: 9rem;
    }

    .spacer {
      flex: 1;
    }

    .shown {
      color: var(--muted);
      font-size: var(--text-sm);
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

    .list > .empty .btn {
      margin-left: var(--space-2);
    }

    .table-scroll {
      overflow-x: auto;
    }

    .table td {
      vertical-align: middle;
    }

    .name {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 10rem;
    }

    /* The whole row opens the user; the name stays a link so the keyboard and a new tab reach it. */
    .user-row {
      cursor: pointer;
    }

    .name a {
      color: inherit;
      font-weight: 500;
      text-decoration: none;
      text-underline-offset: 2px;
    }

    .name small,
    .muted {
      color: var(--muted);
      font-size: var(--text-xs);
    }

    .chips,
    .badges {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-1);
    }

    .chips .chip {
      font-size: var(--text-xs);
    }

    .badge.neutral {
      background: var(--surface-2);
      color: var(--text);
    }

    @media (hover: hover) {
      .user-row:hover td {
        background: var(--surface-2);
      }

      .user-row:hover .name a {
        text-decoration: underline;
      }
    }

    /*
     * A phone shows each user as a stacked row: the name and the username with the state on the
     * right, then the role and the services. The contact and the last sign-in are on the user page.
     */
    @media (width <= 767px) {
      .search,
      .filter {
        flex: 1 1 100%;
        min-height: var(--touch-target);
      }

      .table-scroll {
        overflow: visible;
      }

      .table,
      .table tbody,
      .table tr,
      .table td {
        display: block;
      }

      .table thead {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
        white-space: nowrap;
      }

      .table tr {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: var(--space-1) var(--space-3);
        padding: var(--space-3);
        border-bottom: 1px solid var(--line-soft);
      }

      .table tbody tr:last-child {
        border-bottom: 0;
      }

      .table td {
        padding: 0;
        border: 0;
      }

      .c-name {
        grid-column: 1;
        grid-row: 1;
      }

      .name {
        min-width: 0;
      }

      .c-status {
        grid-column: 2;
        grid-row: 1;
        justify-self: end;
      }

      .c-status .badges {
        justify-content: flex-end;
      }

      .c-role {
        grid-column: 1 / -1;
        color: var(--muted);
        font-size: var(--text-sm);
      }

      .c-services {
        grid-column: 1 / -1;
      }

      .c-email,
      .c-phone,
      .c-login {
        display: none;
      }
    }

    @media (768px <= width <= 1023px) {
      .c-phone,
      .c-login {
        display: none;
      }
    }
  `,
  template: `
    <app-page-header title="Usuarios" eyebrow="Administración" [hideEyebrowOnMobile]="true">
      <app-add-button label="Nuevo usuario" (pressed)="dialogOpen.set(true)" />
    </app-page-header>

    @if (error(); as message) {
      <p class="alert" role="alert">{{ message }}</p>
    }

    <div class="toolbar">
      <label class="search">
        <span class="sr-only">Buscar usuarios</span>
        <input
          class="input"
          type="search"
          autocomplete="off"
          enterkeyhint="search"
          placeholder="Buscar por nombre, usuario, correo…"
          [ngModel]="filters().q"
          (ngModelChange)="patch({ q: $event ?? '' })"
        />
      </label>
      <label class="sr-only" for="users-role">Rol</label>
      <select
        id="users-role"
        class="select filter"
        [ngModel]="filters().role ?? ''"
        (ngModelChange)="patch({ role: $event || null })"
      >
        <option value="">Todos los roles</option>
        <option value="admin">{{ roleLabels.admin }}</option>
        <option value="user">{{ roleLabels.user }}</option>
      </select>
      <label class="sr-only" for="users-status">Estado</label>
      <select
        id="users-status"
        class="select filter"
        [ngModel]="filters().status ?? ''"
        (ngModelChange)="patch({ status: $event || null })"
      >
        <option value="">Todos los estados</option>
        @for (option of statusFilters; track option.id) {
          <option [value]="option.id">{{ option.label }}</option>
        }
      </select>
      <label class="sr-only" for="users-service">Servicio</label>
      <select
        id="users-service"
        class="select filter"
        [ngModel]="filters().service ?? ''"
        (ngModelChange)="patch({ service: $event || null })"
      >
        <option value="">Todos los servicios</option>
        @for (service of serviceIds; track service) {
          <option [value]="service">{{ serviceLabels[service] }}</option>
        }
      </select>
      <span class="spacer"></span>
      <span class="shown" aria-live="polite">{{ shown() }}</span>
    </div>

    <section class="list" aria-label="Lista de usuarios" [attr.aria-busy]="loading()">
      @if (loading() && !users().length) {
        <p class="empty" role="status">Cargando usuarios…</p>
      } @else if (visible().length) {
        <div class="table-scroll">
          <table class="table">
            <thead>
              <tr>
                <th scope="col">Nombre</th>
                <th scope="col" class="c-email">Correo</th>
                <th scope="col" class="c-phone">Teléfono</th>
                <th scope="col" class="c-role">Rol</th>
                <th scope="col" class="c-services">Servicios</th>
                <th scope="col" class="c-status">Estado</th>
                <th scope="col" class="c-login">Último acceso</th>
              </tr>
            </thead>
            <tbody>
              @for (user of visible(); track user.id) {
                <tr class="user-row" (click)="openRow($event, user)">
                  <td class="c-name">
                    <span class="name">
                      <a [routerLink]="['/admin/usuarios', user.id]">{{ name(user) }}</a>
                      <small>&#64;{{ user.username }}</small>
                    </span>
                  </td>
                  <td class="c-email">{{ user.email ?? '—' }}</td>
                  <td class="c-phone">{{ user.phone ?? '—' }}</td>
                  <td class="c-role">{{ roleLabels[user.role] }}</td>
                  <td class="c-services">
                    @if (user.role === 'admin') {
                      <span class="muted">Todos</span>
                    } @else {
                      <span class="chips">
                        @for (service of user.services; track service) {
                          <span class="chip">{{ serviceLabels[service] }}</span>
                        }
                      </span>
                    }
                  </td>
                  <td class="c-status">
                    <span class="badges">
                      @for (badge of badges(user); track badge.label) {
                        <span [class]="'badge ' + badge.tone">{{ badge.label }}</span>
                      }
                    </span>
                  </td>
                  <td class="c-login">
                    @if (user.lastLoginAt) {
                      {{ when(user.lastLoginAt) }}
                    } @else {
                      <span class="muted">Nunca</span>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      } @else if (!users().length) {
        <p class="empty">Todavía no hay usuarios.</p>
      } @else {
        <p class="empty">
          Ningún usuario coincide con la búsqueda.
          <button type="button" class="btn sm" (click)="filters.set(noFilters)">
            Quitar filtros
          </button>
        </p>
      }
    </section>

    @if (dialogOpen()) {
      <app-new-user-dialog (created)="onCreated($event)" (closed)="dialogOpen.set(false)" />
    }
  `,
})
export class UsersPage {
  private readonly api = inject(ApiClient);
  /** `?estado=`: opens the table filtered by a state (the admin notice of password requests). */
  readonly estado = input<string>();
  private readonly router = inject(Router);

  protected readonly roleLabels = ROLE_LABELS;
  protected readonly serviceLabels = SERVICE_LABELS;
  protected readonly serviceIds = SERVICE_IDS;
  protected readonly statusFilters = STATUS_FILTERS;
  protected readonly noFilters = NO_FILTERS;
  protected readonly badges = statusBadges;
  protected readonly when = formatDateTime;
  protected readonly name = shownName;

  protected readonly users = signal<AdminUserSummary[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly filters = signal<UserFilters>(NO_FILTERS);
  protected readonly dialogOpen = signal(false);

  /** Sorted and folded once per list: typing in the search only filters. */
  private readonly indexed = computed(() => indexUsers(this.users()));
  protected readonly visible = computed(() => filterUsers(this.indexed(), this.filters()));
  protected readonly shown = computed(() => {
    if (this.loading() && !this.users().length) return '';
    return shownLabel(this.visible().length, this.users().length);
  });

  constructor() {
    this.api.adminUsers().subscribe({
      next: (users) => {
        this.users.set(users);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.error.set(apiErrorMessage(error, 'No se pudieron cargar los usuarios.'));
        this.loading.set(false);
      },
    });
  }

  /**
   * `?estado=` applies its filter every time the address asks for one: the component stays when only
   * the query changes (the notice's link while the table is already on view).
   */
  private readonly applyAddressFilter = effect(() => {
    const status = statusFilterOf(this.estado());
    if (status) untracked(() => this.patch({ status }));
  });

  protected patch(changes: Partial<UserFilters>): void {
    this.filters.update((filters) => ({ ...filters, ...changes }));
  }

  /** The new user shows in the table at once, without reloading it. */
  protected onCreated(user: AdminUserDetail): void {
    this.users.update((users) => [...users.filter(({ id }) => id !== user.id), user]);
  }

  /**
   * A click anywhere on a row opens the user. The name link handles its own clicks (and Ctrl or
   * middle click for a new tab), and a click that ends a text selection is left alone.
   */
  protected openRow(event: MouseEvent, user: AdminUserSummary): void {
    if ((event.target as Element | null)?.closest('a, button, input, select')) return;
    if (document.getSelection()?.toString()) return;
    void this.router.navigate(['/admin/usuarios', user.id]);
  }
}
