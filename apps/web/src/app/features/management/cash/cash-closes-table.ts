import { Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { salesCents, type CashClose } from '@rayrecords/shared';
import { formatCents, formatSignedCents } from '../../../core/format';
import { Icon } from '../../../core/ui/icon';
import { formatTicketDate } from '../tickets/tickets-logic';
import {
  BALANCE_BADGES,
  balanceChip,
  balanceOf,
  closesSummary,
  movementsNetCents,
} from './cash-logic';

/**
 * The closes made, newest first, as the table of the screen: number, date, tickets, total and
 * whether the count matched. A row opens under it with how it was paid, what stayed in the drawer
 * and what went to the bank, its note, and the button that prints its Z again.
 */
@Component({
  selector: 'app-cash-closes-table',
  imports: [Icon],
  styles: `
    @use '../../../core/ui/breakpoints' as bp;

    :host {
      display: block;
      min-width: 0;
    }

    .list {
      overflow: hidden;
      border: 1px solid var(--line);
      border-radius: var(--radius-lg);
      background: var(--surface);
    }

    .scroll {
      overflow-x: auto;
    }

    th {
      height: 36px;
      white-space: nowrap;
    }

    /* Not «row»: that global utility is a flex box and would break the table row apart. */
    tr.close-row {
      cursor: pointer;
    }

    .c-when {
      color: var(--muted);
      white-space: nowrap;
    }

    .c-total {
      font-weight: 500;
      white-space: nowrap;
    }

    .c-chev {
      width: 44px;
      color: var(--muted);
      text-align: right;

      app-icon {
        display: inline-block;
        transition: transform 0.15s;
      }
    }

    tr.close-row.is-open {
      td {
        border-bottom-color: transparent;
        background: var(--row-hover);
      }

      .c-chev app-icon {
        transform: rotate(90deg);
      }
    }

    /* The close just made, until it is opened. */
    tr.close-row.fresh td {
      background: var(--success-soft);
    }

    tr.detail-row td {
      padding-top: 0;
      padding-bottom: var(--space-4);
      background: var(--row-hover);
    }

    /* The detail keeps its own background on hover: it is not a row to pick. */
    .table tbody tr.detail-row:hover td {
      background: var(--row-hover);
    }

    .detail {
      display: grid;
      gap: var(--space-3);

      .stat-strip {
        background: var(--surface);
      }

      .note {
        margin: 0;
        color: var(--muted);
        font-size: var(--text-sm);
        overflow-wrap: anywhere;
      }

      .acts {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-2);
        color: var(--muted);
        font-size: var(--text-sm);
      }
    }

    .foot {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-2);
      min-height: 28px;
      margin-top: var(--space-2);
      color: var(--muted);
      font-size: var(--text-sm);
    }

    .none {
      margin: 0;
      padding: var(--space-6) var(--space-4);
      color: var(--muted);
      font-size: var(--text-sm);
      text-align: center;
    }

    @media (prefers-reduced-motion: reduce) {
      .c-chev app-icon {
        transition: none;
      }
    }

    /* A phone: the tickets count goes (the figures of the detail wrap two by two). */
    @include bp.below(tablet) {
      .c-tickets {
        display: none;
      }
    }
  `,
  template: `
    <section class="list" aria-label="Cierres realizados" [attr.aria-busy]="loading()">
      @if (closes().length) {
        <div class="scroll">
          <table class="table">
            <thead>
              <tr>
                <th scope="col">N.º</th>
                <th scope="col">Fecha</th>
                <th scope="col" class="num c-tickets">Tickets</th>
                <th scope="col" class="num">Total</th>
                <th scope="col">Arqueo</th>
                <th scope="col" class="c-chev"><span class="sr-only">Detalle</span></th>
              </tr>
            </thead>
            <tbody>
              @for (row of rows(); track row.close.id) {
                @let close = row.close;
                @let isOpen = openNumber() === close.number;
                <tr
                  class="close-row"
                  [class.is-open]="isOpen"
                  [class.fresh]="fresh() === close.number && !isOpen"
                  (click)="toggle(close.number)"
                >
                  <td>
                    <button
                      type="button"
                      class="row-key"
                      [attr.aria-expanded]="isOpen"
                      [attr.aria-label]="'Cierre n.º ' + close.number + ': ver el detalle'"
                      (click)="$event.stopPropagation(); toggle(close.number)"
                    >
                      #{{ close.number }}
                    </button>
                  </td>
                  <td class="c-when">{{ row.date }}</td>
                  <td class="num c-tickets">{{ close.totals.tickets }}</td>
                  <td class="num c-total">{{ row.total }}</td>
                  <td>
                    <span class="badge" [class]="row.badge">
                      {{ row.chip }}
                    </span>
                  </td>
                  <td class="c-chev" aria-hidden="true"><app-icon name="chevron-right" /></td>
                </tr>
                @if (isOpen) {
                  <tr class="detail-row">
                    <td colspan="6">
                      <div class="detail">
                        <dl class="stat-strip wrap-phone">
                          <div>
                            <dt>Efectivo</dt>
                            <dd>{{ money(close.totals.cashCents) }}</dd>
                          </div>
                          <div>
                            <dt>Tarjeta</dt>
                            <dd>{{ money(close.totals.cardCents) }}</dd>
                          </div>
                          <div>
                            <dt>Se dejó en caja</dt>
                            <dd>{{ money(close.keptCents) }}</dd>
                          </div>
                          <div>
                            <dt>Al banco</dt>
                            <dd>{{ money(close.withdrawnCents) }}</dd>
                          </div>
                        </dl>
                        @if (close.note) {
                          <p class="note">«{{ close.note }}»</p>
                        }
                        <div class="acts">
                          <span>{{ row.extras }}</span>
                          <button
                            type="button"
                            class="btn sm"
                            [title]="'Imprimir otra vez el Z n.º ' + close.number"
                            (click)="reprint.emit(close)"
                          >
                            <app-icon name="printer" />
                            Z
                          </button>
                        </div>
                      </div>
                    </td>
                  </tr>
                }
              }
            </tbody>
          </table>
        </div>
      } @else if (!loading()) {
        <p class="none">Todavía no hay cierres. El primero recoge todos los tickets hechos.</p>
      }
    </section>
    @if (closes().length) {
      <div class="foot">
        <span class="num">{{ summary() }}</span>
        @if (hasMore()) {
          <button
            type="button"
            class="btn ghost sm"
            [disabled]="loadingMore()"
            (click)="more.emit()"
          >
            {{ loadingMore() ? 'Cargando…' : 'Ver más' }}
          </button>
        }
      </div>
    }
  `,
})
export class CashClosesTable {
  readonly closes = input<CashClose[]>([]);
  readonly loading = input(false);
  readonly hasMore = input(false);
  readonly loadingMore = input(false);
  /** The close just made: tinted, and opened once. */
  readonly fresh = input<number | null>(null);
  readonly more = output<void>();
  readonly reprint = output<CashClose>();

  protected readonly money = formatCents;

  protected readonly openNumber = signal<number | null>(null);
  protected readonly summary = computed(() => closesSummary(this.closes(), formatCents));
  /** What each row shows, worked out once per list instead of on every check. */
  protected readonly rows = computed(() => this.closes().map(closeRow));

  constructor() {
    effect(() => {
      const fresh = this.fresh();
      if (fresh !== null) untracked(() => this.openNumber.set(fresh));
    });
  }

  protected toggle(number: number): void {
    this.openNumber.update((open) => (open === number ? null : number));
  }
}

/** A close as its row shows it: date, total, the chip of the count and what the detail adds. */
function closeRow(close: CashClose) {
  return {
    close,
    date: formatTicketDate(close.createdAt),
    total: formatCents(salesCents(close.totals)),
    chip: balanceChip(close.differenceCents, formatCents),
    badge: BALANCE_BADGES[balanceOf(close.differenceCents)],
    extras: closeExtras(close),
  };
}

/**
 * What the four figures leave out: the vouchers, the compensations (not sales) and the cash moved
 * by hand, when there were any.
 */
function closeExtras(close: CashClose): string {
  const parts: string[] = [];
  if (close.totals.voucherPaidCents) {
    parts.push(`Vales y regalo ${formatCents(close.totals.voucherPaidCents)}`);
  }
  if (close.totals.compensationCents) {
    parts.push(`Compensaciones ${formatCents(close.totals.compensationCents)}`);
  }
  if (close.movements.count) {
    parts.push(`Entradas y salidas ${formatSignedCents(movementsNetCents(close.movements))}`);
  }
  return parts.join(' · ');
}
