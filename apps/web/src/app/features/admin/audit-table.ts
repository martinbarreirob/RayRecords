import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { AuditEvent } from '@rayrecords/shared';
import { formatDateTime } from '../../core/format';
import { actionLabel, actionTone, actorLabel, detailLines, targetLabel } from './audit-logic';

/**
 * Events of the audit log as a table: when, the action, who did it, to whom, the extra facts and
 * where from. The activity screen and the user page share it; `compact` drops the address column.
 */
@Component({
  selector: 'app-audit-table',
  imports: [RouterLink],
  styles: `
    :host {
      display: block;
      overflow-x: auto;
    }

    .table td {
      vertical-align: top;
    }

    .when {
      white-space: nowrap;
    }

    .details {
      display: flex;
      flex-direction: column;
      gap: 2px;
      color: var(--muted);
      font-size: var(--text-xs);
    }

    .muted {
      color: var(--muted);
    }

    a {
      color: inherit;
      text-decoration: underline;
      text-decoration-color: var(--line-strong);
      text-underline-offset: 2px;
    }

    @media (width <= 767px) {
      .c-ip,
      .c-details {
        display: none;
      }
    }
  `,
  template: `
    <table class="table">
      <thead>
        <tr>
          <th scope="col">Fecha</th>
          <th scope="col">Acción</th>
          <th scope="col">Quién</th>
          <th scope="col">A quién</th>
          <th scope="col" class="c-details">Detalles</th>
          @if (!compact()) {
            <th scope="col" class="c-ip">Dirección IP</th>
          }
        </tr>
      </thead>
      <tbody>
        @for (event of events(); track event.id) {
          <tr class="event">
            <td class="when">{{ when(event.at) }}</td>
            <td>
              <span [class]="'badge ' + tone(event)">{{ label(event) }}</span>
            </td>
            <td>
              @if (event.actorId && event.actorUsername) {
                <a [routerLink]="['/admin/usuarios', event.actorId]">{{ actor(event) }}</a>
              } @else {
                <span class="muted">{{ actor(event) }}</span>
              }
            </td>
            <td>
              @if (target(event); as name) {
                @if (event.targetId && event.targetUsername) {
                  <a [routerLink]="['/admin/usuarios', event.targetId]">{{ name }}</a>
                } @else {
                  <span class="muted">{{ name }}</span>
                }
              }
            </td>
            <td class="c-details">
              <span class="details">
                @for (line of details(event); track $index) {
                  <span>{{ line }}</span>
                }
              </span>
            </td>
            @if (!compact()) {
              <td class="c-ip muted">{{ event.ip ?? '—' }}</td>
            }
          </tr>
        }
      </tbody>
    </table>
  `,
})
export class AuditTable {
  readonly events = input.required<readonly AuditEvent[]>();
  readonly compact = input(false);

  protected readonly when = formatDateTime;
  protected readonly details = detailLines;
  protected readonly actor = actorLabel;
  protected readonly target = targetLabel;

  protected label(event: AuditEvent): string {
    return actionLabel(event.action);
  }

  protected tone(event: AuditEvent): string {
    return actionTone(event.action);
  }
}
