import {
  Component,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  DEFAULT_TIME_ZONE,
  todayIn,
  type Manufacturer,
  type Product,
  type Purchase,
} from '@rayrecords/shared';
import { DialogModule } from 'primeng/dialog';
import { SelectModule } from 'primeng/select';
import type { Subscription } from 'rxjs';
import { ApiClient } from '../../../core/api/api-client';
import { apiErrorMessage } from '../../../core/api/errors';
import { formatCents, formatUnits } from '../../../core/format';
import { DateField } from '../../../core/ui/date-field';
import { Icon } from '../../../core/ui/icon';
import { prefersNativePickers } from '../../../core/ui/native-pickers';
import { ManufacturerDialog } from '../manufacturers/manufacturer-dialog';
import {
  NO_MANUFACTURER,
  addMissingProducts,
  addProduct,
  draftTotals,
  emptyPurchaseDraft,
  lineField,
  pickerProducts,
  productsOf,
  readPurchaseDraft,
  viewDraftLines,
  type PurchaseDraft,
  type PurchaseDraftLine,
  type PurchaseField,
} from './purchases-logic';

/**
 * Records what a manufacturer delivered: who, when, the delivery note and one line per product
 * with its units and unit cost. It reads the stock each time it opens, saves by itself and
 * notifies with `saved`. A manufacturer that does not exist yet is created without leaving it.
 */
@Component({
  selector: 'app-purchase-dialog',
  imports: [FormsModule, DialogModule, SelectModule, DateField, Icon, ManufacturerDialog],
  styleUrl: './purchase-dialog.scss',
  template: `
    <p-dialog
      header="Nueva compra"
      [visible]="open()"
      (visibleChange)="$event || closed.emit()"
      (onShow)="focusSearch()"
      [modal]="true"
      [draggable]="false"
      [dismissableMask]="!dirty()"
      [closeOnEscape]="!providerOpen()"
      [style]="{ width: 'min(860px, 96vw)' }"
      [breakpoints]="{ '767px': '100vw' }"
      styleClass="purchase-dialog"
    >
      <form [id]="formId" class="form" novalidate (submit)="save($event)">
        <p class="hint muted">
          Al registrar la compra, las unidades se suman al stock y el coste de cada producto se
          actualiza.
        </p>

        <div class="head">
          <div class="field provider">
            <span id="purchase-provider-label">Proveedor</span>
            <div class="provider-row">
              <p-select
                [options]="manufacturers()"
                optionLabel="name"
                optionValue="id"
                [ngModel]="draft().manufacturerId"
                (ngModelChange)="patch('manufacturerId', $event ?? null)"
                [ngModelOptions]="{ standalone: true }"
                [placeholder]="noProvider"
                [showClear]="true"
                [filter]="manufacturers().length > 8"
                filterBy="name"
                filterPlaceholder="Buscar proveedor"
                emptyMessage="Todavía no hay proveedores"
                ariaLabelledBy="purchase-provider-label"
                appendTo="body"
                styleClass="w-full"
              />
              <button type="button" class="btn new-provider" (click)="providerOpen.set(true)">
                <app-icon name="plus" />
                Nuevo proveedor
              </button>
            </div>
          </div>

          <div class="field">
            <label for="purchase-date">Fecha de recepción</label>
            <app-date-field
              inputId="purchase-date"
              [value]="draft().date"
              [max]="today"
              (valueChange)="patch('date', $event)"
            />
          </div>

          <label class="field">
            <span>N.º de albarán o factura</span>
            <input
              id="purchase-reference"
              class="input"
              type="text"
              name="reference"
              autocomplete="off"
              maxlength="60"
              placeholder="Opcional"
              [attr.aria-invalid]="invalid() === 'reference' ? 'true' : null"
              [ngModel]="draft().reference"
              (ngModelChange)="patch('reference', $event ?? '')"
            />
          </label>

          <label class="field notes">
            <span>Notas</span>
            <input
              id="purchase-notes"
              class="input"
              type="text"
              name="notes"
              autocomplete="off"
              maxlength="500"
              placeholder="Opcional"
              [attr.aria-invalid]="invalid() === 'notes' ? 'true' : null"
              [ngModel]="draft().notes"
              (ngModelChange)="patch('notes', $event ?? '')"
            />
          </label>
        </div>

        <section class="picker" aria-labelledby="purchase-picker-title">
          <div class="picker-head">
            <label id="purchase-picker-title" class="section-title" for="purchase-search">
              Productos recibidos
            </label>
            @if (missingOfProvider().length) {
              <button type="button" class="btn sm add-all" (click)="addAllOfProvider()">
                <app-icon name="plus" />
                Añadir todos los productos de este proveedor
              </button>
            }
          </div>
          <input
            id="purchase-search"
            class="input"
            type="search"
            name="search"
            autocomplete="off"
            enterkeyhint="search"
            placeholder="Buscar un producto por nombre o referencia…"
            aria-controls="purchase-matches"
            [attr.aria-invalid]="invalid() === 'search' ? 'true' : null"
            [ngModel]="query()"
            (ngModelChange)="query.set($event ?? '')"
            (keydown.enter)="addFirstMatch($event)"
          />
          <div id="purchase-matches" class="matches-box" aria-live="polite">
            @if (loadingProducts()) {
              <p class="picker-note muted" role="status">Cargando el stock…</p>
            } @else if (matches().length) {
              <ul class="matches" aria-label="Productos que coinciden">
                @for (product of matches(); track product.id) {
                  <li>
                    <button type="button" class="match" (click)="add(product)">
                      <span class="match-name">
                        {{ product.name }}
                        @if (product.sku) {
                          <small class="muted">{{ product.sku }}</small>
                        }
                      </span>
                      @if (onLine().has(product.id)) {
                        <span class="badge accent">En la compra</span>
                      }
                      <span class="match-stock muted num">
                        Stock: {{ units(product.quantity) }}
                      </span>
                      <app-icon name="plus" />
                    </button>
                  </li>
                }
              </ul>
            } @else if (query().trim()) {
              <p class="picker-note muted">Ningún producto del stock coincide.</p>
            } @else if (!lines().length) {
              <p class="picker-note muted">
                Busca un producto para añadirlo, o elige un proveedor para ver los suyos.
              </p>
            }
          </div>
        </section>

        @if (lines().length) {
          <div class="lines-box">
            <div class="line line-head" aria-hidden="true">
              <span>Producto</span>
              <span class="num">Cantidad</span>
              <span class="num">Coste ud. sin IVA (€)</span>
              <span class="num">Con IVA</span>
              <span class="num">Total sin IVA</span>
              <span></span>
            </div>
            <ul class="lines" aria-label="Líneas de la compra">
              @for (line of lines(); track line.productId) {
                @let name = line.product?.name ?? 'Producto eliminado';
                <li class="line">
                  <span class="line-name">
                    <span class="name">{{ name }}</span>
                    <small class="muted">
                      @if (line.product?.sku; as sku) {
                        {{ sku }} ·
                      }
                      @if (line.product; as product) {
                        En stock: {{ units(product.quantity) }}
                      }
                    </small>
                  </span>
                  <label class="cell">
                    <span class="cell-label">Cantidad</span>
                    <input
                      [id]="fieldId(lineField('quantity', line.productId))"
                      class="input num"
                      type="text"
                      inputmode="numeric"
                      autocomplete="off"
                      [name]="'quantity-' + line.productId"
                      [attr.aria-label]="'Cantidad de ' + name"
                      [attr.aria-invalid]="
                        invalid() === lineField('quantity', line.productId) ? 'true' : null
                      "
                      [ngModel]="line.quantity"
                      (ngModelChange)="patchLine(line.productId, 'quantity', $event ?? '')"
                    />
                  </label>
                  <label class="cell">
                    <span class="cell-label">Coste ud. sin IVA (€)</span>
                    <input
                      [id]="fieldId(lineField('cost', line.productId))"
                      class="input num"
                      type="text"
                      inputmode="decimal"
                      autocomplete="off"
                      placeholder="0,00"
                      [name]="'cost-' + line.productId"
                      [attr.aria-label]="'Coste por unidad sin IVA de ' + name"
                      [attr.aria-invalid]="
                        invalid() === lineField('cost', line.productId) ? 'true' : null
                      "
                      [ngModel]="line.cost"
                      (ngModelChange)="patchLine(line.productId, 'cost', $event ?? '')"
                    />
                  </label>
                  <span class="cell figure gross">
                    <span class="cell-label">Con IVA</span>
                    <span class="num">
                      {{ line.unitGrossCents === null ? '—' : money(line.unitGrossCents) }}
                    </span>
                    @if (line.product; as product) {
                      <small class="muted">IVA {{ product.vatRate }} %</small>
                    }
                  </span>
                  <span class="cell figure line-total">
                    <span class="cell-label">Total sin IVA</span>
                    <strong class="num">
                      {{ line.baseCents === null ? '—' : money(line.baseCents) }}
                    </strong>
                  </span>
                  <button
                    type="button"
                    class="btn ghost icon remove"
                    [attr.aria-label]="'Quitar ' + name + ' de la compra'"
                    (click)="removeLine(line.productId)"
                  >
                    <app-icon name="trash" />
                  </button>
                </li>
              }
            </ul>
          </div>
        }
      </form>

      <ng-template #footer>
        <div class="foot">
          <dl class="totals" aria-live="polite">
            <div>
              <dt>Base</dt>
              <dd class="num">{{ money(totals().baseCents) }}</dd>
            </div>
            <div>
              <dt>IVA</dt>
              <dd class="num">{{ money(totals().vatCents) }}</dd>
            </div>
            <div class="grand">
              <dt>Total</dt>
              <dd class="num">{{ money(totals().totalCents) }}</dd>
            </div>
          </dl>
          @if (error(); as message) {
            <p class="alert" role="alert">{{ message }}</p>
          }
          <div class="foot-actions">
            <button type="button" class="btn" (click)="closed.emit()">Cancelar</button>
            <button type="submit" class="btn primary" [attr.form]="formId" [disabled]="saving()">
              Registrar compra
            </button>
          </div>
        </div>
      </ng-template>
    </p-dialog>

    <app-manufacturer-dialog
      [open]="providerOpen()"
      [manufacturer]="null"
      (saved)="onProviderCreated($event)"
      (closed)="providerOpen.set(false)"
    />
  `,
})
export class PurchaseDialog {
  private readonly api = inject(ApiClient);
  private readonly injector = inject(Injector);

  readonly open = input(false);
  /** The manufacturers to choose from. */
  readonly manufacturers = input.required<Manufacturer[]>();
  /** The manufacturer a new purchase starts with (the one the list is filtered by), if any. */
  readonly manufacturerId = input<string | null>(null);

  /** The purchase as the server recorded it. */
  readonly saved = output<Purchase>();
  readonly closed = output<void>();
  /** A manufacturer was created from here: the host adds it to its own list. */
  readonly manufacturerCreated = output<Manufacturer>();

  protected readonly formId = 'purchase-form';
  protected readonly noProvider = NO_MANUFACTURER;
  protected readonly money = formatCents;
  protected readonly units = formatUnits;
  protected readonly lineField = lineField;
  protected readonly today = todayIn(DEFAULT_TIME_ZONE);

  protected readonly products = signal<Product[]>([]);
  protected readonly loadingProducts = signal(false);
  private request: Subscription | undefined;

  protected readonly draft = signal<PurchaseDraft>(emptyPurchaseDraft(this.today));
  protected readonly query = signal('');
  protected readonly error = signal('');
  protected readonly invalid = signal<PurchaseField | null>(null);
  protected readonly saving = signal(false);
  protected readonly providerOpen = signal(false);

  /** With something typed, a click outside does not close the dialog. */
  protected readonly dirty = computed(() => {
    const { lines, reference, notes } = this.draft();
    return lines.length > 0 || reference.trim() !== '' || notes.trim() !== '';
  });

  protected readonly lines = computed(() => viewDraftLines(this.draft().lines, this.products()));
  protected readonly onLine = computed(
    () => new Set(this.draft().lines.map((line) => line.productId)),
  );
  protected readonly totals = computed(() => draftTotals(this.lines()));
  protected readonly matches = computed(() =>
    pickerProducts(this.products(), this.query(), this.draft().manufacturerId),
  );
  /** The chosen manufacturer's products that are not on the purchase yet. */
  protected readonly missingOfProvider = computed(() =>
    productsOf(this.products(), this.draft().manufacturerId).filter(
      ({ id }) => !this.onLine().has(id),
    ),
  );

  constructor() {
    // Every opening starts an empty purchase and reads the stock again.
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.draft.set({
          ...emptyPurchaseDraft(this.today),
          manufacturerId: this.manufacturerId(),
        });
        this.query.set('');
        this.error.set('');
        this.invalid.set(null);
        this.saving.set(false);
        this.providerOpen.set(false);
        this.loadProducts();
      });
    });
  }

  private loadProducts(): void {
    this.request?.unsubscribe();
    this.loadingProducts.set(true);
    this.request = this.api.products().subscribe({
      next: (products) => {
        this.products.set(products);
        this.loadingProducts.set(false);
      },
      error: (error: unknown) => {
        this.error.set(apiErrorMessage(error));
        this.loadingProducts.set(false);
      },
    });
  }

  protected fieldId(field: PurchaseField): string {
    return `purchase-${field}`;
  }

  /** Focus goes to the product search, except on touch: the keyboard would cover the form. */
  protected focusSearch(): void {
    if (!prefersNativePickers()) this.focus('search');
  }

  private focus(field: PurchaseField, select = false): void {
    const element = document.getElementById(this.fieldId(field));
    element?.focus();
    if (select && element instanceof HTMLInputElement) element.select();
  }

  protected patch<K extends keyof PurchaseDraft>(key: K, value: PurchaseDraft[K]): void {
    this.draft.update((draft) => ({ ...draft, [key]: value }));
  }

  protected patchLine(
    productId: string,
    key: Exclude<keyof PurchaseDraftLine, 'productId'>,
    value: string,
  ): void {
    this.draft.update((draft) => ({
      ...draft,
      lines: draft.lines.map((line) =>
        line.productId === productId ? { ...line, [key]: value } : line,
      ),
    }));
  }

  /** Adds the product (or one more unit of it) and leaves the cursor on its quantity. */
  protected add(product: Product): void {
    this.draft.update((draft) => ({ ...draft, lines: addProduct(draft.lines, product) }));
    if (this.invalid() === 'search') {
      this.invalid.set(null);
      this.error.set('');
    }
    if (prefersNativePickers()) return;
    afterNextRender(() => this.focus(lineField('quantity', product.id), true), {
      injector: this.injector,
    });
  }

  /** Enter in the search adds the first match instead of sending the form. */
  protected addFirstMatch(event: Event): void {
    event.preventDefault();
    const [first] = this.matches();
    if (!first || !this.query().trim()) return;
    this.add(first);
    this.query.set('');
  }

  protected addAllOfProvider(): void {
    const missing = this.missingOfProvider();
    this.draft.update((draft) => ({ ...draft, lines: addMissingProducts(draft.lines, missing) }));
  }

  protected removeLine(productId: string): void {
    this.draft.update((draft) => ({
      ...draft,
      lines: draft.lines.filter((line) => line.productId !== productId),
    }));
  }

  /** A manufacturer created from here is chosen at once. */
  protected onProviderCreated(manufacturer: Manufacturer): void {
    this.providerOpen.set(false);
    this.manufacturerCreated.emit(manufacturer);
    this.patch('manufacturerId', manufacturer.id);
  }

  protected save(event: Event): void {
    event.preventDefault();
    if (this.saving()) return;
    const names = new Map(this.products().map((product) => [product.id, product.name]));
    const result = readPurchaseDraft(this.draft(), this.today, names);
    if (!result.ok) {
      this.error.set(result.message);
      this.invalid.set(result.field);
      this.focus(result.field);
      return;
    }
    this.error.set('');
    this.invalid.set(null);
    this.saving.set(true);
    this.api.createPurchase(result.values).subscribe({
      next: (purchase) => {
        this.saving.set(false);
        this.saved.emit(purchase);
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(apiErrorMessage(error));
      },
    });
  }
}
