import {
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import type { AdminUserDetail } from '@rayrecords/shared';
import type { Subscription } from 'rxjs';
import { ApiClient } from '../../core/api/api-client';
import { apiErrorMessage } from '../../core/api/errors';
import { AuthStore } from '../../core/auth/auth.store';
import { formatDateTime } from '../../core/format';
import { Icon } from '../../core/ui/icon';
import { ROLE_LABELS, initialsOf, shownName } from '../../core/user-name';
import { UserAccessTab } from './user-access-tab';
import { ImpersonateAction } from './impersonate-action';
import { UserActivityTab } from './user-activity-tab';
import { UserProfileTab } from './user-profile-tab';
import { OWN_ACCOUNT, UserSecurityTab } from './user-security-tab';
import { USER_TABS, siblingTab, statusBadges, userTabOf, type UserTab } from './users-logic';

/**
 * The page of one user in the administration. A summary header says who it is (initials, name,
 * @username, role and state, contact and last login) with the reset link at hand; under it four
 * tabs, kept in the address as `?tab=`, each a component of its own that receives the user and
 * hands back the user the server answers after a change: Perfil (contact data, role and services),
 * Acceso (whether the account is active, the forced password change, the internal notes),
 * Seguridad (reset link, temporary password, unlocking, sessions and the deletion) and Actividad
 * (the latest events).
 */
@Component({
  selector: 'app-user-page',
  imports: [
    RouterLink,
    Icon,
    ImpersonateAction,
    UserProfileTab,
    UserAccessTab,
    UserSecurityTab,
    UserActivityTab,
  ],
  host: { class: 'page' },
  styles: `
    @use '../../core/ui/breakpoints' as bp;

    .alert {
      margin: 0;
    }

    .page-alert {
      margin-bottom: var(--space-3);
    }

    /* --- Summary header --- */

    .summary {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto;
      align-items: center;
      gap: var(--space-2) var(--space-4);
      margin-bottom: var(--space-3);
    }

    .avatar {
      display: grid;
      place-items: center;
      width: 56px;
      height: 56px;
      border: 1px solid var(--line);
      border-radius: 50%;
      background: var(--surface-2);
      font-size: var(--text-lg);
      font-weight: 600;
    }

    .who {
      min-width: 0;
    }

    .crumb {
      color: var(--muted);
    }

    .crumb a {
      color: var(--muted);
    }

    .name-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-1) var(--space-3);
    }

    h1 {
      font-size: var(--text-xl);
      overflow-wrap: anywhere;
    }

    .handle {
      color: var(--muted);
      font-size: var(--text-sm);
    }

    .badges {
      display: inline-flex;
      flex-wrap: wrap;
      gap: var(--space-1);
    }

    .meta {
      display: flex;
      flex-wrap: wrap;
      gap: 0 var(--space-2);
      margin: var(--space-1) 0 0;
      color: var(--muted);
      font-size: var(--text-sm);
    }

    .meta > span {
      overflow-wrap: anywhere;
    }

    .meta > span + span::before {
      content: '·';
      margin-right: var(--space-2);
    }

    .head-actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-2);
    }

    .head-reason {
      grid-column: 2 / -1;
    }

    /* --- Tabs --- */

    .tabs {
      display: flex;
      gap: 2px;
      margin-bottom: var(--space-3);
      overflow-x: auto;
      border-bottom: 1px solid var(--line);
      scrollbar-width: none;
    }

    .tab {
      position: relative;
      flex: none;
      min-height: 40px;
      padding: 0 var(--space-3);
      border: 0;
      background: none;
      color: var(--muted);
      font: inherit;
      white-space: nowrap;
      cursor: pointer;
      transition: color 0.2s ease;

      /* Inside a scrolling box an outer ring would be clipped. */
      &:focus-visible {
        outline-offset: -2px;
      }

      &:hover {
        color: var(--text);
      }

      /* A hidden bold copy keeps the width when the tab turns bold. */
      .tab-text {
        display: inline-block;

        &::after {
          content: attr(data-text);
          display: block;
          height: 0;
          overflow: hidden;
          font-weight: 600;
          visibility: hidden;
        }
      }

      &::after {
        content: '';
        position: absolute;
        right: 0;
        bottom: 0;
        left: 0;
        height: 2px;
        background: var(--accent);
        opacity: 0;
        transform: scaleX(0.4);
        transition:
          opacity 0.2s ease,
          transform 0.25s ease;
      }

      &[aria-selected='true'] {
        color: var(--text);

        .tab-text {
          font-weight: 600;
        }

        &::after {
          opacity: 1;
          transform: scaleX(1);
        }
      }
    }

    .hint {
      margin: 0;
      color: var(--muted);
      font-size: var(--text-xs);
    }

    .muted {
      color: var(--muted);
    }

    /* A short window gives the room of the header to the tab. */
    @include bp.short {
      .avatar {
        width: 44px;
        height: 44px;
        font-size: var(--text-base);
      }
    }

    @include bp.below(tablet) {
      .summary {
        grid-template-columns: auto minmax(0, 1fr);
        gap: var(--space-2) var(--space-3);
      }

      .avatar {
        width: 48px;
        height: 48px;
        font-size: var(--text-base);
      }

      .head-actions,
      .head-reason {
        grid-column: 1 / -1;
      }

      .meta {
        flex-direction: column;
      }

      .meta > span + span::before {
        content: none;
      }

      .tab {
        min-height: var(--touch-target);
      }

      .head-actions .btn {
        flex: 1 1 auto;
        min-height: var(--touch-target);
      }
    }
  `,
  template: `
    @if (loadError(); as message) {
      <p class="alert page-alert" role="alert">{{ message }}</p>
    }

    @if (user(); as u) {
      <header class="summary">
        <span class="avatar" aria-hidden="true">{{ initials() }}</span>
        <div class="who">
          <div class="name-row">
            <span class="crumb"><a routerLink="/admin/usuarios">Usuarios</a> /</span>
            <h1>{{ title() }}</h1>
            <span class="handle">&#64;{{ u.username }}</span>
            <span class="badges">
              <span class="badge role-badge" [class.accent]="u.role === 'admin'">{{
                roleLabels[u.role]
              }}</span>
              @for (badge of badges(); track badge.label) {
                <span [class]="'badge ' + badge.tone">{{ badge.label }}</span>
              }
            </span>
          </div>
          <p class="meta">
            @if (u.email) {
              <span>{{ u.email }}</span>
            }
            @if (u.phone) {
              <span>{{ u.phone }}</span>
            }
            <span>Último acceso: {{ u.lastLoginAt ? when(u.lastLoginAt) : 'nunca' }}</span>
          </p>
        </div>
        <div class="head-actions">
          <button
            type="button"
            class="btn head-reset"
            [disabled]="self()"
            (click)="resetFromHeader()"
          >
            <app-icon name="link" />
            Crear enlace para restablecer
          </button>
          <app-impersonate-action [user]="u" />
        </div>
        @if (self()) {
          <p class="hint head-reason">{{ ownAccount }}</p>
        }
      </header>

      <div
        class="tabs"
        role="tablist"
        aria-label="Secciones del usuario"
        (keydown)="onTabKey($event)"
      >
        @for (tab of tabs; track tab.id) {
          <button
            type="button"
            role="tab"
            class="tab"
            [id]="'user-tab-' + tab.id"
            [attr.aria-selected]="selectedTab() === tab.id"
            [attr.aria-controls]="selectedTab() === tab.id ? 'user-panel' : null"
            [attr.tabindex]="selectedTab() === tab.id ? 0 : -1"
            (click)="selectTab(tab.id)"
          >
            <span class="tab-text" [attr.data-text]="tab.label">{{ tab.label }}</span>
          </button>
        }
      </div>

      <div
        id="user-panel"
        role="tabpanel"
        [attr.aria-labelledby]="'user-tab-' + selectedTab()"
        [attr.data-tab]="selectedTab()"
      >
        @switch (selectedTab()) {
          @case ('perfil') {
            <app-user-profile-tab [user]="u" (changed)="onChanged($event)" />
          }
          @case ('acceso') {
            <app-user-access-tab [user]="u" (changed)="onChanged($event)" />
          }
          @case ('seguridad') {
            <app-user-security-tab
              [user]="u"
              [resetRequested]="resetRequested()"
              (resetStarted)="resetRequested.set(false)"
              (changed)="onChanged($event)"
            />
          }
          @case ('actividad') {
            <app-user-activity-tab [userId]="u.id" />
          }
        }
      </div>
    } @else {
      <header class="summary">
        <div class="who">
          <div class="name-row">
            <span class="crumb"><a routerLink="/admin/usuarios">Usuarios</a> /</span>
            <h1>Usuario</h1>
          </div>
        </div>
      </header>
      @if (!loadError()) {
        <p class="muted" role="status">Cargando el usuario…</p>
      }
    }
  `,
})
export class UserPage {
  private readonly api = inject(ApiClient);
  private readonly auth = inject(AuthStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** `:id` from the address. */
  readonly id = input.required<string>();
  /** `?tab=` from the address (perfil, acceso, seguridad or actividad); the profile by default. */
  readonly tab = input<string | undefined>(undefined);

  protected readonly tabs = USER_TABS;
  protected readonly roleLabels = ROLE_LABELS;
  protected readonly ownAccount = OWN_ACCOUNT;
  protected readonly when = formatDateTime;

  /**
   * The tab on view: it follows the address (reload, back and forward) and changes at once on a
   * click, before the navigation that writes it to the address ends.
   */
  protected readonly selectedTab = linkedSignal<UserTab>(() => userTabOf(this.tab()));

  protected readonly user = signal<AdminUserDetail | null>(null);
  protected readonly loadError = signal('');
  /** The header's reset shortcut was pressed: Seguridad creates the link when it shows. */
  protected readonly resetRequested = signal(false);

  protected readonly title = computed(() => {
    const user = this.user();
    return user ? shownName(user) : 'Usuario';
  });
  protected readonly initials = computed(() => initialsOf(this.title()));
  protected readonly self = computed(() => this.user()?.id === this.auth.user()?.id);
  protected readonly badges = computed(() => {
    const user = this.user();
    return user ? statusBadges(user) : [];
  });

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => this.load(id));
    });
    inject(DestroyRef).onDestroy(() => this.loading?.unsubscribe());
  }

  /** The request of the user on view: a newer address cancels it, so a late answer never lands. */
  private loading?: Subscription;

  private load(id: string): void {
    this.loading?.unsubscribe();
    this.user.set(null);
    this.loadError.set('');
    this.resetRequested.set(false);
    this.loading = this.api.adminUser(id).subscribe({
      next: (user) => this.user.set(user),
      error: (error: unknown) =>
        this.loadError.set(apiErrorMessage(error, 'No se pudo cargar el usuario.')),
    });
  }

  /** A tab saved a change: the page shows the user as the server has it now. */
  protected onChanged(user: AdminUserDetail): void {
    this.user.set(user);
    // Editing oneself changes what the shell shows (name, email).
    if (this.self()) this.auth.refresh().subscribe();
  }

  // --- Tabs ------------------------------------------------------------------------------------

  /** Shows a tab and writes it to the address, so a reload or «back» comes back to it. */
  protected selectTab(tab: UserTab): void {
    if (tab === this.selectedTab()) return;
    this.selectedTab.set(tab);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab },
      queryParamsHandling: 'merge',
    });
  }

  /** Arrows move between the tabs (wrapping), Home and End go to the first and the last. */
  protected onTabKey(event: KeyboardEvent): void {
    const current = this.selectedTab();
    const targets: Record<string, UserTab> = {
      ArrowRight: siblingTab(current, 1),
      ArrowLeft: siblingTab(current, -1),
      Home: USER_TABS[0].id,
      End: USER_TABS[USER_TABS.length - 1].id,
    };
    const target = targets[event.key];
    if (!target) return;
    event.preventDefault();
    this.selectTab(target);
    this.host.nativeElement.querySelector<HTMLElement>('#user-tab-' + target)?.focus();
  }

  /** The header's shortcut: the link is created and shown where the other security actions are. */
  protected resetFromHeader(): void {
    this.selectTab('seguridad');
    this.resetRequested.set(true);
  }
}
