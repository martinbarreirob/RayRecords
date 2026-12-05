import { Component, computed, effect, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { exactTicketNumber, ticketNumberLabel } from '@rayrecords/shared';
import { DialogModule } from 'primeng/dialog';

/**
 * Confirms that a ticket is voided: it shows the ticket's number and asks for it to be typed again,
 * so a ticket is never voided by a slip of the finger. It only collects the confirmation: the host
 * voids it and reports back through `saving` and `error`.
 */
@Component({
  selector: 'app-ticket-void-dialog',
  imports: [DialogModule, FormsModule],
  styles: `
    form {
      display: grid;
      gap: var(--space-3);
    }

    p {
      margin: 0;
    }

    .hint {
      color: var(--muted);
      font-size: var(--text-sm);
    }

    .code {
      display: grid;
      justify-items: center;
      gap: var(--space-1);
      padding: var(--space-3);
      border: 1px solid var(--line);
      border-radius: var(--radius-lg);
      background: var(--surface-2);
    }

    .code strong {
      font-size: var(--text-xl);
      letter-spacing: 0.08em;
      font-variant-numeric: tabular-nums;
    }

    .field {
      display: grid;
      gap: var(--space-1);
      color: var(--muted);
    }

    .input {
      font-variant-numeric: tabular-nums;
    }

    .foot {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: flex-end;
      gap: var(--space-2);
      width: 100%;
    }

    .foot .alert {
      flex: 1 1 100%;
      margin: 0;
    }

    @media (width <= 767px) {
      .input {
        min-height: var(--touch-target);
        font-size: max(16px, var(--text-base));
      }

      .foot .btn {
        min-height: var(--touch-target);
      }
    }
  `,
  template: `
    <p-dialog
      header="Anular ticket"
      [visible]="open()"
      (visibleChange)="$event || closed.emit()"
      [modal]="true"
      [draggable]="false"
      [style]="{ width: 'min(420px, 94vw)' }"
    >
      <form id="ticket-void-form" novalidate (submit)="submit($event)">
        <div class="code">
          <span class="muted">Ticket n.º</span>
          <strong>{{ label() }}</strong>
        </div>
        <p class="hint">
          El ticket seguirá en la lista marcado como anulado, pero no contará en el cierre de caja
          ni en los totales. Sus unidades vuelven al stock y, si se pagó con un vale, el vale
          recupera ese importe. Se puede reabrir después.
        </p>
        <label class="field">
          <span>Escribe el número del ticket para confirmarlo</span>
          <input
            id="ticket-void-number"
            class="input"
            type="text"
            name="number"
            inputmode="numeric"
            autocomplete="off"
            spellcheck="false"
            maxlength="12"
            [placeholder]="label()"
            [ngModel]="typed()"
            (ngModelChange)="typed.set($event ?? '')"
          />
        </label>
      </form>

      <ng-template #footer>
        <div class="foot">
          @if (error(); as text) {
            <p class="alert" role="alert">{{ text }}</p>
          }
          <button type="button" class="btn" (click)="closed.emit()">Cancelar</button>
          <button
            type="submit"
            form="ticket-void-form"
            class="btn danger"
            [disabled]="!matches() || saving()"
          >
            {{ saving() ? 'Anulando…' : 'Anular ticket' }}
          </button>
        </div>
      </ng-template>
    </p-dialog>
  `,
})
export class TicketVoidDialog {
  readonly open = input(false);
  /** The number of the ticket to void. */
  readonly number = input.required<number>();
  /** The host is voiding it: the button waits. */
  readonly saving = input(false);
  /** What went wrong when the host voided it. */
  readonly error = input('');

  readonly confirmed = output<number>();
  readonly closed = output<void>();

  protected readonly typed = signal('');
  protected readonly label = computed(() => ticketNumberLabel(this.number()));
  /** "51" and "000051" both name ticket 51. */
  protected readonly matches = computed(() => exactTicketNumber(this.typed()) === this.number());

  constructor() {
    // Every opening starts empty: the number is typed again each time.
    effect(() => {
      if (this.open()) this.typed.set('');
    });
  }

  protected submit(event: Event): void {
    event.preventDefault();
    if (!this.matches() || this.saving()) return;
    this.confirmed.emit(this.number());
  }
}
