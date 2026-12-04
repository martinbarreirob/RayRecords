import { Component, computed, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { countedCents } from '@rayrecords/shared';
import { DialogModule } from 'primeng/dialog';
import { denominationLabel, formatCents } from '../../../core/format';
import { NumericInput } from '../../../core/ui/numeric-input';
import { CashBalance } from './cash-balance';
import {
  COINS,
  NOTES,
  countRows,
  nextDenomination,
  quantityFrom,
  type CountState,
} from './cash-logic';

/**
 * «Contar efectivo»: the drawer note by note and coin by coin, against what it should hold. The
 * count is the page's (it keeps it across a reload); this dialog edits it and says when it is
 * taken as good with «Guardar recuento».
 */
@Component({
  selector: 'app-cash-count-dialog',
  imports: [DialogModule, FormsModule, NumericInput, CashBalance],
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
      <div class="denoms">
        @for (group of groups; track group.label) {
          <fieldset class="denom-group">
            <legend>{{ group.label }}</legend>
            @for (cents of group.values; track cents) {
              <label class="denom">
                <span class="denom-value">{{ denomination(cents) }}</span>
                <input
                  class="input num"
                  appNumeric="integer"
                  inputmode="numeric"
                  autocomplete="off"
                  [id]="'cash-count-' + cents"
                  [attr.aria-label]="'Cantidad de ' + denomination(cents)"
                  [ngModel]="counts()[cents] || null"
                  (ngModelChange)="setCount(cents, $event)"
                  (focus)="select($event)"
                  (keydown.enter)="next($event, cents)"
                />
                <span class="denom-sum num" [class.muted]="!counts()[cents]">
                  {{ money((counts()[cents] ?? 0) * cents) }}
                </span>
              </label>
            }
          </fieldset>
        }
      </div>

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

  protected readonly money = formatCents;
  protected readonly denomination = denominationLabel;
  protected readonly groups = [
    { label: 'Billetes', values: NOTES },
    { label: 'Monedas', values: COINS },
  ];

  protected readonly counted = computed(() => countedCents(countRows(this.counts())));

  protected setCount(cents: number, value: unknown): void {
    const quantity = quantityFrom(value);
    this.counts.update((counts) => ({ ...counts, [cents]: quantity }));
  }

  /** A quantity box selects what it holds on focus, so typing replaces it. */
  protected select(event: FocusEvent): void {
    (event.target as HTMLInputElement).select();
  }

  /** Enter goes to the next note or coin, and from the last one to «Guardar recuento». */
  protected next(event: Event, cents: number): void {
    event.preventDefault();
    const following = nextDenomination(cents);
    const id = following === null ? 'cash-count-save' : `cash-count-${following}`;
    document.getElementById(id)?.focus();
  }
}
