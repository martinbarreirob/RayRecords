import { Component, computed, input } from '@angular/core';
import type { CashClose } from '@rayrecords/shared';
import { formatCents, formatSignedCents } from '../../../core/format';
import { movementsNetCents } from './cash-logic';

/** What a period of the till adds up to: the open one (`CurrentCash`) or a close made. */
export type ExpectedCashFigures = Pick<
  CashClose,
  'openingCents' | 'totals' | 'movements' | 'expectedCents' | 'deferredCents'
>;

/**
 * What the drawer should hold, and how: the float it started with, the cash of the sales, what was
 * put in or taken out by hand (when there was some), the cash of the tickets left for the next
 * close (when there were some) and the sum. The card of the open till and a close's detail show it
 * alike.
 */
@Component({
  selector: 'app-cash-expected-sums',
  styles: `
    :host {
      display: block;
    }
  `,
  template: `
    @let f = figures();
    <dl class="sum-list" [attr.aria-label]="label()">
      <div>
        <dt title="Lo que había en la caja al empezar: lo que dejó el cierre anterior">
          Fondo inicial
        </dt>
        <dd>{{ money(f.openingCents) }}</dd>
      </div>
      <div>
        <dt>Efectivo de ventas</dt>
        <dd>{{ money(f.totals.cashCents) }}</dd>
      </div>
      @if (f.movements.count) {
        <div>
          <dt>Entradas y salidas</dt>
          <dd>{{ signed(net()) }}</dd>
        </div>
      }
      @if (f.deferredCents) {
        <div>
          <dt>Tickets al siguiente cierre</dt>
          <dd>{{ signed(f.deferredCents) }}</dd>
        </div>
      }
      <div class="sum">
        <dt>Debería haber en caja</dt>
        <dd>{{ money(f.expectedCents) }}</dd>
      </div>
    </dl>
  `,
})
export class CashExpectedSums {
  readonly figures = input.required<ExpectedCashFigures>();
  /** The name the list is read aloud with, if any. */
  readonly label = input<string | null>(null);

  protected readonly money = formatCents;
  protected readonly signed = formatSignedCents;
  protected readonly net = computed(() => movementsNetCents(this.figures().movements));
}
