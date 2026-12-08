import { Component, computed, input, output } from '@angular/core';
import type { CurrentCash } from '@rayrecords/shared';
import { formatCents } from '../../../core/format';
import { Icon } from '../../../core/ui/icon';
import { CashExpectedSums } from './cash-expected-sums';
import { sinceLine, ticketsRangeLine } from './cash-logic';
import { CashSalesFigures } from './cash-sales-figures';

/**
 * «Ventas de hoy»: what the till holds since the last close. Its head says which tickets and since
 * when; under it, the four figures in one box (cash, card, vouchers and the total), what
 * compensation vouchers paid when there was some (apart: not a sale), what the drawer
 * should hold, and the button that closes the till. It only shows what it is given and says when
 * the close is asked for, so its layout can be swapped without touching the page.
 */
@Component({
  selector: 'app-cash-today-card',
  imports: [Icon, CashSalesFigures, CashExpectedSums],
  styles: `
    @use '../../../core/ui/breakpoints' as bp;

    :host {
      display: block;
      min-width: 0;
    }

    .today {
      border: 1px solid var(--line);
      border-radius: var(--radius-lg);
      background: var(--surface);
    }

    .head {
      display: grid;
      gap: 2px;
      padding: var(--space-4) var(--space-4) var(--space-3);
      border-bottom: 1px solid var(--line-soft);

      h2 {
        margin: 0;
        font-size: var(--text-lg);
        font-weight: 600;
      }

      p {
        margin: 0;
        color: var(--muted);
        font-size: var(--text-sm);
      }
    }

    .body {
      display: grid;
      gap: var(--space-3);
      padding: var(--space-4);
    }

    /* Taller than a desktop control, and never under the touch target on a phone. */
    .close {
      width: 100%;
      min-height: max(40px, var(--control-height));
      font-size: var(--text-base);
    }

    .skel {
      display: grid;
      gap: var(--space-2);
    }

    /* A phone: the card takes the width of the screen with slimmer sides, for the figures. */
    @include bp.below(tablet) {
      .head {
        padding: var(--space-3) var(--space-3) var(--space-2);
      }

      .body {
        padding: var(--space-3);
      }
    }
  `,
  template: `
    <section class="today" aria-labelledby="today-title" [attr.aria-busy]="loading()">
      <header class="head">
        <h2 id="today-title">
          {{
            cash()?.reopened
              ? 'Cierre n.º ' + cash()!.reopened!.number + ' reabierto'
              : 'Ventas de hoy'
          }}
        </h2>
        @if (cash(); as c) {
          @if (c.totals.tickets) {
            <p>{{ ticketsLine() }}</p>
          }
          <p>{{ sinceLine() }}</p>
        }
      </header>

      <div class="body">
        @if (cash(); as c) {
          @if (open()) {
            <app-cash-sales-figures [totals]="c.totals" />

            <app-cash-expected-sums [figures]="c" [first]="!c.lastClose" />

            <button
              type="button"
              class="btn primary close"
              [disabled]="busy()"
              (click)="closeRequested.emit()"
            >
              <app-icon name="lock" />
              {{ c.reopened ? 'Volver a cerrar' : 'Cerrar caja' }}
            </button>
            @if (c.reopened) {
              <button
                type="button"
                class="btn close"
                [disabled]="busy()"
                (click)="undoReopenRequested.emit()"
              >
                Deshacer reapertura
              </button>
            }
          } @else {
            <p class="empty">
              Ningún ticket desde el último cierre. En caja quedan
              {{ money(c.openingCents) }} de fondo.
            </p>
          }
        } @else if (loading()) {
          <p class="sr-only" role="status">Cargando la caja…</p>
          <div class="skel" aria-hidden="true">
            @for (width of [60, 90, 75]; track $index) {
              <span class="skeleton line" [style.width.%]="width"></span>
            }
          </div>
        }
      </div>
    </section>
  `,
})
export class CashTodayCard {
  readonly cash = input<CurrentCash | null>(null);
  readonly loading = input(false);
  /** A close is on its way: the button waits. */
  readonly busy = input(false);
  readonly closeRequested = output<void>();
  /** «Deshacer reapertura»: the reopened close is to go back to how it was. */
  readonly undoReopenRequested = output<void>();

  /** Something to close: a ticket or a movement since the last close. */
  protected readonly open = computed(() => {
    const cash = this.cash();
    return !!cash && (cash.totals.tickets > 0 || cash.movements.count > 0 || !!cash.reopened);
  });

  protected readonly money = formatCents;

  protected readonly ticketsLine = computed(() => {
    const totals = this.cash()?.totals;
    return totals ? ticketsRangeLine(totals) : '';
  });

  protected readonly sinceLine = computed(() => sinceLine(this.cash()?.lastClose ?? null));
}
