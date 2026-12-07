import { Component, Injectable, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { CashClose, Ticket } from '@rayrecords/shared';
import { ApiClient } from '../../../core/api/api-client';
import { apiErrorMessage } from '../../../core/api/errors';
import { TICKETS_LIMIT } from './cash-logic';
import { CashTicketCells } from './cash-ticket-cells';

/**
 * The tickets of each close already loaded, so opening its row again does not ask for them again.
 * Keyed by the close as the list holds it: a close reopened or closed again is a new object, so
 * its old tickets are left behind.
 */
@Injectable()
export class CloseTicketsCache {
  readonly loaded = new WeakMap<CashClose, Ticket[]>();
}

/**
 * The tickets a close took in, under its row in the closes table: number, date, how it was paid
 * and its total, each one a link to it in Tickets. One voided after the close is still listed,
 * struck through and marked. They are loaded the first time the row opens.
 */
@Component({
  selector: 'app-cash-close-tickets',
  imports: [RouterLink, CashTicketCells],
  styles: `
    :host {
      display: block;
    }

    .head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: var(--space-2);
      margin: 0 0 var(--space-2);
      font-size: var(--text-sm);
      font-weight: 600;

      a {
        color: var(--muted);
        font-weight: 400;
      }
    }

    ul {
      max-height: 200px;
      margin: 0;
      padding: 0;
      overflow-y: auto;
      border: 1px solid var(--line);
      border-radius: var(--radius-control);
      background: var(--surface);
      list-style: none;
      overscroll-behavior: contain;
    }

    li + li {
      border-top: 1px solid var(--line-soft);
    }

    a.row {
      display: block;
      padding: var(--space-2) var(--space-3);
      color: inherit;
      font-size: var(--text-sm);
      text-decoration: none;

      &:hover {
        background: var(--row-hover);
      }
    }

    .msg {
      margin: 0;
      color: var(--muted);
      font-size: var(--text-sm);
    }
  `,
  template: `
    <p class="head">
      <span>Tickets del cierre</span>
      <a routerLink="/gestion/tickets" [queryParams]="{ cierre: close().number }">Ver en Tickets</a>
    </p>
    @if (error(); as message) {
      <p class="msg" role="alert">{{ message }}</p>
    } @else if (tickets(); as list) {
      @if (list.length) {
        <ul>
          @for (ticket of list; track ticket.id) {
            <li>
              <a class="row" routerLink="/gestion/tickets" [queryParams]="{ ticket: ticket.id }">
                <app-cash-ticket-cells [ticket]="ticket" [out]="!!ticket.voidedAt" />
              </a>
            </li>
          }
        </ul>
      } @else {
        <p class="msg">Ningún ticket.</p>
      }
    } @else {
      <p class="msg" role="status">Cargando los tickets…</p>
    }
  `,
})
export class CashCloseTickets {
  private readonly api = inject(ApiClient);
  private readonly cache = inject(CloseTicketsCache);
  readonly close = input.required<CashClose>();

  protected readonly tickets = signal<Ticket[] | null>(null);
  protected readonly error = signal('');

  constructor() {
    effect((onCleanup) => {
      const close = this.close();
      this.error.set('');
      const cached = this.cache.loaded.get(close);
      this.tickets.set(cached ?? null);
      if (cached) return;
      const request = this.api.tickets({ close: close.number, limit: TICKETS_LIMIT }).subscribe({
        // Oldest first: the order of the numbers, as the Z reads.
        next: (tickets) => {
          const list = [...tickets].reverse();
          this.cache.loaded.set(close, list);
          this.tickets.set(list);
        },
        error: (error: unknown) => this.error.set(apiErrorMessage(error)),
      });
      onCleanup(() => request.unsubscribe());
    });
  }
}
