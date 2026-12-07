import { Component, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { denominationLabel, formatCents } from '../../../core/format';
import { NumericInput } from '../../../core/ui/numeric-input';
import { COINS, NOTES, nextDenomination, quantityFrom, type CountState } from './cash-logic';

/**
 * The drawer note by note and coin by coin: a box per note and coin with what it adds up to, notes
 * on one side and coins on the other. Enter goes to the next one, and from the last one to the
 * element `doneId` names (the button that saves the count). «Contar efectivo» and «Corregir
 * arqueo» both use it.
 */
@Component({
  selector: 'app-cash-count-grid',
  imports: [FormsModule, NumericInput],
  styles: `
    @use '../../../core/ui/breakpoints' as bp;

    .denoms {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: var(--space-2) var(--space-5);
      margin-bottom: var(--space-4);
    }

    .denom-group {
      display: grid;
      align-content: start;
      gap: 6px;
      min-width: 0;
      margin: 0;
      padding: 0;
      border: 0;

      legend {
        margin-bottom: var(--space-2);
        padding: 0;
        color: var(--muted);
        font-size: 11px;
        font-weight: 600;
        letter-spacing: 0.06em;
        text-transform: uppercase;
      }
    }

    .denom {
      display: grid;
      grid-template-columns: 52px 72px minmax(0, 1fr);
      align-items: center;
      gap: var(--space-3);

      .input {
        min-height: 32px;
        padding: 0 var(--space-2);
        text-align: right;
      }
    }

    .num,
    .denom-value {
      font-variant-numeric: tabular-nums;
    }

    .denom-value {
      font-weight: 500;
    }

    .denom-sum {
      text-align: right;

      &.muted {
        color: var(--muted);
        opacity: 0.7;
      }
    }

    @include bp.below(tablet) {
      .denoms {
        grid-template-columns: minmax(0, 1fr);
      }
    }
  `,
  template: `
    <div class="denoms">
      @for (group of groups; track group.label) {
        <fieldset class="denom-group">
          <legend>{{ group.label }}</legend>
          @for (cents of group.values; track cents) {
            <label class="denom">
              <span class="denom-value">{{ denomination(cents) }}</span>
              <input
                class="input num"
                appNumeric="integer"
                inputmode="numeric"
                autocomplete="off"
                [id]="idPrefix() + '-' + cents"
                [attr.aria-label]="'Cantidad de ' + denomination(cents)"
                [ngModel]="counts()[cents] || null"
                (ngModelChange)="setCount(cents, $event)"
                (focus)="select($event)"
                (keydown.enter)="next($event, cents)"
              />
              <span class="denom-sum num" [class.muted]="!counts()[cents]">
                {{ money((counts()[cents] ?? 0) * cents) }}
              </span>
            </label>
          }
        </fieldset>
      }
    </div>
  `,
})
export class CashCountGrid {
  /** How many of each note and coin, edited here. */
  readonly counts = model<CountState>({});
  /** The start of each box's id: «cash-count-500» for the 5 € note. */
  readonly idPrefix = input('cash-count');
  /** Where Enter goes from the last coin. */
  readonly doneId = input('cash-count-save');

  protected readonly money = formatCents;
  protected readonly denomination = denominationLabel;
  protected readonly groups = [
    { label: 'Billetes', values: NOTES },
    { label: 'Monedas', values: COINS },
  ];

  protected setCount(cents: number, value: unknown): void {
    const quantity = quantityFrom(value);
    this.counts.update((counts) => ({ ...counts, [cents]: quantity }));
  }

  /** A quantity box selects what it holds on focus, so typing replaces it. */
  protected select(event: FocusEvent): void {
    (event.target as HTMLInputElement).select();
  }

  /** Enter goes to the next note or coin, and from the last one to `doneId`. */
  protected next(event: Event, cents: number): void {
    event.preventDefault();
    const following = nextDenomination(cents);
    const id = following === null ? this.doneId() : `${this.idPrefix()}-${following}`;
    document.getElementById(id)?.focus();
  }
}
