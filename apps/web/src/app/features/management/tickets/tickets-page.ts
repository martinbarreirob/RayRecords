import {
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { BottomSheet } from '../../../core/ui/bottom-sheet';
import {
  DEFAULT_TIME_ZONE,
  EMPTY_SHOP,
  PAYMENT_LABELS,
  buildReceipt,
  ticketPayment,
  exactTicketNumber,
  ticketNumberLabel,
  todayIn,
  voidBlock,
  type Ticket,
  type TicketCustomer,
} from '@rayrecords/shared';
import type { Subscription } from 'rxjs';
import { ApiClient } from '../../../core/api/api-client';
import { apiErrorMessage } from '../../../core/api/errors';
import { formatCents } from '../../../core/format';
import { DateField } from '../../../core/ui/date-field';
import { PageHeader } from '../../../core/ui/page-header';
import { downloadText } from '../../../core/text-export';
import { Dropdown } from '../../../core/ui/dropdown';
import { TicketCustomerDialog } from './ticket-customer-dialog';
import { TicketVoidDialog } from './ticket-void-dialog';
import {
  ALL_DATES,
  EXPORT_LIMIT,
  LOOKUP_DELAY_MS,
  INVOICE_CHOICES,
  RANGE_PRESETS,
  TICKETS_LIMIT,
  filterTickets,
  invoiceParam,
  isRangeActive,
  ticketLinesToCsv,
  ticketsFileName,
  ticketsToCsv,
  type InvoiceFilter,
  orderedRange,
  presetOf,
  presetRange,
  ticketsTotal,
  toTicketRows,
  unitsLabel,
  vatBreakdown,
  vatSummary,
  canExchange,
  countedTickets,
  exchangeDeadline,
  voidedLabel,
  type DateRange,
  type RangePreset,
  type TicketRow,
} from './tickets-logic';
import { Icon } from '../../../core/ui/icon';
import { injectIsPhone } from '../../../core/ui/viewport';
import { FitViewport } from '../../../core/ui/fit-viewport';
import { ScrollFade } from '../../../core/ui/scroll-fade';
import { AddButton } from '../../../core/ui/add-button';
import { StockSearchService } from '../../../core/stock-search/stock-search.service';
import { TicketPrinter } from '../../../core/print/ticket-printer';
import { BusinessStore } from '../../../core/business/business.store';
import { ConfirmationService } from 'primeng/api';
import { ConfirmDialogModule } from 'primeng/confirmdialog';
import { RouterLink } from '@angular/router';

/**
 * The tickets generated in sales, newest first, with the chosen one opened next to the list as a
 * receipt. `?ticket=<id>` opens a specific one (the sales screen links here after a sale).
 */
@Component({
  selector: 'app-tickets-page',
  imports: [
    Icon,
    BottomSheet,
    NgTemplateOutlet,
    FormsModule,
    AddButton,
    PageHeader,
    DateField,
    FitViewport,
    RouterLink,
    ConfirmDialogModule,
    Dropdown,
    TicketCustomerDialog,
    TicketVoidDialog,
    ScrollFade,
  ],
  providers: [ConfirmationService],
  host: {
    class: 'page',
    '[class.sheet-open]': 'sheetOpen()',
    '(document:keydown.escape)': 'onEscape()',
    '(document:click)': 'onDocumentClick($event)',
  },
  styleUrl: './tickets-page.scss',
  template: `
    <app-page-header
      title="Tickets"
      eyebrow="Gestión"
      [hideEyebrowOnMobile]="true"
      [stretchActions]="true"
    >
      <app-dropdown class="export" label="Exportar los tickets">
        <app-icon trigger name="download" />
        <span trigger>{{ exporting() ? 'Exportando…' : 'Exportar' }}</span>
        <div panel class="dd-menu" role="menu" aria-label="Exportar">
          <p class="dd-note">Se exporta lo que dejan la búsqueda y los filtros.</p>
          <button
            type="button"
            data-pick
            role="menuitem"
            class="dd-opt"
            (click)="export('tickets')"
          >
            <app-icon name="file" /> Tickets (CSV)
          </button>
          <button type="button" data-pick role="menuitem" class="dd-opt" (click)="export('lineas')">
            <app-icon name="table" /> Líneas con IVA (CSV)
          </button>
        </div>
      </app-dropdown>
      <a class="btn edit-receipt" routerLink="/gestion/tickets/formato">
        <app-icon name="pencil" />
        Formato de ticket
      </a>
      <app-add-button label="Nueva venta" (pressed)="stockSearch.show()" />
    </app-page-header>

    @if (error(); as message) {
      <p class="alert" role="alert">{{ message }}</p>
    }

    <div class="toolbar">
      <label class="search">
        <span class="sr-only">Buscar tickets</span>
        <input
          class="input"
          type="search"
          autocomplete="off"
          enterkeyhint="search"
          placeholder="Buscar por número o producto…"
          [ngModel]="query()"
          (ngModelChange)="query.set($event ?? '')"
        />
      </label>
      <button
        type="button"
        class="btn filters-toggle"
        aria-controls="tickets-filters"
        [attr.aria-expanded]="filtersOpen()"
        [attr.aria-label]="filterCount() ? 'Filtros (' + filterCount() + ' activos)' : 'Filtros'"
        (click)="filtersOpen.set(!filtersOpen())"
      >
        <app-icon name="adjustments-horizontal" />
        <span class="label">Filtros</span>
        @if (filterCount(); as count) {
          <span class="badge accent">{{ count }}</span>
        }
        <app-icon class="caret" [name]="!filtersOpen() ? 'chevron-down' : 'chevron-up'" />
      </button>
      @if (filterCount() || query()) {
        <button type="button" class="btn ghost clear-toolbar" (click)="clearFilters()">
          Quitar filtros
        </button>
      }
      <span class="spacer"></span>
      <span class="shown desk-only muted" aria-live="polite">{{ shownLabel() }}</span>
    </div>

    <section
      id="tickets-filters"
      class="filters"
      aria-label="Filtros de tickets"
      [hidden]="!filtersOpen()"
    >
      <div class="field">
        <span id="tickets-filter-date">Fecha</span>
        <div class="segmented" role="group" aria-labelledby="tickets-filter-date">
          @for (preset of presets; track preset.id) {
            <button
              type="button"
              [attr.aria-pressed]="activePreset() === preset.id"
              (click)="pickPreset(preset.id)"
            >
              {{ preset.label }}
            </button>
          }
        </div>
      </div>
      <div class="field date">
        <label for="tickets-from">Desde</label>
        <app-date-field
          inputId="tickets-from"
          [value]="range().from"
          [max]="today"
          (valueChange)="setRange({ from: $event, to: range().to })"
        />
      </div>
      <div class="field date">
        <label for="tickets-to">Hasta</label>
        <app-date-field
          inputId="tickets-to"
          [value]="range().to"
          [max]="today"
          (valueChange)="setRange({ from: range().from, to: $event })"
        />
      </div>
      <div class="field">
        <span id="tickets-filter-invoice">Factura</span>
        <div class="segmented" role="group" aria-labelledby="tickets-filter-invoice">
          @for (choice of invoiceChoices; track choice.id) {
            <button
              type="button"
              [attr.aria-pressed]="invoice() === choice.id"
              (click)="setInvoice(choice.id)"
            >
              {{ choice.label }}
            </button>
          }
        </div>
      </div>
      @if (filterCount() || query()) {
        <button type="button" class="btn ghost clear-panel" (click)="clearFilters()">
          Quitar filtros
        </button>
      }
    </section>

    <div class="layout" appFitViewport>
      <section class="list" aria-label="Lista de tickets" [attr.aria-busy]="loading()">
        @if (loading() && !rows().length) {
          <p class="sr-only" role="status">Cargando tickets…</p>
          <ul class="ghosts skel-in" aria-hidden="true">
            @for (width of ghostRows; track $index) {
              <li><span class="skeleton line" [style.width.%]="width"></span></li>
            }
          </ul>
        } @else if (visible().length) {
          <div class="table-scroll sticky-head">
            <table class="table">
              <thead>
                <tr>
                  <th scope="col">N.º</th>
                  <th scope="col">Fecha</th>
                  <th scope="col" class="num c-units">Artículos</th>
                  <th scope="col" class="num">Total</th>
                </tr>
              </thead>
              <tbody>
                @for (row of visible(); track row.id) {
                  <tr
                    [class.selected]="row.id === selected()?.id"
                    [class.voided]="!!row.voidedAt"
                    (click)="select(row)"
                  >
                    <td>
                      <button
                        type="button"
                        class="row-key"
                        [attr.aria-pressed]="row.id === selected()?.id"
                        [attr.aria-label]="'Ver el ticket número ' + numberLabel(row.number)"
                        (click)="select(row); $event.stopPropagation()"
                      >
                        {{ numberLabel(row.number) }}
                      </button>
                    </td>
                    <td class="c-when">
                      {{ row.when }}
                      @if (row.voidedAt) {
                        <span class="badge danger" [title]="'Anulado el ' + voidedLabel(row)">
                          Anulado
                        </span>
                      }
                      @if (row.customer) {
                        <span class="badge" [title]="'Factura a nombre de ' + row.customer.name">
                          Factura
                        </span>
                      }
                      @if (row.voucherIssued) {
                        <span class="badge" [title]="'Vale ' + row.voucherIssued.code">Vale</span>
                      }
                      @if (row.giftCode) {
                        <span class="badge" [title]="'Ticket regalo ' + row.giftCode">Regalo</span>
                      }
                    </td>
                    <td class="num c-units">{{ row.units }}</td>
                    <td class="num c-total">{{ money(row.totalCents) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          @if (capped()) {
            <p class="capped muted">Se muestran los {{ limit }} tickets más recientes.</p>
          }
          <p class="summary muted" aria-live="polite">{{ shownLabel() }}</p>
        } @else if (!rows().length && filterCount()) {
          <p class="empty">
            No hay tickets con esos filtros.
            <button type="button" class="btn sm" (click)="clearFilters()">Quitar filtros</button>
          </p>
        } @else if (!rows().length) {
          <p class="empty">
            Todavía no hay tickets. Se crean en «Ventas» con el botón «Imprimir ticket».
          </p>
        } @else {
          <p class="empty">
            Ningún ticket coincide con la búsqueda.
            <button type="button" class="btn sm" (click)="query.set('')">Quitar búsqueda</button>
          </p>
        }
      </section>

      @if (phone()) {
        <!-- Phone: the ticket is a bottom sheet; it closes with a tap outside or by dragging it down. -->
        @let ticket = selected();
        <app-bottom-sheet
          [state]="sheetOpen() ? 'expanded' : 'closed'"
          (stateChange)="sheetOpen.set($event !== 'closed')"
          [collapsible]="false"
          [label]="ticket ? 'Ticket n.º ' + numberLabel(ticket.number) : 'Ticket'"
        >
          <span sheetHeader class="sheet-title">
            @if (ticket) {
              <span class="sheet-name">Ticket n.º {{ numberLabel(ticket.number) }}</span>
              <span class="muted">{{ ticket.when }}</span>
              @if (ticket.voidedAt) {
                <span class="badge danger">Anulado</span>
              } @else if (deadline(); as limit) {
                <span class="deadline" [class.late]="limit.late">{{ limit.text }}</span>
              }
              @if (ticket.giftCode) {
                <span class="muted">
                  Código regalo <strong class="num">{{ ticket.giftCode }}</strong>
                </span>
              }
            }
          </span>
          @if (ticket) {
            <div class="receipt-sheet">
              <ng-container *ngTemplateOutlet="lines; context: { $implicit: ticket }" />
            </div>
          }
        </app-bottom-sheet>
      } @else {
        <aside class="receipt" aria-live="polite" aria-label="Ticket seleccionado">
          @if (selected(); as ticket) {
            <header class="receipt-head">
              <span class="head-title">
                <h2>Ticket n.º {{ numberLabel(ticket.number) }}</h2>
                <span class="muted" title="Fecha de expedición">{{ ticket.when }}</span>
                @if (ticket.voidedAt) {
                  <span class="badge danger">Anulado</span>
                } @else if (deadline(); as limit) {
                  <span class="deadline" [class.late]="limit.late">{{ limit.text }}</span>
                }
              </span>
              @if (ticket.giftCode) {
                <span class="head-gift">
                  <span class="muted">Código regalo</span>
                  <strong class="num">{{ ticket.giftCode }}</strong>
                </span>
              }
            </header>
            <ng-container *ngTemplateOutlet="lines; context: { $implicit: ticket }" />
          } @else if (!loading()) {
            <p class="receipt-empty muted">Elige un ticket de la lista para ver su detalle.</p>
          }
        </aside>
      }
    </div>

    <ng-template #actions let-ticket>
      @if (ticket.voidedAt) {
        <div class="voided-note" role="status">
          <app-icon name="alert-circle" />
          <span class="voided-text">
            Anulado el {{ voidedLabel(ticket) }}: no cuenta en el cierre de caja ni en los totales.
          </span>
          <button
            type="button"
            class="btn sm"
            title="Deshace la anulación: el ticket vuelve a contar en la caja"
            [disabled]="busy()"
            (click)="confirmReopen(ticket)"
          >
            <app-icon name="repeat" />
            {{ reopenSaving() ? 'Reabriendo…' : 'Reabrir' }}
          </button>
        </div>
      } @else {
        <!-- Printing the ticket is what is asked for most: one wide button, the other copies under it. -->
        <div class="ticket-actions">
          <button
            type="button"
            class="btn primary"
            [disabled]="busy()"
            (click)="printTicket(ticket)"
          >
            <app-icon name="printer" />
            Imprimir ticket
          </button>
          <div class="more-actions">
            <button
              type="button"
              class="btn"
              [title]="
                ticket.giftCode
                  ? 'Copia sin precios con el código ' + ticket.giftCode
                  : 'Crea el código y saca la copia sin precios'
              "
              [disabled]="busy()"
              (click)="giftReceipt(ticket)"
            >
              <app-icon name="gift" />
              Regalo
            </button>
            <!-- With the invoice data saved it looks filled and carries a pencil: it opens them to see or edit. -->
            <button
              type="button"
              class="btn invoice"
              [class.filled]="!!ticket.customer"
              [title]="
                ticket.customer
                  ? 'Factura a nombre de ' + ticket.customer.name + ': ver o editar los datos'
                  : 'Pide los datos del cliente y saca la copia'
              "
              [disabled]="busy()"
              (click)="customerOpen.set(true)"
            >
              <app-icon name="file-invoice" />
              Factura
              @if (ticket.customer) {
                <app-icon class="edit-mark" name="pencil" />
              }
            </button>
            @if (exchangeable(ticket)) {
              <a
                class="btn"
                title="Cambio o devolución: abre Ventas con este ticket"
                routerLink="/gestion/ventas"
                [queryParams]="{ cambio: numberLabel(ticket.number) }"
              >
                <app-icon name="arrows-exchange" />
                Cambio
              </a>
            }
            <!-- Voiding: red, so it is never taken for one of the copies; it asks for the number. -->
            @let blocked = voidBlock(ticket);
            <button
              type="button"
              class="btn void"
              [title]="blocked ?? 'Anula el ticket: deja de contar en el cierre de caja'"
              [disabled]="!!blocked || busy()"
              (click)="openVoid()"
            >
              <app-icon name="trash" />
              Anular
            </button>
          </div>
        </div>
      }
    </ng-template>

    <ng-template #lines let-ticket>
      @let receipt = detail();
      <!-- One scroll for everything above the total: the exchange and the voucher as cards, as in
           the cart of Ventas, then the lines sold. -->
      <div class="receipt-body" appScrollFade>
        @if (receipt?.exchangeOf; as exchangeOf) {
          <section class="inset-card" aria-label="Devolución">
            <header class="inset-card-head">
              <strong>Devolución del ticket n.º {{ numberLabel(exchangeOf.number) }}</strong>
              <span class="inset-card-meta muted">Lo que el cliente devolvió en este cambio</span>
            </header>
            <ul class="lines returns">
              @for (line of receipt?.returns ?? []; track $index) {
                <li>
                  <span class="line-qty num">{{ line.quantity }} ×</span>
                  <span class="line-name">
                    {{ line.name }}
                    <small class="muted num">{{ money(line.unitPriceCents) }} / ud.</small>
                  </span>
                  <span class="line-total num">−{{ money(line.totalCents) }}</span>
                </li>
              }
            </ul>
          </section>
        }
        @if (ticket.voucherIssued; as issued) {
          <section class="inset-card" aria-label="Vale emitido">
            <header class="inset-card-head">
              <strong>Vale {{ issued.code }}</strong>
              <span class="inset-card-meta muted">
                A favor del cliente por <span class="num">{{ money(issued.amountCents) }}</span>
              </span>
            </header>
          </section>
        }
        @if (ticket.voucherPaid; as paid) {
          <section class="inset-card" aria-label="Vale usado">
            <header class="inset-card-head">
              <strong>
                Vale {{ paid.code }}
                @if (paid.compensation) {
                  (compensación)
                }
              </strong>
              <span class="inset-card-meta muted">
                le quedan <span class="num">{{ money(paid.balanceCents) }}</span>
              </span>
            </header>
            <dl class="inset-card-sums">
              <div>
                <dt>Pagado con el vale</dt>
                <dd class="num">−{{ money(paid.amountCents) }}</dd>
              </div>
              <div>
                <dt>En caja</dt>
                <dd class="num">{{ money(receipt?.dueCents ?? 0) }}</dd>
              </div>
            </dl>
          </section>
        }
        <ul class="lines">
          @for (line of receipt?.lines ?? []; track $index) {
            <li>
              <span class="line-qty num">{{ line.quantity }} ×</span>
              <span class="line-name">
                {{ line.name }}
                @if (line.sku) {
                  <small class="muted">Ref. {{ line.sku }}</small>
                }
                <small class="muted num">
                  {{ money(line.unitPriceCents) }} / ud. · IVA {{ line.vatRate }} %:
                  {{ money(line.vatCents) }}
                </small>
              </span>
              <span class="line-total num">{{ money(line.totalCents) }}</span>
            </li>
          }
        </ul>
      </div>
      <footer class="receipt-foot">
        <div class="foot-total">
          <span class="muted num" [title]="vatBreakdown(receipt?.vat ?? [])">
            {{ units(ticket.units) }} · {{ vatSummary(receipt?.vat ?? []) }}
          </span>
          <span class="total">
            Total <strong class="num">{{ money(ticket.totalCents) }}</strong>
          </span>
        </div>
        <!-- How the till took it; it can be corrected until a cash close takes the ticket in. -->
        @if ((receipt?.dueCents ?? 0) > 0) {
          @let method = ticketPayment(ticket);
          <div class="pay-row">
            <span class="pay-method">
              <app-icon [name]="method === 'card' ? 'credit-card' : 'cash'" />
              {{ paymentLabels[method] }}
              @if (receipt?.payment?.givenCents; as given) {
                <span class="muted num">
                  · entregado {{ money(given) }}, cambio
                  {{ money(receipt?.payment?.changeCents ?? 0) }}
                </span>
              }
            </span>
            @if (ticket.cashClose) {
              <span
                class="badge closed"
                [title]="'En el cierre de caja n.º ' + ticket.cashClose + ': su pago ya no cambia'"
              >
                <app-icon name="lock" />
                Cierre n.º {{ ticket.cashClose }}
              </span>
            } @else if (!ticket.voidedAt) {
              <button
                type="button"
                class="btn ghost sm"
                [disabled]="busy()"
                (click)="switchPayment(ticket)"
              >
                Cambiar a {{ method === 'card' ? 'efectivo' : 'tarjeta' }}
              </button>
            }
          </div>
        }
        <ng-container *ngTemplateOutlet="actions; context: { $implicit: ticket }" />
      </footer>
    </ng-template>

    <app-ticket-customer-dialog
      [open]="customerOpen()"
      [customer]="selected()?.customer ?? null"
      [removable]="!!selected()?.customer"
      confirmLabel="Guardar e imprimir"
      [saving]="customerSaving()"
      [error]="customerError()"
      (confirmed)="saveCustomer($event)"
      (removed)="saveCustomer(null)"
      (closed)="customerOpen.set(false)"
    />
    @if (selected(); as ticket) {
      <app-ticket-void-dialog
        [open]="voidOpen()"
        [number]="ticket.number"
        [saving]="voidSaving()"
        [error]="voidError()"
        (confirmed)="voidTicket($event)"
        (closed)="voidOpen.set(false)"
      />
    }
    <p-confirmdialog />
  `,
})
export class TicketsPage {
  protected readonly stockSearch = inject(StockSearchService);
  protected readonly printer = inject(TicketPrinter);
  private readonly api = inject(ApiClient);
  private readonly business = inject(BusinessStore);

  /** Query parameter: the ticket to open. */
  readonly ticket = input<string>();
  /** Query parameter: what to search for (the dashboard links here with a product's name). */
  readonly buscar = input<string>();

  protected readonly money = formatCents;
  protected readonly paymentLabels = PAYMENT_LABELS;
  protected readonly ticketPayment = ticketPayment;
  protected readonly units = unitsLabel;
  protected readonly vatSummary = vatSummary;
  protected readonly vatBreakdown = vatBreakdown;
  protected readonly exchangeable = canExchange;
  protected readonly voidBlock = voidBlock;
  protected readonly voidedLabel = (ticket: Pick<Ticket, 'voidedAt'>) => voidedLabel(ticket);
  protected readonly numberLabel = ticketNumberLabel;
  protected readonly limit = TICKETS_LIMIT;
  protected readonly invoiceChoices = INVOICE_CHOICES;
  protected readonly invoice = signal<InvoiceFilter>('all');
  protected readonly exporting = signal(false);
  protected readonly customerOpen = signal(false);
  protected readonly customerSaving = signal(false);
  protected readonly giftSaving = signal(false);
  protected readonly paymentSaving = signal(false);
  protected readonly customerError = signal('');
  protected readonly voidOpen = signal(false);
  protected readonly voidSaving = signal(false);
  protected readonly voidError = signal('');
  protected readonly reopenSaving = signal(false);
  private readonly confirmation = inject(ConfirmationService);
  protected readonly ghostRows = [92, 84, 96, 78, 88, 82];

  private readonly tickets = signal<Ticket[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly query = signal('');
  protected readonly presets = RANGE_PRESETS;
  protected readonly today = todayIn(DEFAULT_TIME_ZONE);
  protected readonly range = signal<DateRange>(ALL_DATES);
  protected readonly rangeActive = computed(() => isRangeActive(this.range()));
  /** How many filters of the folding panel are on (the search box is not one of them). */
  protected readonly filterCount = computed(
    () => Number(this.rangeActive()) + Number(this.invoice() !== 'all'),
  );
  protected readonly activePreset = computed(() => presetOf(this.range(), this.today));
  protected readonly filtersOpen = signal(false);
  private request: Subscription | undefined;
  /** Ticket picked by hand; until then the one in the address, or the newest, is shown. */
  private readonly pickedId = signal<string | null>(null);

  /**
   * A ticket found by its exact number on the server: the list holds only the newest ones, so an
   * old number typed in the search is asked for apart and shown with them.
   */
  private readonly lookedUp = signal<Ticket[]>([]);
  /** The number typed in the search when it is not among the loaded tickets. */
  private readonly missingNumber = computed(() => {
    const number = exactTicketNumber(this.query());
    return number !== null && !this.tickets().some((t) => t.number === number) ? number : null;
  });
  private readonly ownRows = computed(() => toTicketRows(this.tickets()));
  protected readonly rows = computed(() => {
    const own = this.ownRows();
    const extra = this.lookedUp().filter((t) => !own.some((row) => row.id === t.id));
    return extra.length
      ? [...own, ...toTicketRows(extra)].sort((a, b) => b.number - a.number)
      : own;
  });
  protected readonly visible = computed(() => filterTickets(this.rows(), this.query()));
  protected readonly capped = computed(() => this.tickets().length >= TICKETS_LIMIT);

  protected readonly selected = computed<TicketRow | undefined>(() => {
    const visible = this.visible();
    const wanted = this.pickedId() ?? this.ticket();
    return visible.find((row) => row.id === wanted) ?? visible[0];
  });

  /** The chosen ticket as a receipt: each line with its VAT, and the base and VAT of each rate. */
  protected readonly detail = computed(() => {
    const ticket = this.selected();
    return ticket ? buildReceipt(ticket, EMPTY_SHOP) : null;
  });

  protected readonly shownLabel = computed(() => {
    if (this.loading() && !this.rows().length) return '';
    const visible = this.visible();
    const noun = visible.length === 1 ? 'ticket' : 'tickets';
    return `${visible.length} ${noun} · ${formatCents(ticketsTotal(visible))}`;
  });

  /** The last day the chosen ticket can be exchanged, with the period set in «Formato de ticket». */
  protected readonly deadline = computed(() => {
    const ticket = this.selected();
    return ticket ? exchangeDeadline(ticket, this.business.business().giftDays, Date.now()) : null;
  });

  /** A save is on its way: printing now would print the ticket as it was. */
  protected readonly busy = computed(
    () =>
      this.giftSaving() ||
      this.customerSaving() ||
      this.paymentSaving() ||
      this.voidSaving() ||
      this.reopenSaving(),
  );

  /** Phone only: the chosen ticket rises from the bottom edge as a sheet. */
  protected readonly sheetOpen = signal(false);
  private deepLinkOpened = false;

  constructor() {
    this.load();
    // The exchange period comes with the business data.
    this.business.load();
    // An exact number not among the loaded tickets is looked up on the server.
    effect((onCleanup) => {
      const number = this.missingNumber();
      untracked(() => {
        if (number === null) {
          if (this.lookedUp().length) this.lookedUp.set([]);
          return;
        }
        if (this.lookedUp().some((t) => t.number === number)) return;
        let request: Subscription | undefined;
        const timer = setTimeout(() => {
          request = this.api.tickets({ number, limit: 1 }).subscribe({
            next: (found) => this.lookedUp.set(found),
            error: () => this.lookedUp.set([]),
          });
        }, LOOKUP_DELAY_MS);
        onCleanup(() => {
          clearTimeout(timer);
          request?.unsubscribe();
        });
      });
    });
    effect(() => {
      const search = this.buscar();
      if (search) untracked(() => this.query.set(search));
    });
    // Leaving the phone layout drops the sheet.
    effect(() => {
      if (!this.phone()) untracked(() => this.sheetOpen.set(false));
    });
    // The sheet shows the ticket that was picked: if that one leaves the list, it closes.
    effect(() => {
      const picked = this.pickedId();
      if (!picked || !this.sheetOpen()) return;
      if (!this.visible().some((row) => row.id === picked))
        untracked(() => this.sheetOpen.set(false));
    });
    // A ticket named in the address (coming from a sale) opens its sheet once.
    effect(() => {
      if (!this.ticket() || !this.visible().length) return;
      untracked(() => {
        if (this.deepLinkOpened || !this.phone()) return;
        this.deepLinkOpened = true;
        this.sheetOpen.set(true);
      });
    });
  }

  /** Follows the window, so the sheet is dropped when it grows past a phone. */
  protected readonly phone = injectIsPhone();

  protected closeSheet(): void {
    this.sheetOpen.set(false);
  }

  /** The server filters by date, so the newest-200 cap applies inside the chosen days. */
  private load(): void {
    const { from, to } = this.range();
    this.request?.unsubscribe();
    this.loading.set(true);
    this.request = this.api
      .tickets({
        limit: TICKETS_LIMIT,
        ...(from && { from }),
        ...(to && { to }),
        ...invoiceParam(this.invoice()),
      })
      .subscribe({
        next: (tickets) => {
          this.tickets.set(tickets);
          this.error.set('');
          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.error.set(apiErrorMessage(error));
          this.loading.set(false);
        },
      });
  }

  /** On a phone the panel folds with Escape or a tap outside it (the date panel is outside the host). */
  protected onEscape(): void {
    if (this.sheetOpen()) this.closeSheet();
    else if (this.phone()) this.filtersOpen.set(false);
  }

  protected onDocumentClick(event: MouseEvent): void {
    if (!this.filtersOpen() || !this.phone()) return;
    const target = event.target as Element | null;
    if (!target?.isConnected) return;
    if (target.closest('.toolbar, .filters, .rr-date-panel, .p-datepicker')) return;
    this.filtersOpen.set(false);
  }

  protected setRange(range: DateRange): void {
    const next = orderedRange(range);
    const current = this.range();
    if (next.from === current.from && next.to === current.to) return;
    this.range.set(next);
    this.load();
  }

  protected pickPreset(preset: RangePreset): void {
    this.setRange(presetRange(preset, this.today));
  }

  protected setInvoice(value: InvoiceFilter): void {
    if (value === this.invoice()) return;
    this.invoice.set(value);
    this.load();
  }

  protected clearFilters(): void {
    this.query.set('');
    const reload = this.invoice() !== 'all' && !this.rangeActive();
    this.invoice.set('all');
    this.setRange(ALL_DATES);
    // `setRange` only reloads when the range changes.
    if (reload) this.load();
  }

  /**
   * Downloads what the filters and the search leave, as one row per ticket or one per line sold.
   * It asks the server again, for every ticket of the range and not just the newest on screen.
   */
  protected export(kind: 'tickets' | 'lineas'): void {
    if (this.exporting()) return;
    const range = this.range();
    this.exporting.set(true);
    this.api
      .tickets({
        limit: EXPORT_LIMIT,
        ...(range.from && { from: range.from }),
        ...(range.to && { to: range.to }),
        ...invoiceParam(this.invoice()),
      })
      .subscribe({
        next: (tickets) => {
          this.exporting.set(false);
          // Oldest first: the order of the numbers, the way a ledger reads.
          // A voided ticket counts for nothing, as in the cash close.
          const chosen = countedTickets(filterTickets(tickets, this.query())).reverse();
          const csv = kind === 'tickets' ? ticketsToCsv(chosen) : ticketLinesToCsv(chosen);
          // The mark at the start makes spreadsheets read the accents right.
          downloadText(ticketsFileName(kind, range, this.today), `\uFEFF${csv}`, 'text/csv');
          this.error.set('');
        },
        error: (error: unknown) => {
          this.exporting.set(false);
          this.error.set(apiErrorMessage(error));
        },
      });
  }

  /** Makes the chosen ticket out to a customer, or takes the customer off with `null`. */
  protected saveCustomer(customer: TicketCustomer | null): void {
    const ticket = this.selected();
    if (!ticket || this.customerSaving()) return;
    this.customerSaving.set(true);
    this.customerError.set('');
    this.api.updateTicket(ticket.id, { customer }).subscribe({
      next: (saved) => {
        this.customerSaving.set(false);
        this.customerOpen.set(false);
        this.pickedId.set(saved.id);
        this.replace(saved);
        // The customer asked for the invoice: it comes out with their data at once.
        if (saved.customer) this.printer.print(saved, { reprint: true, only: 'customer' });
      },
      error: (error: unknown) => {
        this.customerSaving.set(false);
        this.customerError.set(apiErrorMessage(error));
      },
    });
  }

  /** Another copy of the ticket with prices: what "can you print me the ticket?" asks for. */
  protected printTicket(ticket: Ticket): void {
    this.printer.print(ticket, { reprint: true, only: 'customer' });
  }

  /** The gift receipt: made the first time, printed again with the same code after that. */
  protected giftReceipt(ticket: Ticket): void {
    if (ticket.giftCode) this.printer.print(ticket, { reprint: true, only: 'gift' });
    else this.makeGift(ticket);
  }

  /**
   * The customer decides afterwards that it is a gift: the ticket gets its code and its copy
   * without prices is printed. The code stays the same if it already had one.
   */
  protected makeGift(ticket: Ticket): void {
    if (this.giftSaving()) return;
    this.giftSaving.set(true);
    this.error.set('');
    this.api.updateTicket(ticket.id, { gift: true }).subscribe({
      next: (saved) => {
        this.giftSaving.set(false);
        this.replace(saved);
        this.printer.print(saved, { reprint: true, only: 'gift' });
      },
      error: (error: unknown) => {
        this.giftSaving.set(false);
        this.error.set(apiErrorMessage(error));
      },
    });
  }

  /**
   * The cashier took it the other way (cash for card or card for cash): corrected while no cash
   * close has taken the ticket in. The server refuses it afterwards.
   */
  protected switchPayment(ticket: Ticket): void {
    if (this.paymentSaving() || ticket.cashClose) return;
    this.paymentSaving.set(true);
    this.error.set('');
    const payment = ticketPayment(ticket) === 'card' ? 'cash' : 'card';
    this.api.updateTicket(ticket.id, { payment }).subscribe({
      next: (saved) => {
        this.paymentSaving.set(false);
        this.replace(saved);
      },
      error: (error: unknown) => {
        this.paymentSaving.set(false);
        this.error.set(apiErrorMessage(error));
      },
    });
  }

  protected openVoid(): void {
    this.voidError.set('');
    this.voidOpen.set(true);
  }

  /**
   * Voids the chosen ticket once its number was typed again: it stays in the list, marked, and
   * no longer counts in the cash close.
   */
  protected voidTicket(number: number): void {
    const ticket = this.selected();
    if (!ticket || ticket.number !== number || this.voidSaving()) return;
    this.voidSaving.set(true);
    this.voidError.set('');
    this.api.voidTicket(ticket.id, { number }).subscribe({
      next: (saved) => {
        this.voidSaving.set(false);
        this.voidOpen.set(false);
        this.pickedId.set(saved.id);
        this.replace(saved);
      },
      error: (error: unknown) => {
        this.voidSaving.set(false);
        this.voidError.set(apiErrorMessage(error));
      },
    });
  }

  /** Asks before undoing a void: the units leave the stock again and the ticket counts again. */
  protected confirmReopen(ticket: Ticket): void {
    this.confirmation.confirm({
      header: 'Reabrir ticket',
      message: `¿Reabrir el ticket n.º ${ticketNumberLabel(ticket.number)}? Volverá a contar en el próximo cierre de caja y sus unidades saldrán otra vez del stock.`,
      acceptLabel: 'Reabrir',
      rejectLabel: 'Cancelar',
      rejectButtonProps: { severity: 'secondary', outlined: true },
      accept: () => this.reopen(ticket),
    });
  }

  protected reopen(ticket: Ticket): void {
    if (this.reopenSaving() || !ticket.voidedAt) return;
    this.reopenSaving.set(true);
    this.error.set('');
    this.api.reopenTicket(ticket.id).subscribe({
      next: (saved) => {
        this.reopenSaving.set(false);
        this.pickedId.set(saved.id);
        this.replace(saved);
      },
      error: (error: unknown) => {
        this.reopenSaving.set(false);
        this.error.set(apiErrorMessage(error));
      },
    });
  }

  /** A ticket saved on the server takes the place of its old copy, loaded or looked up. */
  private replace(saved: Ticket): void {
    const swap = (tickets: Ticket[]) => tickets.map((t) => (t.id === saved.id ? saved : t));
    this.tickets.update(swap);
    this.lookedUp.update(swap);
  }

  protected select(row: TicketRow): void {
    this.pickedId.set(row.id);
    if (this.phone()) this.sheetOpen.set(true);
  }
}
