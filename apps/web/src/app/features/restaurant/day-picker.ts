import {
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { addDays } from '@rayrecords/shared';
import { Icon } from '../../core/ui/icon';
import {
  longDayLabel,
  monthGrid,
  monthTitle,
  shiftMonth,
  shortDayLabel,
} from './reservations-logic';

const WEEKDAY_HEADS = [
  { short: 'L', long: 'lunes' },
  { short: 'M', long: 'martes' },
  { short: 'X', long: 'miércoles' },
  { short: 'J', long: 'jueves' },
  { short: 'V', long: 'viernes' },
  { short: 'S', long: 'sábado' },
  { short: 'D', long: 'domingo' },
];

/** Days in a `YYYY-MM` month. */
function daysIn(month: string): number {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * The day of a screen in its header: small chevrons for the day before and after, one button with
 * the date («Jue 10 dic») that opens a month calendar under it, and «Hoy» while another day is shown.
 *
 * The calendar is a small popover of our own (like the period picker of Gastos), not PrimeNG: the
 * arrows move a day or a week, Page Up and Page Down a month, Home and End to the start and end of
 * the week, Enter picks, Escape closes and gives the focus back to the button. A click outside closes.
 */
@Component({
  selector: 'app-day-picker',
  imports: [Icon],
  host: {
    class: 'day-picker',
    '(document:click)': 'onDocumentClick($event)',
  },
  styles: `
    @use '../../core/ui/breakpoints' as bp;

    :host {
      position: relative;
      display: inline-flex;
      align-items: center;
      gap: var(--space-1);
    }

    .trigger {
      gap: var(--space-2);
      min-width: 7.5rem;
      font-weight: 500;
      font-variant-numeric: tabular-nums;

      app-icon {
        color: var(--muted);
      }
    }

    .pop {
      position: absolute;
      top: calc(100% + var(--space-1));
      right: 0;
      z-index: var(--z-popover);
      width: 17rem;
      padding: var(--space-3);
      border: 1px solid var(--line);
      border-radius: var(--radius-lg);
      background: var(--surface);
      box-shadow: var(--shadow-md);
    }

    .head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: var(--space-2);

      strong {
        font-size: var(--text-sm);
        font-weight: 600;
      }

      strong::first-letter {
        text-transform: uppercase;
      }
    }

    table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
    }

    th {
      padding-bottom: var(--space-1);
      color: var(--muted);
      font-size: var(--text-xs);
      font-weight: 500;
      text-align: center;
    }

    td {
      padding: 1px;
      text-align: center;
    }

    .day {
      width: 100%;
      aspect-ratio: 1;
      padding: 0;
      border: 1px solid transparent;
      border-radius: var(--radius-pill);
      background: none;
      color: var(--text);
      font: inherit;
      font-size: var(--text-sm);
      font-variant-numeric: tabular-nums;
      cursor: pointer;

      &:hover {
        background: var(--surface-2);
      }

      &.out {
        color: var(--muted);
      }

      &[aria-current='date'] {
        border-color: var(--line-strong);
        font-weight: 600;
      }

      &[aria-pressed='true'] {
        border-color: var(--accent);
        background: var(--accent);
        color: var(--on-accent);
      }
    }

    @include bp.below(tablet) {
      .step,
      .today {
        min-width: var(--touch-target);
        min-height: var(--touch-target);
      }

      .trigger {
        min-height: var(--touch-target);
      }

      .day {
        min-height: 2.25rem;
      }
    }
  `,
  template: `
    <button
      type="button"
      class="btn ghost icon sm step"
      aria-label="Día anterior"
      title="Día anterior"
      (click)="shift(-1)"
    >
      <app-icon name="chevron-left" />
    </button>
    <button
      #trigger
      type="button"
      class="btn sm trigger"
      aria-haspopup="dialog"
      [attr.aria-expanded]="open()"
      [attr.aria-label]="'Elegir fecha: ' + longLabel()"
      (click)="toggle()"
    >
      <app-icon name="calendar" />
      <span>{{ shortLabel() }}</span>
    </button>
    <button
      type="button"
      class="btn ghost icon sm step"
      aria-label="Día siguiente"
      title="Día siguiente"
      (click)="shift(1)"
    >
      <app-icon name="chevron-right" />
    </button>
    @if (value() !== today()) {
      <button type="button" class="btn ghost sm today" (click)="pick(today())">Hoy</button>
    }

    @if (open()) {
      <div class="pop" role="dialog" aria-label="Elegir fecha" (keydown)="onKeydown($event)">
        <div class="head">
          <button
            type="button"
            class="btn ghost icon sm"
            aria-label="Mes anterior"
            (click)="moveMonth(-1)"
          >
            <app-icon name="chevron-left" />
          </button>
          <strong aria-live="polite">{{ title() }}</strong>
          <button
            type="button"
            class="btn ghost icon sm"
            aria-label="Mes siguiente"
            (click)="moveMonth(1)"
          >
            <app-icon name="chevron-right" />
          </button>
        </div>
        <table [attr.aria-label]="title()">
          <thead>
            <tr>
              @for (head of weekdayHeads; track head.long) {
                <th scope="col" [attr.abbr]="head.long">{{ head.short }}</th>
              }
            </tr>
          </thead>
          <tbody>
            @for (week of weeks(); track week[0]!.date) {
              <tr>
                @for (day of week; track day.date) {
                  <td>
                    <button
                      type="button"
                      class="day"
                      [class.out]="!day.inMonth"
                      [attr.data-date]="day.date"
                      [attr.aria-label]="dayLabel(day.date)"
                      [attr.aria-pressed]="day.date === value()"
                      [attr.aria-current]="day.date === today() ? 'date' : null"
                      [tabIndex]="day.date === focusDate() ? 0 : -1"
                      (click)="pick(day.date)"
                    >
                      {{ dayNumber(day.date) }}
                    </button>
                  </td>
                }
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
  `,
})
export class DayPicker {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly trigger = viewChild.required<ElementRef<HTMLButtonElement>>('trigger');

  /** The day shown, `YYYY-MM-DD`. */
  readonly value = input.required<string>();
  readonly today = input.required<string>();
  readonly valueChange = output<string>();

  protected readonly weekdayHeads = WEEKDAY_HEADS;
  protected readonly open = signal(false);
  /** The month on the calendar, `YYYY-MM`. */
  protected readonly month = signal('');
  /** The day that holds the keyboard focus inside the calendar. */
  protected readonly focusDate = signal('');

  protected readonly shortLabel = computed(() => shortDayLabel(this.value()));
  protected readonly longLabel = computed(() => longDayLabel(this.value()));
  protected readonly title = computed(() => (this.month() ? monthTitle(this.month()) : ''));
  protected readonly weeks = computed(() => (this.month() ? monthGrid(this.month()) : []));

  protected dayLabel(date: string): string {
    return longDayLabel(date);
  }

  protected dayNumber(date: string): number {
    return Number(date.slice(8));
  }

  protected shift(days: number): void {
    this.valueChange.emit(addDays(this.value(), days));
  }

  protected toggle(): void {
    if (this.open()) {
      this.close();
      return;
    }
    this.month.set(this.value().slice(0, 7));
    this.focusDate.set(this.value());
    this.open.set(true);
    this.focusDay();
  }

  protected pick(date: string): void {
    const wasOpen = this.open();
    this.open.set(false);
    if (date !== this.value()) this.valueChange.emit(date);
    if (wasOpen) this.trigger().nativeElement.focus();
  }

  protected moveMonth(n: number): void {
    const month = shiftMonth(this.month(), n);
    this.month.set(month);
    // The focus follows to the same day of that month (or its last day).
    const day = Math.min(Number(this.focusDate().slice(8)), daysIn(month));
    this.focusDate.set(`${month}-${String(day).padStart(2, '0')}`);
  }

  private close(): void {
    this.open.set(false);
  }

  protected onDocumentClick(event: Event): void {
    if (this.open() && !this.host.nativeElement.contains(event.target as Node)) this.close();
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.close();
      this.trigger().nativeElement.focus();
      return;
    }
    if (!(event.target as HTMLElement).classList.contains('day')) return;
    const focus = this.focusDate();
    const weekday = (new Date(`${focus}T00:00:00Z`).getUTCDay() + 6) % 7;
    const moves: Record<string, () => string> = {
      ArrowLeft: () => addDays(focus, -1),
      ArrowRight: () => addDays(focus, 1),
      ArrowUp: () => addDays(focus, -7),
      ArrowDown: () => addDays(focus, 7),
      Home: () => addDays(focus, -weekday),
      End: () => addDays(focus, 6 - weekday),
    };
    if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      this.moveMonth(event.key === 'PageUp' ? -1 : 1);
      this.focusDay();
      return;
    }
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    const next = move();
    this.focusDate.set(next);
    if (!next.startsWith(this.month())) this.month.set(next.slice(0, 7));
    this.focusDay();
  }

  /** Puts the focus on the day that holds it, once the calendar is drawn. */
  private focusDay(): void {
    afterNextRender(
      () => {
        this.host.nativeElement
          .querySelector<HTMLButtonElement>(`.day[data-date="${this.focusDate()}"]`)
          ?.focus();
      },
      { injector: this.injector },
    );
  }
}
