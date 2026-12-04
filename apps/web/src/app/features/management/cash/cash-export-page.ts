import { NgTemplateOutlet } from '@angular/common';
import {
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  DEFAULT_TIME_ZONE,
  cashExportFileName,
  isValidDateOnly,
  todayIn,
  type CashExportCell,
  type CashExportColumn,
  type CashExportKind,
  type CashExportPreview,
} from '@rayrecords/shared';
import { SelectModule } from 'primeng/select';
import { ApiClient } from '../../../core/api/api-client';
import { apiErrorMessage } from '../../../core/api/errors';
import type { Subscription } from 'rxjs';
import { formatCents, formatSignedCents } from '../../../core/format';
import { downloadBlob } from '../../../core/text-export';
import { DateField } from '../../../core/ui/date-field';
import { Icon } from '../../../core/ui/icon';
import { PageHeader } from '../../../core/ui/page-header';
import {
  EXPORT_KINDS,
  EXPORT_PERIODS,
  monthOptions,
  quarterOptions,
  rangeLabel,
  yearOptions,
  type ExportPeriodKind,
  type PeriodOption,
} from './cash-logic';

/**
 * «Caja / Exportar»: what the till did over a period as a CSV for a spreadsheet. On the left, the
 * period (a month, a quarter, a year or two dates) and what to export (the closes, the VAT by day
 * or the tickets); on the right, the figures of the period and the first rows of the file.
 */
@Component({
  selector: 'app-cash-export-page',
  imports: [NgTemplateOutlet, FormsModule, SelectModule, DateField, Icon, PageHeader],
  host: { class: 'page' },
  styleUrl: './cash-export-page.scss',
  template: `
    <app-page-header title="Exportar" crumb="Caja" crumbLink="/gestion/caja" />

    @if (error(); as message) {
      <p class="alert" role="alert">{{ message }}</p>
    }

    <div class="layout">
      <section class="card options" aria-label="Qué exportar">
        <div class="field">
          <span id="export-period">Periodo</span>
          <div class="segmented" role="group" aria-labelledby="export-period">
            @for (option of periods; track option.id) {
              <button
                type="button"
                [attr.aria-pressed]="periodKind() === option.id"
                (click)="periodKind.set(option.id)"
              >
                {{ option.label }}
              </button>
            }
          </div>
        </div>

        @if (periodKind() === 'range') {
          <div class="range">
            <div class="field">
              <label for="export-from">Desde</label>
              <app-date-field
                inputId="export-from"
                [value]="from()"
                [max]="today"
                (valueChange)="from.set($event)"
              />
            </div>
            <div class="field">
              <label for="export-to">Hasta</label>
              <app-date-field
                inputId="export-to"
                [value]="to()"
                [max]="today"
                (valueChange)="to.set($event)"
              />
            </div>
          </div>
        } @else {
          <div class="field">
            <span id="export-which">{{ pickLabel() }}</span>
            <p-select
              [options]="options()"
              optionLabel="label"
              optionValue="key"
              [ngModel]="periodKey()"
              (ngModelChange)="periodKey.set($event)"
              ariaLabelledBy="export-which"
              appendTo="body"
              styleClass="w-full"
            />
          </div>
        }

        <fieldset class="kinds">
          <legend>Contenido</legend>
          @for (option of kinds; track option.id) {
            <label class="kind">
              <input
                type="radio"
                name="export-kind"
                [value]="option.id"
                [checked]="kind() === option.id"
                (change)="kind.set(option.id)"
              />
              <span>
                <strong>{{ option.label }}</strong>
                <small>{{ option.hint }}</small>
              </span>
            </label>
          }
        </fieldset>
      </section>

      <section class="card preview" aria-labelledby="preview-title" [attr.aria-busy]="loading()">
        <header class="preview-head">
          <h2 id="preview-title">Vista previa</h2>
          <span class="muted">{{ label() }}</span>
        </header>

        @if (preview(); as p) {
          <dl class="stat-strip wrap-phone">
            <div>
              <dt>Cierres</dt>
              <dd>{{ p.stats.closes }}</dd>
            </div>
            <div>
              <dt>Tickets</dt>
              <dd>{{ p.stats.tickets }}</dd>
            </div>
            <div>
              <dt>Total</dt>
              <dd>{{ money(p.stats.totalCents) }}</dd>
            </div>
            <div>
              <dt>Cuota de IVA</dt>
              <dd>{{ money(p.stats.vatCents) }}</dd>
            </div>
          </dl>

          @if (p.rowCount) {
            <div class="rows">
              <table class="table">
                <thead>
                  <tr>
                    @for (column of p.columns; track $index) {
                      <th scope="col" [class.num]="column.kind !== 'text'">{{ column.label }}</th>
                    }
                  </tr>
                </thead>
                <tbody>
                  @for (row of p.rows; track $index) {
                    <tr>
                      <ng-container
                        *ngTemplateOutlet="cells; context: { $implicit: row, columns: p.columns }"
                      />
                    </tr>
                  }
                  @if (p.rowCount > p.rows.length) {
                    <tr>
                      <td class="more" [attr.colspan]="p.columns.length">
                        … {{ p.rowCount - p.rows.length }} filas más
                      </td>
                    </tr>
                  }
                </tbody>
                @if (p.footer.length) {
                  <tfoot>
                    @for (row of p.footer; track $index) {
                      <tr>
                        <ng-container
                          *ngTemplateOutlet="cells; context: { $implicit: row, columns: p.columns }"
                        />
                      </tr>
                    }
                  </tfoot>
                }
              </table>
            </div>
          } @else {
            <p class="empty">Nada que exportar en esos días.</p>
          }
        } @else if (loading()) {
          <p class="sr-only" role="status">Cargando la vista previa…</p>
          <div class="skel" aria-hidden="true">
            @for (width of [100, 80, 90]; track $index) {
              <span class="skeleton line" [style.width.%]="width"></span>
            }
          </div>
        } @else if (!valid()) {
          <p class="empty">Elige dos fechas, la primera antes que la segunda.</p>
        }

        <footer class="preview-foot">
          <span class="muted num">{{ fileName() }}</span>
          <button
            type="button"
            class="btn primary"
            [disabled]="!preview()?.rowCount || downloading()"
            (click)="download()"
          >
            <app-icon name="download" />
            {{ downloading() ? 'Descargando…' : 'Descargar CSV' }}
          </button>
        </footer>
      </section>
    </div>

    <ng-template #cells let-row let-columns="columns">
      @for (cell of row; track $index) {
        <td [class.num]="columns[$index]?.kind !== 'text'">
          {{ show(cell, columns[$index]?.kind) }}
        </td>
      }
    </ng-template>
  `,
})
export class CashExportPage {
  private readonly api = inject(ApiClient);

  protected readonly money = formatCents;
  protected readonly periods = EXPORT_PERIODS;
  protected readonly kinds = EXPORT_KINDS;
  protected readonly today = todayIn(DEFAULT_TIME_ZONE);

  private readonly months = monthOptions(this.today);
  private readonly quarters = quarterOptions(this.today);
  private readonly years = yearOptions(this.today);

  protected readonly periodKind = signal<ExportPeriodKind>('month');
  protected readonly options = computed<PeriodOption[]>(() => {
    const kind = this.periodKind();
    return kind === 'quarter' ? this.quarters : kind === 'year' ? this.years : this.months;
  });
  /** The month, quarter or year picked; changing the kind of period picks its newest one. */
  protected readonly periodKey = linkedSignal(() => this.options()[0]!.key);
  protected readonly from = signal(this.months[0]!.from);
  protected readonly to = signal(this.today);
  protected readonly kind = signal<CashExportKind>('closes');

  protected readonly preview = signal<CashExportPreview | null>(null);
  protected readonly loading = signal(false);
  protected readonly downloading = signal(false);
  protected readonly error = signal('');

  protected readonly pickLabel = computed(
    () => this.periods.find((period) => period.id === this.periodKind())?.label ?? '',
  );

  /** The days asked for, or `null` while the two dates do not make a range. */
  private readonly days = computed<{ from: string; to: string; key: string; label: string } | null>(
    () => {
      if (this.periodKind() === 'range') {
        const from = this.from();
        const to = this.to();
        if (!isValidDateOnly(from) || !isValidDateOnly(to) || from > to) return null;
        return { from, to, key: `${from}_${to}`, label: rangeLabel(from, to) };
      }
      const option = this.options().find((o) => o.key === this.periodKey())!;
      return { from: option.from, to: option.to, key: option.key, label: option.label };
    },
  );
  protected readonly valid = computed(() => this.days() !== null);
  protected readonly label = computed(() => this.days()?.label ?? '');
  protected readonly fileName = computed(() => {
    const days = this.days();
    return days ? cashExportFileName(this.kind(), days.key) : '';
  });

  /** The preview on its way: a newer one cancels it, so a slow answer never replaces it. */
  private request?: Subscription;

  constructor() {
    effect(() => {
      const days = this.days();
      const kind = this.kind();
      untracked(() => this.load(days, kind));
    });
    inject(DestroyRef).onDestroy(() => this.request?.unsubscribe());
  }

  /** A cell as the preview shows it; the file itself writes plain numbers. */
  protected show(cell: CashExportCell, kind: CashExportColumn['kind'] | undefined): string {
    if (cell === null) return '';
    if (typeof cell === 'string') return cell;
    if (kind === 'int') return String(cell);
    return kind === 'signed' ? formatSignedCents(cell) : formatCents(cell);
  }

  protected download(): void {
    const days = this.days();
    if (!days || this.downloading()) return;
    const name = this.fileName();
    this.downloading.set(true);
    this.error.set('');
    this.api.cashExport({ kind: this.kind(), from: days.from, to: days.to }).subscribe({
      next: (blob) => {
        this.downloading.set(false);
        downloadBlob(name, blob);
      },
      error: (error: unknown) => {
        this.downloading.set(false);
        this.error.set(apiErrorMessage(error));
      },
    });
  }

  private load(days: { from: string; to: string } | null, kind: CashExportKind): void {
    this.request?.unsubscribe();
    this.error.set('');
    if (!days) {
      this.preview.set(null);
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    this.request = this.api.cashExportPreview({ kind, from: days.from, to: days.to }).subscribe({
      next: (preview) => {
        this.loading.set(false);
        this.preview.set(preview);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.preview.set(null);
        this.error.set(apiErrorMessage(error));
      },
    });
  }
}
