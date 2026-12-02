import {
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  DEFAULT_TIME_ZONE,
  ticketNumberLabel,
  voucherState,
  type Voucher,
} from '@rayrecords/shared';
import { DialogModule } from 'primeng/dialog';
import { ApiClient } from '../../../core/api/api-client';
import { apiErrorMessage } from '../../../core/api/errors';
import { formatCents } from '../../../core/format';

/** A voucher chosen to pay with, and whether the cashier took it past its date. */
export interface AppliedVoucher {
  code: string;
  balanceCents: number;
  acceptExpired: boolean;
}

const DAY = new Intl.DateTimeFormat('es-ES', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: DEFAULT_TIME_ZONE,
});

/**
 * Looks a voucher up by its code and shows its balance and expiry before it pays. A spent one
 * cannot be used; an expired one only if the cashier ticks that they accept it (their decision,
 * like an exchange past its period). It only collects: Ventas applies it to the cart.
 */
@Component({
  selector: 'app-voucher-dialog',
  imports: [DialogModule, FormsModule],
  styles: `
    form {
      display: flex;
      gap: var(--space-2);
    }

    form .input {
      flex: 1;
      min-width: 0;
    }

    .found {
      display: grid;
      gap: var(--space-2);
      margin-top: var(--space-4);
    }

    .balance {
      font-size: var(--text-xl);
      font-weight: 600;
    }

    .found p {
      margin: 0;
    }

    .accept {
      display: flex;
      align-items: center;
      gap: var(--space-2);
      cursor: pointer;
    }

    .alert {
      margin: var(--space-3) 0 0;
    }

    .foot {
      display: flex;
      justify-content: flex-end;
      gap: var(--space-2);
      width: 100%;
    }
  `,
  template: `
    <p-dialog
      header="Pagar con vale"
      [visible]="open()"
      (visibleChange)="$event || closed.emit()"
      [modal]="true"
      [draggable]="false"
      [style]="{ width: 'min(440px, 94vw)' }"
      [breakpoints]="{ '767px': '100vw' }"
    >
      <form novalidate (submit)="search($event)">
        <input
          id="voucher-code"
          class="input"
          name="code"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          aria-label="Código del vale"
          placeholder="Código del vale (VL-…)"
          [ngModel]="code()"
          (ngModelChange)="code.set($event)"
        />
        <button type="submit" class="btn primary" [disabled]="searching()">
          {{ searching() ? 'Buscando…' : 'Buscar' }}
        </button>
      </form>

      @if (error(); as message) {
        <p class="alert" role="alert">{{ message }}</p>
      }

      @if (voucher(); as found) {
        <div class="found">
          <p class="muted">
            Vale {{ found.code }} · emitido con el ticket n.º
            {{ numberLabel(found.issuedBy.number) }}
          </p>
          <p class="balance num">Saldo: {{ money(found.balanceCents) }}</p>
          <p class="muted">
            @if (found.expiresAt) {
              Válido hasta el {{ day(found.expiresAt) }}
            } @else {
              Sin caducidad
            }
          </p>
          @switch (state()) {
            @case ('spent') {
              <p class="alert" role="status">Este vale ya está gastado.</p>
            }
            @case ('expired') {
              <p class="alert warning" role="status">
                Este vale caducó el {{ day(found.expiresAt!) }}. Puedes aceptarlo si es un caso
                especial.
              </p>
              <label class="accept">
                <input
                  type="checkbox"
                  [checked]="acceptExpired()"
                  (change)="acceptExpired.set($any($event.target).checked)"
                />
                Aceptar el vale caducado
              </label>
            }
          }
        </div>
      }

      <ng-template #footer>
        <div class="foot">
          <button type="button" class="btn" (click)="closed.emit()">Cancelar</button>
          <button type="button" class="btn primary" [disabled]="!usable()" (click)="confirm()">
            Aplicar vale
          </button>
        </div>
      </ng-template>
    </p-dialog>
  `,
})
export class VoucherDialog {
  private readonly api = inject(ApiClient);

  readonly open = input(false);
  readonly confirmed = output<AppliedVoucher>();
  readonly closed = output<void>();

  protected readonly money = formatCents;
  protected readonly numberLabel = ticketNumberLabel;
  protected readonly code = signal('');
  protected readonly searching = signal(false);
  protected readonly error = signal('');
  protected readonly voucher = signal<Voucher | null>(null);
  protected readonly acceptExpired = signal(false);

  protected readonly state = computed(() => {
    const voucher = this.voucher();
    return voucher ? voucherState(voucher, Date.now()) : null;
  });
  protected readonly usable = computed(
    () => this.state() === 'ok' || (this.state() === 'expired' && this.acceptExpired()),
  );

  constructor() {
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.code.set('');
        this.error.set('');
        this.voucher.set(null);
        this.acceptExpired.set(false);
        setTimeout(() => document.getElementById('voucher-code')?.focus());
      });
    });
  }

  protected day(iso: string): string {
    return DAY.format(new Date(iso));
  }

  protected search(event: Event): void {
    event.preventDefault();
    const code = this.code().trim();
    if (this.searching()) return;
    if (!code) {
      this.error.set('Escribe el código del vale.');
      return;
    }
    this.error.set('');
    this.voucher.set(null);
    this.acceptExpired.set(false);
    this.searching.set(true);
    this.api.voucher(code).subscribe({
      next: (voucher) => {
        this.searching.set(false);
        this.voucher.set(voucher);
      },
      error: (error: unknown) => {
        this.searching.set(false);
        this.error.set(apiErrorMessage(error));
      },
    });
  }

  protected confirm(): void {
    const voucher = this.voucher();
    if (!voucher || !this.usable()) return;
    this.confirmed.emit({
      code: voucher.code,
      balanceCents: voucher.balanceCents,
      acceptExpired: this.state() === 'expired',
    });
  }
}
