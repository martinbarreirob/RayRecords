import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { SERVICE_LABELS, type AccountProfile } from '@rayrecords/shared';
import { ApiClient } from '../../core/api/api-client';
import { apiErrorMessage, takenField } from '../../core/api/errors';
import { AuthStore } from '../../core/auth/auth.store';
import { formatDate, formatDateTime } from '../../core/format';
import { Icon } from '../../core/ui/icon';
import { NoticeService } from '../../core/ui/notice.service';
import { PageHeader } from '../../core/ui/page-header';
import type { IconName } from '../../core/ui/tabler-icons.generated';
import { ROLE_LABELS } from '../../core/user-name';
import {
  contactChanges,
  contactDraftOf,
  hasChanges,
  type ContactDraft,
  type ContactField,
} from './account-logic';
import { AccountSessions } from './account-sessions';
import { ContactForm } from './contact-form';
import { PasswordChangeForm } from './password-change-form';

/** The groups of the left menu. */
export type AccountSection = 'perfil' | 'seguridad' | 'sesiones';

interface MenuEntry {
  id: AccountSection;
  label: string;
  icon: IconName;
}

const SECTIONS: readonly MenuEntry[] = [
  { id: 'perfil', label: 'Perfil', icon: 'user' },
  { id: 'seguridad', label: 'Seguridad', icon: 'shield-lock' },
  { id: 'sesiones', label: 'Sesiones', icon: 'device-desktop' },
];

function isSection(value: string | undefined): value is AccountSection {
  return SECTIONS.some((entry) => entry.id === value);
}

/**
 * «Mi cuenta», for every user: a menu on the left (as in «Formato de ticket») with the profile
 * (contact data, saved with a button), the security (changing the password, rules ticked live) and
 * the open sessions. `?apartado=seguridad` opens a group directly.
 */
@Component({
  selector: 'app-account-page',
  imports: [Icon, PageHeader, ContactForm, PasswordChangeForm, AccountSessions],
  host: { class: 'page' },
  styles: `
    .body {
      display: grid;
      grid-template-columns: 13rem minmax(0, 1fr);
      gap: var(--space-5);
      max-width: 60rem;
    }

    .menu {
      align-self: start;
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
    }

    .menu button {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      padding: var(--space-2) var(--space-3);
      border: 0;
      border-radius: var(--radius-sm);
      background: none;
      color: inherit;
      font: inherit;
      text-align: left;
      cursor: pointer;
    }

    .menu button:hover {
      background: var(--surface-2);
    }

    /* The picked option: its text and its icon grow bolder together. */
    .menu button[aria-current='true'] {
      --icon-stroke: 2.4;
      background: var(--accent-soft);
      color: var(--accent);
      font-weight: 600;
    }

    .panel {
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
      min-width: 0;
    }

    h2 {
      font-size: var(--text-lg);
    }

    .hint {
      margin: 0;
      color: var(--muted);
      font-size: var(--text-sm);
    }

    /* Who the account is: what only an admin can change. */
    .identity {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-3) var(--space-5);
      margin: 0;
    }

    .identity div {
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
    }

    .identity dt {
      color: var(--muted);
      font-size: var(--text-xs);
    }

    .identity dd {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-1);
      margin: 0;
    }

    form {
      display: flex;
      flex-direction: column;
      gap: var(--space-4);
    }

    .alert {
      margin: 0;
    }

    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-2);
    }

    @media (width <= 767px) {
      .body {
        grid-template-columns: minmax(0, 1fr);
        gap: var(--space-4);
      }

      .menu {
        flex-flow: row wrap;
      }

      .menu button {
        min-height: var(--touch-target);
      }

      .actions .btn {
        flex: 1 1 auto;
        min-height: var(--touch-target);
      }
    }
  `,
  template: `
    <app-page-header title="Mi cuenta" [eyebrow]="'@' + username()" />

    <div class="body">
      <nav class="menu" aria-label="Apartados de la cuenta">
        @for (entry of sections; track entry.id) {
          <button
            type="button"
            [attr.aria-current]="section() === entry.id"
            (click)="section.set(entry.id)"
          >
            <app-icon [name]="entry.icon" />
            {{ entry.label }}
          </button>
        }
      </nav>

      <section class="panel" [attr.aria-label]="sectionLabel()">
        @if (loadError(); as message) {
          <p class="alert" role="alert">{{ message }}</p>
        }
        @switch (section()) {
          @case ('perfil') {
            <h2>Perfil</h2>
            @if (profile(); as current) {
              <dl class="identity card">
                <div>
                  <dt>Usuario</dt>
                  <dd>{{ current.username }}</dd>
                </div>
                <div>
                  <dt>Rol</dt>
                  <dd>{{ roleLabels[current.role] }}</dd>
                </div>
                <div>
                  <dt>Servicios</dt>
                  <dd>
                    @for (service of current.services; track service) {
                      <span class="chip">{{ serviceLabels[service] }}</span>
                    }
                  </dd>
                </div>
                <div>
                  <dt>Alta</dt>
                  <dd>{{ date(current.createdAt) }}</dd>
                </div>
              </dl>
              <p class="hint">El usuario, el rol y los servicios los cambia un administrador.</p>
              <form novalidate aria-label="Datos de contacto" (submit)="saveProfile($event)">
                <app-contact-form
                  idPrefix="account"
                  errorId="account-profile-error"
                  [(draft)]="draft"
                  [invalid]="invalid()"
                />
                @if (profileError(); as message) {
                  <p id="account-profile-error" class="alert" role="alert">{{ message }}</p>
                }
                <div class="actions">
                  <button type="submit" class="btn primary" [disabled]="saving() || !dirty()">
                    {{ saving() ? 'Guardando…' : 'Guardar cambios' }}
                  </button>
                  @if (dirty()) {
                    <button type="button" class="btn ghost" (click)="discard()">Descartar</button>
                  }
                </div>
              </form>
            } @else if (!loadError()) {
              <p class="hint" role="status">Cargando tu perfil…</p>
            }
          }
          @case ('seguridad') {
            <h2>Contraseña</h2>
            <p class="hint">
              @if (profile()?.passwordChangedAt; as changedAt) {
                Cambiada por última vez el {{ dateTime(changedAt) }}.
              }
              Al cambiarla se cierran las demás sesiones; esta sigue abierta.
            </p>
            <app-password-change-form
              idPrefix="account-password"
              [username]="username()"
              (changed)="onPasswordChanged()"
            />
          }
          @case ('sesiones') {
            <h2>Sesiones abiertas</h2>
            <app-account-sessions />
          }
        }
      </section>
    </div>
  `,
})
export class AccountPage {
  private readonly api = inject(ApiClient);
  private readonly auth = inject(AuthStore);
  private readonly notices = inject(NoticeService);

  /** `?apartado=` from the address: which group opens first. */
  readonly apartado = input<string>();

  protected readonly sections = SECTIONS;
  protected readonly serviceLabels = SERVICE_LABELS;
  protected readonly section = signal<AccountSection>('perfil');
  protected readonly profile = signal<AccountProfile | null>(null);
  protected readonly draft = signal<ContactDraft>(contactDraftOf(null));
  protected readonly invalid = signal<ContactField | null>(null);
  protected readonly profileError = signal('');
  protected readonly loadError = signal('');
  protected readonly saving = signal(false);
  protected readonly date = formatDate;
  protected readonly dateTime = formatDateTime;

  protected readonly roleLabels = ROLE_LABELS;
  protected readonly username = computed(
    () => this.profile()?.username ?? this.auth.user()?.username ?? '',
  );
  protected readonly sectionLabel = computed(
    () => SECTIONS.find((entry) => entry.id === this.section())!.label,
  );
  /** Whether the form differs from what is saved (a check that fails still counts as a change). */
  protected readonly dirty = computed(() => {
    const result = contactChanges(this.profile(), this.draft());
    return result.error !== undefined || hasChanges(result.changes);
  });

  constructor() {
    effect(() => {
      const wanted = this.apartado();
      untracked(() => {
        if (isSection(wanted)) this.section.set(wanted);
      });
    });
    this.api.profile().subscribe({
      next: (profile) => this.setProfile(profile),
      error: (error: unknown) =>
        this.loadError.set(apiErrorMessage(error, 'No se pudo cargar tu cuenta.')),
    });
  }

  private setProfile(profile: AccountProfile): void {
    this.profile.set(profile);
    this.draft.set(contactDraftOf(profile));
  }

  protected discard(): void {
    this.draft.set(contactDraftOf(this.profile()));
    this.invalid.set(null);
    this.profileError.set('');
  }

  protected saveProfile(event: Event): void {
    event.preventDefault();
    if (this.saving()) return;
    const { changes, error } = contactChanges(this.profile(), this.draft());
    this.invalid.set(error?.field ?? null);
    this.profileError.set(error?.message ?? '');
    if (error || !hasChanges(changes)) return;
    this.saving.set(true);
    this.api.updateProfile(changes).subscribe({
      next: (profile) => {
        this.saving.set(false);
        this.setProfile(profile);
        // The header of the user menu shows the name and the email.
        this.auth.user.update(
          (user) =>
            user && {
              ...user,
              displayName: profile.displayName,
              email: profile.email,
            },
        );
        this.notices.show('Perfil guardado.', 'check');
      },
      error: (error: unknown) => {
        this.saving.set(false);
        if (takenField(error) === 'email') this.invalid.set('email');
        this.profileError.set(apiErrorMessage(error, 'No se pudo guardar el perfil.'));
      },
    });
  }

  protected onPasswordChanged(): void {
    this.notices.show('Contraseña cambiada. Las demás sesiones se han cerrado.', 'check');
    this.profile.update(
      (profile) => profile && { ...profile, passwordChangedAt: new Date().toISOString() },
    );
  }
}
