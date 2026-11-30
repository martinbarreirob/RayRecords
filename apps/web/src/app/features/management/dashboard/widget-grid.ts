import { NgTemplateOutlet } from '@angular/common';
import {
  Component,
  ElementRef,
  Injector,
  TemplateRef,
  afterNextRender,
  computed,
  contentChild,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
  type OnDestroy,
} from '@angular/core';
import { DASHBOARD_MAX_H, DASHBOARD_MAX_W, type DashboardTile as Tile } from '@rayrecords/shared';
import { QUERIES } from '../../../core/ui/breakpoints';
import { Icon } from '../../../core/ui/icon';
import { DRAG_THRESHOLD, trackPointerDrag } from '../../../core/ui/pointer-drag';
import { injectMediaQuery, prefersReducedMotion } from '../../../core/ui/viewport';
import {
  cellNear,
  cellOrigin,
  gridMetrics,
  moveTile,
  packTiles,
  resizeTile,
  sameTiles,
  shiftTile,
  sizeAfterDrag,
  sizeLabel,
  type GridMetrics,
  type Placed,
  type TileSize,
} from '../../lists/tile-layout';
import { WIDGET_COLUMNS, WIDGET_ROW } from './widget-layout';

/** How long the widgets take to glide to their new place, and how. */
const GLIDE_MS = 320;
const GLIDE_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
/** Name of the glide animations, to tell them from any other. */
const GLIDE = 'widget-glide';
const MAX = { w: DASHBOARD_MAX_W, h: DASHBOARD_MAX_H };

/** A gesture in progress: a widget being moved or resized. */
interface Gesture {
  kind: 'move' | 'resize';
  id: Tile['id'];
  /** The arrangement when it started: what Escape goes back to. */
  from: Tile[];
  size: TileSize;
  metrics: GridMetrics;
  /** Corner of the grid in the window; it moves when the page scrolls. */
  left: number;
  top: number;
  /** Pointer at the start, from the corner of the grid. */
  startX: number;
  startY: number;
  /** Pointer at the start, from the corner of the widget. */
  grabX: number;
  grabY: number;
  moved: boolean;
  /** What the pointer last asked for: the arrangement is only worked out again when it changes. */
  asked: string;
  stop: () => void;
}

/**
 * The grid of the dashboard: four columns (two on a tablet, one on a phone) and equal rows where
 * each widget takes one to four columns and one to three rows. It works like the mosaic of the
 * lists screen and shares its packing (`tile-layout.ts`): while `editing`, a widget is dragged to
 * another place, resized from its corner or taken off with its cross, and the rest flow into the
 * room there is. With the keyboard, the arrows change the order of the focused widget, Shift +
 * arrows its size and Supr takes it off. What a widget shows is the host's: it is drawn with the
 * template projected into the grid, which receives the tile.
 */
@Component({
  selector: 'app-widget-grid',
  imports: [NgTemplateOutlet, Icon],
  styleUrl: './widget-grid.scss',
  template: `
    <ul
      #grid
      class="grid"
      aria-label="Widgets del dashboard"
      [class.editing]="editing()"
      [class.dragging]="lifted() !== null"
      [style.--cols]="columns()"
      [style.--tile-row]="rowHeight"
    >
      @if (slot(); as at) {
        <li
          class="slot"
          aria-hidden="true"
          [style.grid-column]="at.column"
          [style.grid-row]="at.row"
        ></li>
      }
      @for (cell of cells(); track cell.tile.id) {
        <li
          class="cell"
          [attr.data-tile]="cell.tile.id"
          [style.grid-column]="cell.column"
          [style.grid-row]="cell.row"
          [style.transform]="lifted() === cell.tile.id ? liftTransform() : null"
          [class.lifted]="lifted() === cell.tile.id"
          [class.landing]="landing() === cell.tile.id"
          [class.sizing]="sizing() === cell.tile.id"
          [attr.tabindex]="editing() ? 0 : null"
          [attr.aria-label]="editing() ? cell.help : null"
          (pointerdown)="onPress($event, cell.tile, 'move')"
          (keydown)="onKey($event, cell.tile)"
        >
          <div class="content">
            <ng-container
              *ngTemplateOutlet="widget(); context: { $implicit: cell.tile, tile: cell.tile }"
            />
          </div>
          @if (editing()) {
            <button
              type="button"
              class="remove"
              [attr.aria-label]="'Quitar ' + cell.name"
              (pointerdown)="$event.stopPropagation()"
              (click)="remove(cell.tile)"
            >
              <app-icon name="x" />
            </button>
            <span class="size" aria-hidden="true">{{ cell.size }}</span>
            <span
              class="resize"
              aria-hidden="true"
              (pointerdown)="onPress($event, cell.tile, 'resize')"
            ></span>
          }
        </li>
      }
    </ul>
    <span class="sr-only" aria-live="polite">{{ announcement() }}</span>
  `,
})
export class WidgetGrid implements OnDestroy {
  /** The arrangement: every widget to show, in order, with its size. */
  readonly tiles = input.required<readonly Tile[]>();
  /** The name of each widget, for the screen reader. */
  readonly names = input.required<Record<Tile['id'], string>>();
  /** Widgets can be moved, resized and taken off; their links do nothing meanwhile. */
  readonly editing = input(false);
  /** The user arranged the widgets: the new arrangement, whole. */
  readonly tilesChange = output<Tile[]>();

  /** How a widget is drawn; it receives the tile. */
  protected readonly widget = contentChild.required(TemplateRef);

  private readonly injector = inject(Injector);
  private readonly grid = viewChild.required<ElementRef<HTMLElement>>('grid');

  protected readonly rowHeight = `${WIDGET_ROW}px`;

  /** Columns the window has room for. */
  private readonly phone = injectMediaQuery(QUERIES.phone);
  private readonly tablet = injectMediaQuery(QUERIES.tablet);
  protected readonly columns = computed(() =>
    this.phone() ? 1 : this.tablet() ? 2 : WIDGET_COLUMNS,
  );

  /** The arrangement on screen: the saved one, or the one a gesture is trying out. */
  private readonly working = linkedSignal<Tile[]>(() => [...this.tiles()]);
  private readonly placed = computed(() => packTiles(this.working(), this.columns()));

  /** Each widget with what the template shows of it; worked out once per arrangement. */
  protected readonly cells = computed(() =>
    this.placed().map((tile) => {
      const size = sizeLabel(tile);
      const name = this.names()[tile.id];
      return {
        tile,
        size,
        name,
        column: `${tile.col + 1} / span ${tile.w}`,
        row: `${tile.row + 1} / span ${tile.h}`,
        help: `${name}, tamaño ${size}. Flechas para cambiar el orden, Mayúsculas y flechas para cambiar el tamaño, Suprimir para quitarlo.`,
      };
    }),
  );

  /** The widget following the pointer, and where its corner is (from the corner of the grid). */
  protected readonly lifted = signal<string | null>(null);
  private readonly liftAt = signal({ x: 0, y: 0 });
  /** The widget that has just been dropped: it stays above the rest while it settles. */
  protected readonly landing = signal<string | null>(null);
  protected readonly sizing = signal<string | null>(null);
  private readonly metrics = signal<GridMetrics | null>(null);
  protected readonly announcement = signal('');

  /** The gap the lifted widget will drop into. */
  protected readonly slot = computed(() => {
    const id = this.lifted();
    return this.cells().find((cell) => cell.tile.id === id) ?? null;
  });

  /** The lifted widget stays in its gap of the grid and is carried to the pointer from there. */
  protected readonly liftTransform = computed(() => {
    const cell = this.slot();
    const metrics = this.metrics();
    if (!cell || !metrics) return null;
    const origin = cellOrigin(cell.tile, metrics);
    const at = this.liftAt();
    return `translate3d(${at.x - origin.x}px, ${at.y - origin.y}px, 0)`;
  });

  private gesture: Gesture | null = null;
  private lastPointer: { clientX: number; clientY: number } | null = null;
  private landingTimer: ReturnType<typeof setTimeout> | undefined;

  ngOnDestroy(): void {
    this.gesture?.stop();
    clearTimeout(this.landingTimer);
  }

  // ---------- Pointer ----------

  protected onPress(event: PointerEvent, tile: Placed<Tile>, kind: Gesture['kind']): void {
    if (!this.editing() || event.button !== 0 || !event.isPrimary) return;
    // The corner belongs to the widget: its press must not start a move too.
    event.stopPropagation();
    this.gesture?.stop();
    const el = this.grid().nativeElement;
    const grid = el.getBoundingClientRect();
    const cell = (event.currentTarget as HTMLElement).closest('.cell')!.getBoundingClientRect();
    this.lastPointer = event;
    this.gesture = {
      kind,
      id: tile.id,
      from: this.working(),
      size: { w: tile.w, h: tile.h },
      metrics: gridMetrics(
        grid.width,
        this.columns(),
        parseFloat(getComputedStyle(el).columnGap) || 0,
        WIDGET_ROW,
      ),
      left: grid.left,
      top: grid.top,
      startX: event.clientX - grid.left,
      startY: event.clientY - grid.top,
      grabX: event.clientX - cell.left,
      grabY: event.clientY - cell.top,
      moved: false,
      asked: '',
      stop: trackPointerDrag({
        move: (e) => {
          this.lastPointer = e;
          this.advance();
        },
        // The page scrolled under the pointer: the grid is somewhere else in the window.
        reflow: () => {
          const box = el.getBoundingClientRect();
          if (this.gesture) Object.assign(this.gesture, { left: box.left, top: box.top });
          this.advance();
        },
        end: (commit) => this.finish(commit),
      }),
    };
  }

  private advance(): void {
    const gesture = this.gesture;
    const pointer = this.lastPointer;
    if (!gesture || !pointer) return;
    const { metrics } = gesture;
    const x = pointer.clientX - gesture.left;
    const y = pointer.clientY - gesture.top;
    const dx = x - gesture.startX;
    const dy = y - gesture.startY;
    if (!gesture.moved && Math.abs(dx) + Math.abs(dy) < DRAG_THRESHOLD) return;
    if (!gesture.moved) {
      gesture.moved = true;
      this.metrics.set(metrics);
    }

    if (gesture.kind === 'resize') {
      this.sizing.set(gesture.id);
      const size = sizeAfterDrag(gesture.size, dx, dy, metrics, MAX);
      if (this.asks(gesture, `${size.w}x${size.h}`)) {
        this.rearrange(resizeTile(this.working(), gesture.id, size, MAX), gesture.id);
      }
      return;
    }

    const corner = { x: x - gesture.grabX, y: y - gesture.grabY };
    this.liftAt.set(corner);
    this.lifted.set(gesture.id);
    const target = cellNear(corner, gesture.size.w, metrics);
    if (this.asks(gesture, `${target.col},${target.row}`)) {
      this.rearrange(moveTile(this.working(), gesture.id, target, metrics.columns));
    }
  }

  /** True when the pointer asks for something new; most moves stay inside the same cell. */
  private asks(gesture: Gesture, what: string): boolean {
    if (gesture.asked === what) return false;
    gesture.asked = what;
    return true;
  }

  private finish(commit: boolean): void {
    const gesture = this.gesture;
    this.gesture = null;
    this.lastPointer = null;
    if (!gesture?.moved) return;
    // The dropped widget glides from where the pointer left it to its gap, like the rest.
    const before = this.measureCells();
    if (!commit) this.working.set(gesture.from);
    this.lifted.set(null);
    this.sizing.set(null);
    clearTimeout(this.landingTimer);
    this.landing.set(gesture.id);
    this.landingTimer = setTimeout(() => this.landing.set(null), GLIDE_MS);
    this.glideFrom(before);
    if (commit && !sameTiles(this.working(), gesture.from)) this.save(gesture.id);
  }

  // ---------- Keyboard ----------

  protected onKey(event: KeyboardEvent, tile: Placed<Tile>): void {
    if (!this.editing() || event.target !== event.currentTarget) return;
    if (event.key === 'Delete') {
      event.preventDefault();
      this.remove(tile);
      return;
    }
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const step = arrows[event.key];
    if (!step || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const [dx, dy] = step;
    // The size as it is now, not as it was last drawn: keys can come faster than renders.
    const now = this.working().find((t) => t.id === tile.id) ?? tile;
    const next = event.shiftKey
      ? resizeTile(this.working(), tile.id, { w: now.w + dx, h: now.h + dy }, MAX)
      : shiftTile(this.working(), tile.id, dx + dy < 0 ? -1 : 1);
    if (sameTiles(next, this.working())) return;
    this.rearrange(next);
    this.save(tile.id);
    // The widget changes place in the document: it keeps the focus.
    afterNextRender(
      () =>
        this.cellElements()
          .find((el) => el.dataset['tile'] === tile.id)
          ?.focus(),
      { injector: this.injector },
    );
  }

  /** Takes a widget off the dashboard; it can be put back from the widget list. */
  protected remove(tile: Tile): void {
    const name = this.names()[tile.id];
    this.rearrange(this.working().filter((t) => t.id !== tile.id));
    this.announcement.set(`${name}: quitado del dashboard`);
    this.tilesChange.emit(this.working());
  }

  // ---------- Arrangement and its animation ----------

  private save(id: string): void {
    const tiles = this.working();
    const index = tiles.findIndex((tile) => tile.id === id);
    const cell = this.cells().find((c) => c.tile.id === id);
    if (cell) {
      this.announcement.set(
        `${cell.name}: posición ${index + 1} de ${tiles.length}, tamaño ${cell.size}`,
      );
    }
    this.tilesChange.emit(tiles);
  }

  private cellElements(): HTMLElement[] {
    return Array.from(this.grid().nativeElement.querySelectorAll<HTMLElement>('.cell'));
  }

  /** Where each widget is on screen right now; `null` when nothing is going to glide. */
  private measureCells(): Map<string, DOMRect> | null {
    if (prefersReducedMotion()) return null;
    return new Map(
      this.cellElements().map((el) => [el.dataset['tile']!, el.getBoundingClientRect()]),
    );
  }

  /** Shows another arrangement; every widget glides from where it was. */
  private rearrange(next: Tile[], _sized?: string): void {
    if (sameTiles(next, this.working())) return;
    const before = this.measureCells();
    this.working.set(next);
    this.glideFrom(before);
  }

  /**
   * Once the new arrangement is drawn, each widget that changed place starts where it was and
   * glides to where it is (the lifted one follows the pointer instead). Everything is read before
   * anything is animated, so the browser lays the grid out once.
   */
  private glideFrom(before: Map<string, DOMRect> | null): void {
    if (!before) return;
    afterNextRender(
      () => {
        const lifted = this.lifted();
        const moving = this.cellElements().filter(
          (el) => typeof el.animate === 'function' && el.dataset['tile'] !== lifted,
        );
        for (const el of moving) {
          for (const running of el.getAnimations()) if (running.id === GLIDE) running.cancel();
        }
        const now = moving.map((el) => el.getBoundingClientRect());
        moving.forEach((el, index) => {
          const from = before.get(el.dataset['tile']!);
          const to = now[index]!;
          if (!from) return;
          const dx = from.left - to.left;
          const dy = from.top - to.top;
          if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
            el.animate([{ transform: `translate3d(${dx}px, ${dy}px, 0)` }, { transform: 'none' }], {
              duration: GLIDE_MS,
              easing: GLIDE_EASING,
              id: GLIDE,
            });
          }
        });
      },
      { injector: this.injector },
    );
  }
}
