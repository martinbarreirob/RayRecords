import { Component, computed, input, linkedSignal, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  DIFFERENCE_NOTE_THRESHOLD_CENTS,
  closeFigures,
  salesCents,
  type CurrentCash,
} from '@rayrecords/shared';
import { DialogModule } from 'primeng/dialog';
import { centsToField, eurosToCents, formatCents } from '../../../core/format';
import { Icon } from '../../../core/ui/icon';
import { NumericInput } from '../../../core/ui/numeric-input';
import { CashBalance } from './cash-balance';
import { keepPresets } from './cash-logic';

/** What the confirmation hands back: what stays in the drawer and the note of the close. */
export interface CashCloseChoice {
  keptCents: number;
  note: string;
}

/**
 * «Cerrar caja»: the confirmation of a close. It shows what should be in the drawer against what
 * was counted, asks how much stays for the next day and works out what goes to the bank. Without a
 * count, or with one made before later sales or movements, it sends to count first, and a difference over the threshold needs its reason.
 */
@Component({
  selector: 'app-cash-close-dialog',
  imports: [DialogModule, FormsModule, Icon, NumericInput, CashBalance],
  styleUrl: './cash-dialogs.scss',
  template: `
    <p-dialog
      header="Cerrar caja"
      [visible]="open()"
      (visibleChange)="$event || closed.emit()"
      [modal]="true"
      [draggable]="false"
      [style]="{ width: 'min(480px, 96vw)' }"
      [breakpoints]="{ '767px': '100vw' }"
    >
      @if (cash(); as c) {
        <div class="close-body">
          <p class="lead">
            Se {{ c.totals.tickets === 1 ? 'cierra' : 'cierran' }} {{ c.totals.tickets }}
            {{ c.totals.tickets === 1 ? 'ticket' : 'tickets' }} ({{ money(sold()) }}) y su forma de
            pago ya no podrá cambiar.
          </p>

          @if (countedCents() === null) {
            <dl class="sum-list">
              <div class="single">
                <dt>Debería haber en caja</dt>
                <dd class="num">{{ money(c.expectedCents) }}</dd>
              </div>
            </dl>
            <div class="alert warning with-action">
              <span>
                @if (countStale()) {
                  Ha habido ventas o movimientos desde el recuento: vuelve a contar.
                } @else {
                  Todavía no has contado el efectivo.
                }
              </span>
              <button type="button" class="btn sm" (click)="countRequested.emit()">
                <app-icon name="coins" />
                Contar ahora
              </button>
            </div>
          } @else {
            <app-cash-balance [expected]="c.expectedCents" [counted]="countedCents()!">
              <button countedNote type="button" class="link" (click)="countRequested.emit()">
                Volver a contar
              </button>
            </app-cash-balance>

            <div class="keep">
              <div class="field">
                <label for="cash-kept">Se deja en caja</label>
                <input
                  id="cash-kept"
                  class="input num big"
                  appNumeric="decimal"
                  inputmode="decimal"
                  autocomplete="off"
                  [attr.aria-invalid]="!keptValid() || null"
                  [ngModel]="keptText()"
                  (ngModelChange)="keptText.set($event)"
                />
                <div class="presets">
                  @for (preset of presets(); track preset.label) {
                    <button
                      type="button"
                      class="btn sm"
                      (click)="keptText.set(field(preset.cents))"
                    >
                      {{ preset.label }}
                    </button>
                  }
                </div>
              </div>
              <div class="field">
                <span>Al banco</span>
                <output class="bank num" for="cash-kept">
                  {{ keptValid() ? money(figures().withdrawnCents) : '—' }}
                </output>
                <span class="hint">Sale en el Z, para apuntarlo en el sobre.</span>
              </div>
            </div>
            @if (!keptValid()) {
              <p class="hint danger" role="alert">No se puede dejar más de lo contado.</p>
            }

            <label class="field">
              <span>
                @if (figures().noteNeeded) {
                  Motivo del descuadre (obligatorio por encima de {{ money(threshold) }})
                } @else {
                  Nota (opcional)
                }
              </span>
              <textarea
                class="textarea"
                rows="2"
                maxlength="500"
                [placeholder]="
                  figures().noteNeeded
                    ? 'Un cambio mal dado, un cobro repetido…'
                    : 'Un descuadre explicado, una incidencia…'
                "
                [ngModel]="note()"
                (ngModelChange)="note.set($event)"
              ></textarea>
            </label>
          }

          @if (error(); as message) {
            <p class="alert" role="alert">{{ message }}</p>
          }
        </div>
      }

      <ng-template #footer>
        <button type="button" class="btn" (click)="closed.emit()">Cancelar</button>
        <button type="button" class="btn primary" [disabled]="!canClose()" (click)="confirm()">
          <app-icon name="lock" />
          {{ busy() ? 'Cerrando…' : 'Cerrar e imprimir' }}
        </button>
      </ng-template>
    </p-dialog>
  `,
})
export class CashCloseDialog {
  readonly open = input(false);
  readonly cash = input<CurrentCash | null>(null);
  /** The count taken as good; `null` while the drawer has not been counted. */
  readonly countedCents = input<number | null>(null);
  /** There is a saved count, but the drawer should hold something else now: it is counted again. */
  readonly countStale = input(false);
  readonly busy = input(false);
  readonly error = input('');
  readonly confirmed = output<CashCloseChoice>();
  /** «Contar ahora» / «Volver a contar»: the page opens the count and comes back here. */
  readonly countRequested = output<void>();
  readonly closed = output<void>();

  protected readonly money = formatCents;
  protected readonly field = centsToField;
  protected readonly threshold = DIFFERENCE_NOTE_THRESHOLD_CENTS;

  /** The period of the till; a new one (after a close, or the first opening) resets the fields. */
  private readonly period = computed(() => this.cash(), {
    equal: (a, b) => (a?.lastClose?.number ?? 0) === (b?.lastClose?.number ?? 0) && !a === !b,
  });
  /** What stays in the drawer, as typed: the float of the period until it is changed. */
  protected readonly keptText = linkedSignal(() => centsToField(this.period()?.openingCents ?? 0));
  /** Going to count and back keeps what was typed; a new period starts with no note. */
  protected readonly note = linkedSignal({ source: this.period, computation: () => '' });

  protected readonly sold = computed(() => {
    const cash = this.cash();
    return cash ? salesCents(cash.totals) : 0;
  });
  protected readonly presets = computed(() => keepPresets(this.cash()?.openingCents ?? 0));
  protected readonly kept = computed(() => {
    const cents = eurosToCents(this.keptText() || '0');
    return cents !== null && cents >= 0 ? cents : null;
  });
  /** The arithmetic of the close: difference, what goes to the bank and what it requires. */
  protected readonly figures = computed(() =>
    closeFigures({
      expectedCents: this.cash()?.expectedCents ?? 0,
      countedCents: this.countedCents() ?? 0,
      keptCents: this.kept() ?? 0,
    }),
  );
  protected readonly keptValid = computed(() => this.kept() !== null && this.figures().keptValid);
  protected readonly canClose = computed(
    () =>
      !this.busy() &&
      !!this.cash() &&
      this.countedCents() !== null &&
      this.keptValid() &&
      (!this.figures().noteNeeded || !!this.note().trim()),
  );

  protected confirm(): void {
    const kept = this.kept();
    if (!this.canClose() || kept === null) return;
    this.confirmed.emit({ keptCents: kept, note: this.note().trim() });
  }
}
