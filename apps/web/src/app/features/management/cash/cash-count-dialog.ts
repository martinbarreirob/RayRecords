import { Component, computed, input, model, output } from '@angular/core';
import { countedCents } from '@rayrecords/shared';
import { DialogModule } from 'primeng/dialog';
import { CashBalance } from './cash-balance';
import { CashCountGrid } from './cash-count-grid';
import { countRows, type CountState } from './cash-logic';

/**
 * «Contar efectivo»: the drawer note by note and coin by coin, against what it should hold. The
 * count is the page's (it keeps it across a reload); this dialog edits it and says when it is
 * taken as good with «Guardar recuento».
 */
@Component({
  selector: 'app-cash-count-dialog',
  imports: [DialogModule, CashBalance, CashCountGrid],
  styleUrl: './cash-dialogs.scss',
  template: `
    <p-dialog
      header="Contar efectivo"
      [visible]="open()"
      (visibleChange)="$event || closed.emit()"
      [modal]="true"
      [draggable]="false"
      [style]="{ width: 'min(620px, 96vw)' }"
      [breakpoints]="{ '767px': '100vw' }"
    >
      <app-cash-count-grid [counts]="counts()" (countsChange)="counts.set($event)" />

      <app-cash-balance [expected]="expectedCents()" [counted]="counted()">
        <small expectedNote class="sum-hint">(fondo + efectivo ± movimientos)</small>
      </app-cash-balance>

      <ng-template #footer>
        <button
          type="button"
          class="btn ghost zero"
          [disabled]="!counted()"
          (click)="counts.set({})"
        >
          Poner a cero
        </button>
        <button type="button" class="btn" (click)="closed.emit()">Cancelar</button>
        <button type="button" class="btn primary" id="cash-count-save" (click)="saved.emit()">
          Guardar recuento
        </button>
      </ng-template>
    </p-dialog>
  `,
})
export class CashCountDialog {
  readonly open = input(false);
  /** What the drawer should hold: the float, the cash taken and the movements. */
  readonly expectedCents = input(0);
  /** How many of each note and coin: the page's count, edited here. */
  readonly counts = model<CountState>({});
  /** «Guardar recuento»: the count stands. */
  readonly saved = output<void>();
  readonly closed = output<void>();

  protected readonly counted = computed(() => countedCents(countRows(this.counts())));
}
