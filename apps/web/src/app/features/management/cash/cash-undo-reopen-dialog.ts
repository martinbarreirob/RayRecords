import { Component, input, output } from '@angular/core';
import type { CashClose } from '@rayrecords/shared';
import { DialogModule } from 'primeng/dialog';
import { formatCents } from '../../../core/format';
import { Icon } from '../../../core/ui/icon';

/**
 * «Deshacer reapertura»: the reopened close goes back to how it was, with its tickets and its Z,
 * and the withdrawal the reopening added is gone. What was sold since stays for the next close.
 */
@Component({
  selector: 'app-cash-undo-reopen-dialog',
  imports: [DialogModule, Icon],
  styleUrl: './cash-dialogs.scss',
  template: `
    <p-dialog
      [header]="
        close() ? 'Deshacer la reapertura del cierre n.º ' + close()!.number : 'Deshacer reapertura'
      "
      [visible]="!!close()"
      (visibleChange)="$event || closed.emit()"
      [modal]="true"
      [draggable]="false"
      [style]="{ width: 'min(460px, 96vw)' }"
      [breakpoints]="{ '767px': '100vw' }"
    >
      @if (close(); as c) {
        <div class="close-body">
          <p class="lead">
            El cierre n.º {{ c.number }} vuelve a quedar como estaba, con sus
            {{ c.totals.tickets }} tickets, su arqueo y su Z. Lo vendido después queda para el
            siguiente cierre.
          </p>
          @if (c.withdrawnCents) {
            <p class="hint">
              Se borra la salida de {{ money(c.withdrawnCents) }} al banco que apuntó la reapertura.
              Para cambiar el fondo inicial o el recuento, usa después «Corregir arqueo».
            </p>
          } @else {
            <p class="hint">
              Para cambiar el fondo inicial o el recuento, usa después «Corregir arqueo».
            </p>
          }
          @if (error(); as message) {
            <p class="alert" role="alert">{{ message }}</p>
          }
        </div>
      }

      <ng-template #footer>
        <button type="button" class="btn" (click)="closed.emit()">Cancelar</button>
        <button type="button" class="btn primary" [disabled]="busy()" (click)="confirm()">
          <app-icon name="lock" />
          {{ busy() ? 'Deshaciendo…' : 'Deshacer reapertura' }}
        </button>
      </ng-template>
    </p-dialog>
  `,
})
export class CashUndoReopenDialog {
  readonly close = input<CashClose | null>(null);
  readonly busy = input(false);
  readonly error = input('');
  readonly confirmed = output<void>();
  readonly closed = output<void>();

  protected readonly money = formatCents;

  protected confirm(): void {
    if (this.busy() || !this.close()) return;
    this.confirmed.emit();
  }
}
