import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input, output, signal } from '@angular/core';
import {
  SERVICE_LABELS,
  servicesProblem,
  type AdminUpdateUser,
  type AdminUserDetail,
  type ServiceId,
  type UserRole,
} from '@rayrecords/shared';
import { ApiClient } from '../../core/api/api-client';
import { takenField } from '../../core/api/errors';
import { AuthStore } from '../../core/auth/auth.store';
import { NoticeService } from '../../core/ui/notice.service';
import { ROLE_LABELS } from '../../core/user-name';
import {
  contactChanges,
  contactDraftOf,
  hasChanges,
  type ContactDraft,
  type ContactField,
} from '../account/account-logic';
import { ContactForm } from '../account/contact-form';
import { CardEdit, CardRead, EditCard } from './edit-card';
import { Pending } from './pending';
import { ServiceCards } from './service-cards';
import { addressLines, protectedReason, sameServices } from './users-logic';

/**
 * The Perfil tab of the user page: «Datos de contacto» and «Rol y servicios», each read as text and
 * edited in place. Each card fills its fields from the stored user when it opens, so saving one never
 * touches what is being typed in the other.
 */
@Component({
  selector: 'app-user-profile-tab',
  imports: [NgTemplateOutlet, EditCard, CardRead, CardEdit, ContactForm, ServiceCards],
  styleUrl: './user-tab.scss',
  styles: `
    .address {
      display: flex;
      flex-direction: column;
    }

    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-1);
    }
  `,
  template: `
    <div class="two">
      <app-edit-card
        #contactCard
        heading="Datos de contacto"
        cardId="user-profile"
        name="profile"
        focus="#user-displayName"
        [canSave]="!contact.busy() && profileDirty()"
        [error]="contact.error()"
        (opened)="openProfile()"
        (saved)="saveProfile(contactCard)"
      >
        <ng-template cardEdit>
          <app-contact-form
            idPrefix="user"
            errorId="user-profile-error"
            [(draft)]="draft"
            [invalid]="invalid()"
          />
        </ng-template>
        <ng-template cardRead>
          <dl class="fields profile-fields">
            <div class="wide">
              <dt>Nombre visible</dt>
              <dd [class.empty]="!user().displayName">{{ user().displayName || '—' }}</dd>
            </div>
            <div>
              <dt>Correo electrónico</dt>
              <dd [class.empty]="!user().email">{{ user().email || '—' }}</dd>
            </div>
            <div>
              <dt>Teléfono</dt>
              <dd [class.empty]="!user().phone">{{ user().phone || '—' }}</dd>
            </div>
            <div class="wide">
              <dt>Dirección postal</dt>
              <dd class="address" [class.empty]="!address().length">
                @for (line of address(); track $index) {
                  <span>{{ line }}</span>
                } @empty {
                  —
                }
              </dd>
            </div>
          </dl>
        </ng-template>
      </app-edit-card>

      <app-edit-card
        #accessCard
        heading="Rol y servicios"
        cardId="user-access"
        name="access"
        focus="#user-role button[aria-pressed=true]"
        [canSave]="!access.busy() && accessDirty()"
        [error]="access.error()"
        (opened)="openAccess()"
        (saved)="saveAccess(accessCard)"
      >
        <ng-template cardEdit>
          <div id="user-role" class="segmented" role="group" aria-label="Rol">
            @for (option of roles; track option) {
              <button
                type="button"
                [attr.aria-pressed]="role() === option"
                [disabled]="option === 'user' && user().role === 'admin' && !!guard()"
                (click)="role.set(option)"
              >
                {{ roleLabels[option] }}
              </button>
            }
          </div>
          <app-service-cards
            idPrefix="user-service"
            [admin]="role() === 'admin'"
            [(services)]="services"
            [invalid]="servicesInvalid()"
            [describedBy]="servicesInvalid() ? 'user-access-error' : null"
          />
          <ng-container [ngTemplateOutlet]="demoteReason" />
        </ng-template>
        <ng-template cardRead>
          <dl class="fields access-fields">
            <div class="wide">
              <dt>Rol</dt>
              <dd>{{ roleLabels[user().role] }}</dd>
            </div>
            <div class="wide">
              <dt>Servicios</dt>
              <dd>
                @if (user().role === 'admin') {
                  Todos los servicios y la administración
                } @else {
                  <span class="chips">
                    @for (service of user().services; track service) {
                      <span class="chip">{{ serviceLabels[service] }}</span>
                    } @empty {
                      <span class="muted">Ninguno</span>
                    }
                  </span>
                }
              </dd>
            </div>
          </dl>
          <ng-container [ngTemplateOutlet]="demoteReason" />
        </ng-template>
      </app-edit-card>
    </div>

    <ng-template #demoteReason>
      @if (user().role === 'admin' && guard(); as reason) {
        <p class="hint demote-reason">No se puede quitar el rol de administrador. {{ reason }}</p>
      }
    </ng-template>
  `,
})
export class UserProfileTab {
  private readonly api = inject(ApiClient);
  private readonly auth = inject(AuthStore);
  private readonly notices = inject(NoticeService);

  readonly user = input.required<AdminUserDetail>();
  /** The user as the server has it after a saved change. */
  readonly changed = output<AdminUserDetail>();

  protected readonly roles: readonly UserRole[] = ['user', 'admin'];
  protected readonly roleLabels = ROLE_LABELS;
  protected readonly serviceLabels = SERVICE_LABELS;

  protected readonly contact = new Pending();
  protected readonly access = new Pending();

  protected readonly draft = signal<ContactDraft>(contactDraftOf(null));
  protected readonly invalid = signal<ContactField | null>(null);
  protected readonly role = signal<UserRole>('user');
  protected readonly services = signal<ServiceId[]>([]);

  protected readonly address = computed(() => addressLines(this.user().address));
  /** Why this account cannot be demoted, or `null`. */
  protected readonly guard = computed(() =>
    protectedReason(this.user(), this.auth.user()?.id ?? ''),
  );

  protected readonly profileDirty = computed(() => {
    const result = contactChanges(this.user(), this.draft());
    return result.error !== undefined || hasChanges(result.changes);
  });
  protected readonly accessDirty = computed(() => {
    const user = this.user();
    if (this.role() !== user.role) return true;
    return this.role() === 'user' && !sameServices(this.services(), user.services);
  });
  /** The access card was refused for leaving a user with no service: the cards show it. */
  protected readonly servicesInvalid = computed(
    () => !!this.access.error() && servicesProblem(this.role(), this.services()) !== null,
  );

  protected openProfile(): void {
    this.draft.set(contactDraftOf(this.user()));
    this.invalid.set(null);
    this.contact.error.set('');
  }

  protected openAccess(): void {
    this.role.set(this.user().role);
    this.services.set([...this.user().services]);
    this.access.error.set('');
  }

  protected saveProfile(card: EditCard): void {
    const { changes, error } = contactChanges(this.user(), this.draft());
    this.invalid.set(error?.field ?? null);
    if (error) {
      this.contact.error.set(error.message);
      return;
    }
    if (!hasChanges(changes)) {
      card.close();
      return;
    }
    this.save(this.contact, changes, 'Perfil guardado.', card, (failure) => {
      if (takenField(failure) === 'email') this.invalid.set('email');
    });
  }

  protected saveAccess(card: EditCard): void {
    const role = this.role();
    if (servicesProblem(role, this.services())) {
      this.access.error.set('Marca al menos un servicio.');
      return;
    }
    const changes: AdminUpdateUser = {
      ...(role !== this.user().role && { role }),
      ...(role === 'user' && { services: this.services() }),
    };
    this.save(this.access, changes, 'Rol y servicios guardados.', card);
  }

  private save(
    pending: Pending,
    changes: AdminUpdateUser,
    done: string,
    card: EditCard,
    failed?: (error: unknown) => void,
  ): void {
    pending.run(
      this.api.updateUser(this.user().id, changes),
      'No se pudo guardar.',
      (updated) => {
        this.changed.emit(updated);
        this.notices.show(done, 'check');
        card.close();
      },
      failed,
    );
  }
}
