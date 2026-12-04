import { Component, computed, input } from '@angular/core';
import { closeFigures } from '@rayrecords/shared';
import { formatCents, formatSignedCents } from '../../../core/format';
import { BALANCE_LABELS, balanceOf } from './cash-logic';

/**
 * «Contado / Esperado / Falta»: what was counted against what the drawer should hold, closed by the
 * difference in its colour. The count and the close show it alike; each one adds its own words
 * next to a label (`[countedNote]`: «Volver a contar»; `[expectedNote]`: how it is worked out).
 */
@Component({
  selector: 'app-cash-balance',
  styles: `
    :host {
      display: block;
    }

    .diff[data-balance='exact'] :is(dt, dd) {
      color: var(--success);
    }

    .diff[data-balance='over'] :is(dt, dd) {
      color: var(--warning);
    }

    .diff[data-balance='short'] :is(dt, dd) {
      color: var(--danger);
    }
  `,
  template: `
    <dl class="sum-list" aria-live="polite">
      <div>
        <dt>Contado <ng-content select="[countedNote]" /></dt>
        <dd>{{ money(counted()) }}</dd>
      </div>
      <div>
        <dt>Esperado <ng-content select="[expectedNote]" /></dt>
        <dd>{{ money(expected()) }}</dd>
      </div>
      <div class="sum diff" [attr.data-balance]="balance()">
        <dt>{{ labels[balance()] }}</dt>
        <dd>{{ signed(difference()) }}</dd>
      </div>
    </dl>
  `,
})
export class CashBalance {
  /** What the drawer should hold. */
  readonly expected = input.required<number>();
  /** What was counted in it. */
  readonly counted = input.required<number>();

  protected readonly money = formatCents;
  protected readonly signed = formatSignedCents;
  protected readonly labels = BALANCE_LABELS;

  protected readonly difference = computed(
    () =>
      closeFigures({ expectedCents: this.expected(), countedCents: this.counted(), keptCents: 0 })
        .differenceCents,
  );
  protected readonly balance = computed(() => balanceOf(this.difference()));
}
