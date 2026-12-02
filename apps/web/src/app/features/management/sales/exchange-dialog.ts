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
import { ticketNumberLabel, unitsLeft, type Ticket } from '@rayrecords/shared';
import { DialogModule } from 'primeng/dialog';
import { ApiClient } from '../../../core/api/api-client';
import { apiErrorMessage } from '../../../core/api/errors';
import { BusinessStore } from '../../../core/business/business.store';
import { formatCents } from '../../../core/format';
import {
  isPastPeriod,
  parseLookup,
  returnedCents,
  ticketAgeDays,
  type ExchangeDraft,
  type ReturnPick,
} from './exchange-logic';

/** What is chosen of one line: how many units come back and whether they go on the shelf again. */
interface ReturnChoice {
  quantity: number;
  restock: boolean;
}

/**
 * The first step of an exchange: find the ticket the customer comes with (by its number or by the
 * code of a gift ticket), choose which of its lines and how many units are given back, and say
 * whether each goes back to the stock (not if it is defective). It only collects: Ventas keeps the
 * returns in the cart, takes them off the price of the new products and sends them with the sale.
 * Past the exchange period it warns but lets the cashier go on.
 */
@Component({
  selector: 'app-exchange-dialog',
  imports: [DialogModule, FormsModule],
  styles: `
    form.search {
      display: flex;
      gap: var(--space-2);
    }

    form.search .input {
      flex: 1;
      min-width: 0;
    }

    .found {
      display: grid;
      gap: var(--space-3);
      margin-top: var(--space-4);
    }

    .found header {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: var(--space-2);
    }

    .found h3 {
      margin: 0;
      font-size: var(--text-base);
    }

    ul {
      display: grid;
      gap: var(--space-2);
      margin: 0;
      padding: 0;
      list-style: none;
    }

    li {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto;
      gap: var(--space-1) var(--space-3);
      align-items: center;
      padding: var(--space-2) var(--space-3);
      border: 1px solid var(--line);
      border-radius: var(--radius-md);
    }

    li.done {
      opacity: 0.6;
    }

    .name {
      min-width: 0;
      overflow-wrap: anywhere;
    }

    .options {
      grid-column: 2 / -1;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-3);
      color: var(--muted);
      font-size: var(--text-sm);
    }

    .options label {
      display: inline-flex;
      align-items: center;
      gap: var(--space-1);
      cursor: pointer;
    }

    .qty {
      width: 4.5rem;
    }

    .alert {
      margin: var(--space-3) 0 0;
    }

    .foot {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: flex-end;
      gap: var(--space-2);
      width: 100%;
    }

    .foot .sum {
      margin-right: auto;
    }
  `,
  template: `
    <p-dialog
      header="Cambio"
      [visible]="open()"
      (visibleChange)="$event || closed.emit()"
      [modal]="true"
      [draggable]="false"
      [style]="{ width: 'min(560px, 94vw)' }"
      [breakpoints]="{ '767px': '100vw' }"
    >
      <form class="search" novalidate (submit)="search($event)">
        <input
          id="exchange-query"
          class="input"
          name="query"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          aria-label="Número de ticket o código de regalo"
          placeholder="N.º de ticket o código de regalo (RG-…)"
          [ngModel]="query()"
          (ngModelChange)="query.set($event)"
        />
        <button type="submit" class="btn primary" [disabled]="searching()">
          {{ searching() ? 'Buscando…' : 'Buscar' }}
        </button>
      </form>

      @if (error(); as message) {
        <p class="alert" role="alert">{{ message }}</p>
      }

      @if (ticket(); as found) {
        <div class="found">
          <header>
            <h3>Ticket n.º {{ numberLabel(found.number) }}</h3>
            <span class="muted">
              hace {{ age() }} {{ age() === 1 ? 'día' : 'días' }}
              @if (found.giftCode) {
                · regalo {{ found.giftCode }}
              }
            </span>
          </header>
          @if (late()) {
            <p class="alert warning" role="status">
              Han pasado {{ age() }} días y el plazo de cambio es de {{ periodDays() }}. Puedes
              continuar si es un caso especial.
            </p>
          }
          <ul>
            @for (line of found.lines; track line.productId) {
              @let left = unitsLeft(line);
              @let pick = picks()[line.productId];
              <li [class.done]="left === 0">
                <input
                  type="checkbox"
                  [attr.aria-label]="'Devolver ' + line.name"
                  [disabled]="left === 0"
                  [checked]="!!pick"
                  (change)="toggle(line.productId, $any($event.target).checked)"
                />
                <span class="name">
                  {{ line.name }}
                  <span class="muted">
                    · {{ money(line.unitPriceCents) }}
                    @if (left === 0) {
                      · ya devuelto
                    } @else {
                      · quedan {{ left }}
                    }
                  </span>
                </span>
                @if (pick) {
                  <input
                    class="input qty num"
                    type="number"
                    min="1"
                    [max]="left"
                    inputmode="numeric"
                    [attr.aria-label]="'Unidades de ' + line.name + ' a devolver'"
                    [ngModel]="pick.quantity"
                    (ngModelChange)="setQuantity(line.productId, $event, left)"
                  />
                  <span class="options">
                    <label>
                      <input
                        type="checkbox"
                        [checked]="pick.restock"
                        (change)="setRestock(line.productId, $any($event.target).checked)"
                      />
                      Reponer al stock
                    </label>
                    @if (!pick.restock) {
                      <span>Defectuoso: no vuelve a la tienda</span>
                    }
                  </span>
                }
              </li>
            }
          </ul>
        </div>
      }

      <ng-template #footer>
        <div class="foot">
          @if (chosen().length) {
            <span class="sum">Devuelto: {{ money(total()) }}</span>
          }
          <button type="button" class="btn" (click)="closed.emit()">Cancelar</button>
          <button
            type="button"
            class="btn primary"
            [disabled]="!chosen().length"
            (click)="confirm()"
          >
            Añadir al cambio
          </button>
        </div>
      </ng-template>
    </p-dialog>
  `,
})
export class ExchangeDialog {
  private readonly api = inject(ApiClient);
  private readonly business = inject(BusinessStore);

  readonly open = input(false);
  readonly confirmed = output<ExchangeDraft>();
  readonly closed = output<void>();

  protected readonly money = formatCents;
  protected readonly unitsLeft = unitsLeft;
  protected readonly numberLabel = ticketNumberLabel;
  protected readonly query = signal('');
  protected readonly searching = signal(false);
  protected readonly error = signal('');
  protected readonly ticket = signal<Ticket | null>(null);
  protected readonly picks = signal<Record<string, ReturnChoice>>({});

  protected readonly periodDays = computed(() => this.business.business().giftDays);
  protected readonly age = computed(() => {
    const ticket = this.ticket();
    return ticket ? ticketAgeDays(ticket, Date.now()) : 0;
  });
  protected readonly late = computed(() => {
    const ticket = this.ticket();
    return !!ticket && isPastPeriod(ticket, this.periodDays(), Date.now());
  });

  /** The lines chosen, with the price they were sold at. */
  protected readonly chosen = computed<ReturnPick[]>(() => {
    const ticket = this.ticket();
    if (!ticket) return [];
    const picks = this.picks();
    return ticket.lines.flatMap((line) => {
      const pick = picks[line.productId];
      return pick
        ? [
            {
              productId: line.productId,
              name: line.name,
              quantity: pick.quantity,
              unitPriceCents: line.unitPriceCents,
              restock: pick.restock,
            },
          ]
        : [];
    });
  });
  protected readonly total = computed(() => returnedCents(this.chosen()));

  constructor() {
    // Every opening starts clean: nothing of the last customer stays.
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.business.load();
        this.query.set('');
        this.error.set('');
        this.ticket.set(null);
        this.picks.set({});
        setTimeout(() => document.getElementById('exchange-query')?.focus());
      });
    });
  }

  protected search(event: Event): void {
    event.preventDefault();
    if (this.searching()) return;
    const lookup = parseLookup(this.query());
    if (!lookup) {
      this.error.set('Escribe el número del ticket o el código de regalo.');
      return;
    }
    this.error.set('');
    this.ticket.set(null);
    this.picks.set({});
    this.searching.set(true);
    this.api.tickets({ ...lookup, limit: 1 }).subscribe({
      next: ([found]) => {
        this.searching.set(false);
        if (found) this.ticket.set(found);
        else this.error.set('No hay ningún ticket con ese número o código.');
      },
      error: (error: unknown) => {
        this.searching.set(false);
        this.error.set(apiErrorMessage(error));
      },
    });
  }

  protected toggle(productId: string, on: boolean): void {
    this.picks.update((picks) => {
      const { [productId]: _removed, ...rest } = picks;
      return on ? { ...rest, [productId]: { quantity: 1, restock: true } } : rest;
    });
  }

  protected setQuantity(productId: string, value: unknown, left: number): void {
    const quantity = Math.min(left, Math.max(1, Math.trunc(Number(value)) || 1));
    this.updatePick(productId, { quantity });
  }

  protected setRestock(productId: string, restock: boolean): void {
    this.updatePick(productId, { restock });
  }

  private updatePick(productId: string, changes: Partial<ReturnChoice>): void {
    this.picks.update((picks) =>
      picks[productId] ? { ...picks, [productId]: { ...picks[productId], ...changes } } : picks,
    );
  }

  protected confirm(): void {
    const ticket = this.ticket();
    const returns = this.chosen();
    if (!ticket || !returns.length) return;
    this.confirmed.emit({ ticketId: ticket.id, ticketNumber: ticket.number, returns });
  }
}
