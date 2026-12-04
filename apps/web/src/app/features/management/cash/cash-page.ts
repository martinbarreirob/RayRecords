import { Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  cashMovementTotals,
  countedCents,
  expectedCashCents,
  type CashClose,
  type CashMovement,
  type CurrentCash,
} from '@rayrecords/shared';
import { forkJoin } from 'rxjs';
import { ApiClient } from '../../../core/api/api-client';
import { apiErrorMessage } from '../../../core/api/errors';
import { BusinessStore } from '../../../core/business/business.store';
import { formatCents } from '../../../core/format';
import { canUseGlobalShortcut } from '../../../core/palette/go-shortcuts';
import { TicketPrinter } from '../../../core/print/ticket-printer';
import { readStored, writeStored } from '../../../core/storage';
import { Icon } from '../../../core/ui/icon';
import { PageHeader } from '../../../core/ui/page-header';
import { CashCloseDialog, type CashCloseChoice } from './cash-close-dialog';
import { CashClosesTable } from './cash-closes-table';
import { CashCountDialog } from './cash-count-dialog';
import {
  COUNT_DRAFT_KEY,
  countRows,
  countStatus,
  readCountDraft,
  type CountState,
} from './cash-logic';
import { CashMovementsDialog } from './cash-movements-dialog';
import { CashTodayCard } from './cash-today-card';

/** How many closes the table asks for at a time. */
const CLOSES_PAGE = 20;

/**
 * «Caja»: the till. On the left, what was sold since the last close and what the drawer should
 * hold, with the button that closes it; on the right, the closes made. The header holds the tools:
 * the cash put in or taken out by hand, the count of the drawer and the export. Closing asks, in
 * its confirmation, what stays in the drawer and works out what goes to the bank; it takes the
 * tickets in (their payment can no longer change) and prints the «Z».
 */
@Component({
  selector: 'app-cash-page',
  imports: [
    RouterLink,
    Icon,
    PageHeader,
    CashTodayCard,
    CashClosesTable,
    CashMovementsDialog,
    CashCountDialog,
    CashCloseDialog,
  ],
  host: { class: 'page', '(document:keydown)': 'onKey($event)' },
  styleUrl: './cash-page.scss',
  template: `
    <app-page-header title="Caja" eyebrow="Gestión" [hideEyebrowOnMobile]="true">
      <a class="btn ghost export" routerLink="/gestion/caja/exportar">
        <app-icon name="download" />
        Exportar
      </a>
      <button
        type="button"
        class="btn icon-phone"
        title="Entradas y salidas (E)"
        (click)="movementsOpen.set(true)"
      >
        <app-icon name="arrows-exchange" />
        <span class="label">Movimientos</span>
        @if (current()?.movements?.count; as count) {
          <span class="badge accent" [attr.aria-label]="count + ' desde el último cierre'">{{
            count
          }}</span>
        }
      </button>
      <button
        type="button"
        class="btn icon-phone"
        title="Contar efectivo (C)"
        (click)="openCount()"
      >
        <app-icon name="coins" />
        <span class="label">Contar efectivo</span>
      </button>
    </app-page-header>

    @if (error(); as message) {
      <p class="alert" role="alert">{{ message }}</p>
    }
    @if (closedNotice(); as closed) {
      <p class="alert success" role="status">
        Cierre n.º {{ closed.number }} hecho: {{ closed.totals.tickets }}
        {{ closed.totals.tickets === 1 ? 'ticket' : 'tickets' }}, se retiran
        {{ money(closed.withdrawnCents) }}. Se ha impreso el Z.
      </p>
    }

    <div class="layout">
      <app-cash-today-card
        [cash]="current()"
        [loading]="loading()"
        [busy]="saving()"
        (closeRequested)="openClose()"
      />
      <app-cash-closes-table
        [closes]="closes()"
        [loading]="loading()"
        [hasMore]="hasMore()"
        [loadingMore]="loadingMore()"
        [fresh]="closedNotice()?.number ?? null"
        (more)="loadMore()"
        (reprint)="printer.printCashClose($event)"
      />
    </div>

    <app-cash-movements-dialog
      [open]="movementsOpen()"
      (changed)="movementsChanged($event)"
      (closed)="movementsOpen.set(false)"
    />
    <app-cash-count-dialog
      [open]="countOpen()"
      [expectedCents]="current()?.expectedCents ?? 0"
      [counts]="counts()"
      (countsChange)="setCounts($event)"
      (saved)="saveCount()"
      (closed)="closeCount()"
    />
    <app-cash-close-dialog
      [open]="closeOpen()"
      [cash]="current()"
      [countedCents]="counted()"
      [countStale]="countState() === 'stale'"
      [busy]="saving()"
      [error]="closeError()"
      (countRequested)="countFromClose()"
      (confirmed)="close($event)"
      (closed)="closeOpen.set(false)"
    />
  `,
})
export class CashPage {
  private readonly api = inject(ApiClient);
  private readonly business = inject(BusinessStore);
  protected readonly printer = inject(TicketPrinter);

  protected readonly money = formatCents;

  protected readonly current = signal<CurrentCash | null>(null);
  protected readonly closes = signal<CashClose[]>([]);
  protected readonly hasMore = signal(false);
  protected readonly loading = signal(true);
  protected readonly loadingMore = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal('');
  protected readonly closeError = signal('');
  protected readonly closedNotice = signal<CashClose | null>(null);

  protected readonly movementsOpen = signal(false);
  protected readonly countOpen = signal(false);
  protected readonly closeOpen = signal(false);
  /** The count was opened from the confirmation of the close: it goes back there. */
  private returnToClose = false;

  /** The count of the drawer, kept in the browser until the till is closed. */
  protected readonly counts = signal<CountState>({});
  protected readonly countSaved = signal(false);
  /** What the drawer should have held when the count was saved: a sale or movement since changes it. */
  private readonly countSavedFor = signal<number | null>(null);
  /** Whether the saved count still matches what the drawer should hold now. */
  protected readonly countState = computed(() =>
    countStatus(this.countSaved(), this.countSavedFor(), this.current()?.expectedCents ?? 0),
  );
  /**
   * What was counted, while the count «Guardar recuento» took as good is still current; `null`
   * before, or once the drawer should hold something else (the counts stay, to adjust them).
   */
  protected readonly counted = computed(() =>
    this.countState() === 'current' ? countedCents(countRows(this.counts())) : null,
  );

  /** The period the count belongs to: the number of the last close, 0 before the first. */
  private readonly period = computed(() => this.current()?.lastClose?.number ?? 0);
  /** The draft was read back from the browser: only from then on is it written again. */
  private readonly restored = signal(false);

  constructor() {
    this.business.load();
    this.load();
    // The count is kept in the browser on every change, with the period it belongs to.
    effect(() => {
      if (!this.restored()) return;
      writeStored(
        COUNT_DRAFT_KEY,
        JSON.stringify({
          period: this.period(),
          counts: this.counts(),
          saved: this.countSaved(),
          expectedCents: this.countSavedFor(),
        }),
      );
    });
  }

  /** E opens the movements and C the count, away from a field and with no dialog open. */
  protected onKey(event: KeyboardEvent): void {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    if (!this.current() || !canUseGlobalShortcut(event)) return;
    const key = event.key.toLowerCase();
    if (key === 'e') {
      event.preventDefault();
      this.movementsOpen.set(true);
    } else if (key === 'c') {
      event.preventDefault();
      this.openCount();
    }
  }

  protected openCount(): void {
    this.returnToClose = false;
    this.countOpen.set(true);
  }

  protected openClose(): void {
    this.closeError.set('');
    this.closeOpen.set(true);
  }

  /** «Contar ahora» in the confirmation: count, and come back to it. */
  protected countFromClose(): void {
    this.closeOpen.set(false);
    this.returnToClose = true;
    this.countOpen.set(true);
  }

  /** A quantity changed: the count is no longer the one that was taken as good. */
  protected setCounts(counts: CountState): void {
    this.counts.set(counts);
    this.countSaved.set(false);
    this.countSavedFor.set(null);
  }

  protected saveCount(): void {
    this.countSaved.set(true);
    this.countSavedFor.set(this.current()?.expectedCents ?? null);
    this.closeCount();
  }

  protected closeCount(): void {
    this.countOpen.set(false);
    if (this.returnToClose) {
      this.returnToClose = false;
      this.openClose();
    }
  }

  protected close(choice: CashCloseChoice): void {
    if (this.saving() || this.counted() === null) return;
    this.saving.set(true);
    this.closeError.set('');
    this.closedNotice.set(null);
    this.api
      .createCashClose({
        counts: countRows(this.counts()),
        keptCents: choice.keptCents,
        ...(choice.note && { note: choice.note }),
      })
      .subscribe({
        next: (close) => {
          this.saving.set(false);
          this.closeOpen.set(false);
          this.closedNotice.set(close);
          this.printer.printCashClose(close);
          // The new close heads the list (the pages already shown stay) and a new period opens.
          this.closes.update((list) => [close, ...list]);
          this.reloadCurrent();
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.closeError.set(apiErrorMessage(error));
        },
      });
  }

  /** A movement was added or removed: the dialog's list gives the new totals and what is expected. */
  protected movementsChanged(movements: CashMovement[]): void {
    this.current.update((current) => {
      if (!current) return current;
      const totals = cashMovementTotals(movements);
      return {
        ...current,
        movements: totals,
        expectedCents: expectedCashCents(current.openingCents, current.totals.cashCents, totals),
      };
    });
  }

  protected loadMore(): void {
    const last = this.closes().at(-1);
    if (!last || this.loadingMore()) return;
    this.loadingMore.set(true);
    this.api.cashCloses({ limit: CLOSES_PAGE, before: last.number }).subscribe({
      next: (closes) => {
        this.loadingMore.set(false);
        this.closes.update((list) => [...list, ...closes]);
        this.hasMore.set(closes.length === CLOSES_PAGE);
      },
      error: (error: unknown) => {
        this.loadingMore.set(false);
        this.error.set(apiErrorMessage(error));
      },
    });
  }

  /** After a close: the till starts a new period, and its count starts empty. */
  private reloadCurrent(): void {
    this.api.currentCash().subscribe({
      next: (current) => {
        this.current.set(current);
        this.counts.set({});
        this.countSaved.set(false);
        this.countSavedFor.set(null);
      },
      error: (error: unknown) => this.error.set(apiErrorMessage(error)),
    });
  }

  private load(): void {
    this.loading.set(true);
    this.error.set('');
    forkJoin({
      current: this.api.currentCash(),
      closes: this.api.cashCloses({ limit: CLOSES_PAGE }),
    }).subscribe({
      next: ({ current, closes }) => {
        this.loading.set(false);
        this.current.set(current);
        this.closes.set(closes);
        this.hasMore.set(closes.length === CLOSES_PAGE);
        // The count kept in the browser, if it is of this period; a new period starts empty.
        const draft = readCountDraft(readStored(COUNT_DRAFT_KEY), this.period());
        this.counts.set(draft.counts);
        this.countSaved.set(draft.saved);
        this.countSavedFor.set(draft.expectedCents);
        this.restored.set(true);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(error));
      },
    });
  }
}
