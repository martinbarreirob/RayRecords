import { Component, computed, input, output } from '@angular/core';
import { salesCents, ticketNumberLabel, type CurrentCash } from '@rayrecords/shared';
import { formatCents, formatSignedCents } from '../../../core/format';
import { Icon } from '../../../core/ui/icon';
import { formatTicketDate } from '../tickets/tickets-logic';
import { movementsNetCents } from './cash-logic';

/**
 * «Ventas de hoy»: what the till holds since the last close. Its head says which tickets and since
 * when; under it, the four figures in one box (cash, card, vouchers and the total), what
 * compensation vouchers paid when there was some (apart: not a sale), what the drawer
 * should hold, and the button that closes the till. It only shows what it is given and says when
 * the close is asked for, so its layout can be swapped without touching the page.
 */
@Component({
  selector: 'app-cash-today-card',
  imports: [Icon],
  styles: `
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

    /* The four figures two by two (the global .stat-strip.grid), each label with its icon. */
    .stat-strip {
      dt {
        display: flex;
        align-items: center;
        gap: 6px;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
      }

      dd {
        white-space: nowrap;
      }
    }

    /* What compensation vouchers paid: under the figures, apart, as it is not a sale. */
    .aside {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: var(--space-3);
      margin: 0;
      padding: 0 var(--space-4);
      color: var(--muted);
      font-size: var(--text-sm);

      dt {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
      }

      dd {
        margin: 0;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
    }

    .close {
      width: 100%;
      min-height: 40px;
      font-size: var(--text-base);
    }

    .skel {
      display: grid;
      gap: var(--space-2);
    }
  `,
  template: `
    <section class="today" aria-labelledby="today-title" [attr.aria-busy]="loading()">
      <header class="head">
        <h2 id="today-title">Ventas de hoy</h2>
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
            @let t = c.totals;
            <dl class="stat-strip grid">
              <div>
                <dt><app-icon name="cash" />Efectivo</dt>
                <dd>{{ money(t.cashCents) }}</dd>
              </div>
              <div>
                <dt><app-icon name="credit-card" />Tarjeta</dt>
                <dd>{{ money(t.cardCents) }}</dd>
              </div>
              <div>
                <dt><app-icon name="gift" />Vales y regalo</dt>
                <dd>{{ money(t.voucherPaidCents) }}</dd>
              </div>
              <div class="total">
                <dt>Total ventas</dt>
                <dd>{{ money(sold()) }}</dd>
              </div>
            </dl>

            @if (t.compensationCents) {
              <dl class="aside" title="Pagado con vales de compensación: no es venta">
                <dt><app-icon name="gift" />Compensaciones (no son ventas)</dt>
                <dd>{{ money(t.compensationCents) }}</dd>
              </dl>
            }

            <dl class="sum-list">
              <div>
                <dt>Fondo</dt>
                <dd>{{ money(c.openingCents) }}</dd>
              </div>
              <div>
                <dt>Efectivo de ventas</dt>
                <dd>{{ money(t.cashCents) }}</dd>
              </div>
              @if (c.movements.count) {
                <div>
                  <dt>Entradas y salidas</dt>
                  <dd>{{ signed(net()) }}</dd>
                </div>
              }
              <div class="sum">
                <dt>Debería haber en caja</dt>
                <dd>{{ money(c.expectedCents) }}</dd>
              </div>
            </dl>

            <button
              type="button"
              class="btn primary close"
              [disabled]="busy()"
              (click)="closeRequested.emit()"
            >
              <app-icon name="lock" />
              Cerrar caja
            </button>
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

  /** Something to close: a ticket or a movement since the last close. */
  protected readonly open = computed(() => {
    const cash = this.cash();
    return !!cash && (cash.totals.tickets > 0 || cash.movements.count > 0);
  });

  protected readonly money = formatCents;
  protected readonly signed = formatSignedCents;

  protected readonly sold = computed(() => {
    const cash = this.cash();
    return cash ? salesCents(cash.totals) : 0;
  });

  protected readonly net = computed(() => {
    const movements = this.cash()?.movements;
    return movements ? movementsNetCents(movements) : 0;
  });

  protected readonly ticketsLine = computed(() => {
    const t = this.cash()?.totals;
    if (!t?.tickets || t.firstNumber === null || t.lastNumber === null) return '';
    if (t.tickets === 1) return `1 ticket, el n.º ${ticketNumberLabel(t.firstNumber)}`;
    return `${t.tickets} tickets, del n.º ${ticketNumberLabel(t.firstNumber)} al n.º ${ticketNumberLabel(t.lastNumber)}`;
  });

  protected readonly sinceLine = computed(() => {
    const last = this.cash()?.lastClose;
    return last
      ? `Desde el cierre n.º ${last.number} · ${formatTicketDate(last.createdAt)}`
      : 'Desde el primer ticket';
  });
}
