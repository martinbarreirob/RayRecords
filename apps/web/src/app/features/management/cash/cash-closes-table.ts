import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { salesCents, deferredRefs, voidedLaterRefs, type CashClose } from '@rayrecords/shared';
import { formatCents, formatSignedCents } from '../../../core/format';
import { Icon } from '../../../core/ui/icon';
import { formatTicketDate } from '../tickets/tickets-logic';
import { CashCloseTickets, CloseTicketsCache } from './cash-close-tickets';
import { CashExpectedSums } from './cash-expected-sums';
import { CashSalesFigures } from './cash-sales-figures';
import {
  BALANCE_BADGES,
  BALANCE_LABELS,
  balanceChip,
  balanceOf,
  closesSummary,
  correctionLine,
  revisionLine,
  sinceLine,
  ticketsRangeLine,
} from './cash-logic';

/**
 * The closes made, newest first, as the table of the screen: number, date, tickets, total and
 * whether the count matched. A row opens under it with the close laid out as the card of the open
 * till (which tickets, what was sold, the float and how the cash moved up to what should have been
 * there, then the count, what stayed and what went to the bank), its note, its tickets, what it
 * said before a reopening or a correction, and the buttons that print its Z again and (the last one
 * only) correct its count or reopen it.
 */
@Component({
  selector: 'app-cash-closes-table',
  imports: [NgTemplateOutlet, Icon, CashCloseTickets, CashExpectedSums, CashSalesFigures],
  // The tickets of each close, loaded once while the table lives.
  providers: [CloseTicketsCache],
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

    /* A long difference and «Rev. N» go one under the other rather than widen the table. */
    .c-balance .badge {
      margin-block: 1px;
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

      /* The close as the card of the open till: its tickets, what it sold and the sums. */
      .sheet {
        display: grid;
        gap: var(--space-3);
        padding: var(--space-4);
        border: 1px solid var(--line);
        border-radius: var(--radius-lg);
        background: var(--surface);
      }

      /* The close's tickets and dates on the left, its buttons on the right. */
      .sheet-head {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: var(--space-2) var(--space-3);
      }

      .head-lines {
        min-width: 0;
      }

      .sheet-head p {
        margin: 0;
        color: var(--muted);
        font-size: var(--text-sm);
      }

      /* What should have been there and the count: side by side when there is room. */
      .sums {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
        align-items: start;
        gap: var(--space-3);
      }

      .note {
        margin: 0;
        color: var(--muted);
        font-size: var(--text-sm);
        overflow-wrap: anywhere;
      }

      .history {
        margin: 0;
        padding: 0;
        color: var(--muted);
        font-size: var(--text-xs);
        list-style: none;

        li + li {
          margin-top: 2px;
        }
      }

      .buttons {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: var(--space-2);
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

    /* The chip of the count at the head of the detail: only a phone, whose row has no room for it. */
    .sheet-chips {
      display: none;
    }

    /*
     * A phone: the row keeps the number, the date, the total and the chevron, so the table fits the
     * screen with no sideways scroll; the tickets count and the count's chip go to the detail, whose
     * sides get slimmer and whose sums stack.
     */
    @include bp.below(tablet) {
      .c-tickets,
      .c-balance {
        display: none;
      }

      .table :is(th, td) {
        padding-right: var(--space-2);
        padding-left: var(--space-2);
      }

      .c-when {
        font-size: var(--text-sm);
        white-space: normal;
      }

      .c-chev {
        width: var(--space-6);
      }

      tr.detail-row td {
        padding-bottom: var(--space-3);
      }

      .detail {
        .sheet {
          padding: var(--space-3);
        }

        .sheet-chips {
          display: flex;
          flex-wrap: wrap;
          gap: var(--space-1);
          margin-bottom: var(--space-1);
        }

        .sums {
          grid-template-columns: minmax(0, 1fr);
        }

        /* The buttons take a row of their own, each half of it, with their labels on one line. */
        .buttons {
          flex: 1 1 100%;
        }

        .buttons .btn {
          flex: 1 1 0;
          white-space: nowrap;
        }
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
                <th scope="col" class="c-balance">Arqueo</th>
                <th scope="col" class="c-chev"><span class="sr-only">Detalle</span></th>
              </tr>
            </thead>
            <tbody>
              @for (row of rows(); track row.close.id) {
                @let close = row.close;
                @let isOpen = openNumber() === close.number;
                <!-- The chips of the count: in the row, and at the head of the detail on a phone. -->
                <ng-template #chips>
                  @if (close.reopenedAt) {
                    <span class="badge warning">Reabierto</span>
                  } @else {
                    <span class="badge" [class]="row.badge">{{ row.chip }}</span>
                    @if ((close.revision ?? 1) > 1) {
                      <span
                        class="badge"
                        title="Guardado de nuevo: reabierto o con el arqueo corregido"
                      >
                        Rev. {{ close.revision }}
                      </span>
                    }
                  }
                </ng-template>
                <tr
                  class="close-row"
                  [class.reopened]="!!close.reopenedAt"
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
                  <td class="c-balance"><ng-container [ngTemplateOutlet]="chips" /></td>
                  <td class="c-chev" aria-hidden="true"><app-icon name="chevron-right" /></td>
                </tr>
                @if (isOpen) {
                  <tr class="detail-row">
                    <td colspan="6">
                      <div class="detail">
                        <section class="sheet" [attr.aria-label]="'Cierre n.º ' + close.number">
                          <header class="sheet-head">
                            @if (!close.reopenedAt) {
                              <div class="sheet-chips">
                                <ng-container [ngTemplateOutlet]="chips" />
                              </div>
                            }
                            <div class="head-lines">
                              @if (row.tickets) {
                                <p>{{ row.tickets }}</p>
                              }
                              <p>{{ row.since }}</p>
                              @if (row.correction) {
                                <p>{{ row.correction }}</p>
                              }
                            </div>
                            <div class="buttons">
                              @if (!close.reopenedAt) {
                                <button
                                  type="button"
                                  class="btn"
                                  [title]="'Imprimir otra vez el Z n.º ' + close.number"
                                  (click)="reprint.emit(close)"
                                >
                                  <app-icon name="printer" />
                                  Imprimir Z
                                </button>
                              }
                              @if (reopenable() === close.number) {
                                <button
                                  type="button"
                                  class="btn"
                                  title="Corrige el recuento, lo que se deja en caja y la nota sin reabrirlo"
                                  (click)="recount.emit(close)"
                                >
                                  <app-icon name="coins" />
                                  Corregir arqueo
                                </button>
                              }
                              @if (reopenable() === close.number) {
                                <button
                                  type="button"
                                  class="btn primary"
                                  title="Vuelve a abrir este cierre para corregirlo o añadir tickets"
                                  (click)="reopen.emit(close)"
                                >
                                  <app-icon name="lock-open" />
                                  Reabrir
                                </button>
                              }
                            </div>
                          </header>
                          <app-cash-sales-figures [totals]="close.totals" />
                          <div class="sums">
                            <app-cash-expected-sums
                              [figures]="close"
                              [first]="close.since === null"
                              label="Lo que debía haber en caja"
                            />
                            <dl class="sum-list" aria-label="Arqueo">
                              <div>
                                <dt>Contado</dt>
                                <dd>{{ money(close.countedCents) }}</dd>
                              </div>
                              <div class="diff" [attr.data-balance]="row.balance">
                                <dt>{{ row.balanceLabel }}</dt>
                                <dd>{{ signed(close.differenceCents) }}</dd>
                              </div>
                              <div>
                                <dt>Se dejó en caja</dt>
                                <dd>{{ money(close.keptCents) }}</dd>
                              </div>
                              <div class="sum">
                                <dt>Al banco</dt>
                                <dd>{{ money(close.withdrawnCents) }}</dd>
                              </div>
                            </dl>
                          </div>
                        </section>
                        @if (close.note) {
                          <p class="note">«{{ close.note }}»</p>
                        }
                        @if (close.reopenedAt) {
                          <p class="alert warning" role="status">
                            Reabierto el {{ when(close.reopenedAt) }}
                            @if (close.reopenReason) {
                              («{{ close.reopenReason }}»)
                            }
                            : sus tickets están abiertos en «Ventas de hoy». Al cerrar la caja se
                            guarda otra vez como el n.º {{ close.number }}.
                          </p>
                        } @else {
                          <app-cash-close-tickets [close]="close" />
                          @if (deferredLabel(close); as deferred) {
                            <p class="note">
                              Pasaron al siguiente cierre:
                              {{ deferred }} ({{ money(close.deferredCents ?? 0) }}
                              en efectivo, que se quedó en la caja).
                            </p>
                          }
                          @if (row.voidedLater) {
                            <p class="note voided-later">
                              Anulados después del cierre: {{ row.voidedLater }}. Las cifras del
                              cierre siguen como se contaron.
                            </p>
                          }
                        }
                        @if (close.revisions?.length) {
                          <ul class="history" aria-label="Versiones anteriores">
                            @for (old of close.revisions; track old.revision) {
                              <li>{{ revisionLine(old, money) }}</li>
                            }
                          </ul>
                        }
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
  /**
   * The close that can be reopened or have its count corrected (the last one, unless the till is
   * reopened already).
   */
  readonly reopenable = input<number | null>(null);
  readonly more = output<void>();
  readonly reprint = output<CashClose>();
  readonly reopen = output<CashClose>();
  /** «Corregir arqueo» on the last close. */
  readonly recount = output<CashClose>();

  protected readonly money = formatCents;
  protected readonly signed = formatSignedCents;
  protected readonly revisionLine = revisionLine;
  protected readonly when = (iso: string) => formatTicketDate(iso);
  protected readonly deferredLabel = deferredRefs;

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

/**
 * A close as its row and its detail show it: date, total, the chip of the count, and which tickets
 * and since when.
 */
function closeRow(close: CashClose) {
  const balance = balanceOf(close.differenceCents);
  return {
    close,
    date: formatTicketDate(close.createdAt),
    total: formatCents(salesCents(close.totals)),
    chip: balanceChip(close.differenceCents, formatCents),
    badge: BALANCE_BADGES[balance],
    balance,
    balanceLabel: BALANCE_LABELS[balance],
    tickets: ticketsRangeLine(close.totals),
    correction: correctionLine(close),
    /** «n.º 000124 (−18,90 €, Prueba)»: its tickets voided after it; empty with none. */
    voidedLater: voidedLaterRefs(close, formatCents),
    since: sinceLine(
      close.since && close.number > 1 ? { number: close.number - 1, createdAt: close.since } : null,
    ),
  };
}
