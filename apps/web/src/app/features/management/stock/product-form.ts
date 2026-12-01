import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  DEFAULT_VAT_RATE,
  withVat,
  type Manufacturer,
  type Product,
  type StockCategory,
} from '@rayrecords/shared';
import { ApiClient } from '../../../core/api/api-client';
import { apiErrorMessage } from '../../../core/api/errors';
import { eurosToCents, formatCents } from '../../../core/format';
import { readStored, writeStored } from '../../../core/storage';
import { Icon } from '../../../core/ui/icon';
import { InfoTip } from '../../../core/ui/info-tip';
import { prefersNativePickers } from '../../../core/ui/native-pickers';
import { CategorySelect, type CategoryOption } from '../../categories/category-select';
import {
  EMPTY_DRAFT,
  draftOf,
  emptyDraft,
  parseVatRate,
  readDraft,
  toCreate,
  type DraftField,
  type ProductDraft,
  netMarginText,
} from './stock-logic';

const VAT_RATE_KEY = 'rayrecords.stock.vatRate';

/** The VAT rate of the last product saved in this browser, or the default one. */
function lastVatRate(): number {
  const stored = readStored(VAT_RATE_KEY);
  return (stored === null ? null : parseVatRate(stored)) ?? DEFAULT_VAT_RATE;
}

/**
 * The fields of a product, with their validation and saving. It is shared by the desktop dialog
 * and the phone's bottom sheet, which add their own frame and buttons: the submit button lives
 * outside, tied to this form by its `formId`. It notifies with `saved`; `error`, `saving` and
 * `dirty` are read by the frame for its footer.
 */
@Component({
  selector: 'app-product-form',
  imports: [FormsModule, CategorySelect, Icon, InfoTip],
  styles: `
    .grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: var(--space-3) var(--space-4);
    }

    .wide {
      grid-column: 1 / -1;
    }

    .two {
      grid-column: span 2;
    }

    .input[aria-invalid='true'] {
      border-color: var(--danger);
    }

    .help {
      color: var(--muted);
      font-size: var(--text-xs);
    }

    .label-row {
      display: flex;
      align-items: center;
      gap: var(--space-1);
      color: var(--muted);
    }

    .with-action,
    .new-category {
      display: flex;
      gap: var(--space-2);
    }

    .with-action app-category-select,
    .new-category .input {
      flex: 1;
      min-width: 0;
    }

    .new-btn {
      flex: none;
      padding: 0 var(--space-3);
    }

    /* A figure the form works out: it reads as a field but cannot be typed in. */
    .calculated {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      background: var(--surface-2);
      color: var(--muted);
    }

    :host ::ng-deep .p-select {
      width: 100%;
    }

    @media (width <= 767px) {
      .grid {
        grid-template-columns: 1fr;
      }

      .two {
        grid-column: auto;
      }

      .grid .input,
      .grid .select,
      :host ::ng-deep .p-select {
        min-height: var(--touch-target);
      }

      .new-category {
        flex-wrap: wrap;
      }

      .new-category .input {
        flex-basis: 100%;
      }

      .grid .input,
      .grid .textarea {
        font-size: max(16px, var(--text-base));
      }
    }
  `,
  template: `
    <form [id]="formId()" class="grid" novalidate (submit)="save($event)">
      <label class="field two">
        <span class="label-row">
          Nombre
          <app-info-tip
            class="start"
            label="Nombre"
            text="Cómo se llama el producto. Es lo que sale en ventas y en el ticket."
          />
        </span>
        <input
          [id]="fieldId('name')"
          class="input"
          type="text"
          name="name"
          autocomplete="off"
          required
          maxlength="120"
          [attr.aria-invalid]="invalid() === 'name' ? 'true' : null"
          [ngModel]="draft().name"
          (ngModelChange)="patch('name', $event)"
        />
      </label>

      <label class="field">
        <span class="label-row">
          Referencia
          <app-info-tip
            class="end"
            label="Referencia"
            text="Tu código para el producto o su código de barras. Opcional; se imprime en el ticket y sirve para buscarlo."
          />
        </span>
        <input
          class="input"
          type="text"
          name="sku"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          maxlength="40"
          placeholder="Opcional"
          [ngModel]="draft().sku"
          (ngModelChange)="patch('sku', $event)"
        />
      </label>

      <div class="field two">
        <span class="label-row">
          <span [id]="fieldId('category')">Categoría</span>
          <app-info-tip
            class="start"
            label="Categoría"
            text="Agrupa los productos para filtrarlos en stock y en ventas. Puedes crear una nueva aquí mismo."
          />
        </span>
        @if (creatingCategory()) {
          <div class="new-category">
            <input
              [id]="fieldId('new-category')"
              class="input"
              type="text"
              autocomplete="off"
              maxlength="40"
              placeholder="Nombre de la categoría"
              aria-label="Nombre de la nueva categoría"
              [ngModel]="newCategory()"
              (ngModelChange)="newCategory.set($event)"
              [ngModelOptions]="{ standalone: true }"
              (keydown.enter)="createCategory($event)"
              (keydown.escape)="cancelCategory($event)"
            />
            <button
              type="button"
              class="btn primary"
              [disabled]="savingCategory() || !newCategory().trim()"
              (click)="createCategory($event)"
            >
              Crear
            </button>
            <button type="button" class="btn" (click)="cancelCategory($event)">Cancelar</button>
          </div>
        } @else {
          <div class="with-action">
            <app-category-select
              [options]="categoryOptions()"
              [value]="draft().categoryId"
              [showClear]="true"
              (valueChange)="patch('categoryId', $event)"
              [ariaLabelledBy]="fieldId('category')"
            />
            <button type="button" class="btn new-btn" (click)="startCategory()">
              <app-icon name="plus" />
              Nueva
            </button>
          </div>
        }
      </div>

      <label class="field">
        <span class="label-row">
          Proveedor
          <app-info-tip
            class="end"
            label="Proveedor"
            text="A quién le compras este producto. Sirve para registrar compras y ver las ventas por proveedor. Se gestionan en Proveedores."
          />
        </span>
        <select
          class="select"
          name="manufacturer"
          [ngModel]="draft().manufacturerId ?? ''"
          (ngModelChange)="patch('manufacturerId', $event || null)"
        >
          <option value="">Sin proveedor</option>
          @for (manufacturer of manufacturers(); track manufacturer.id) {
            <option [value]="manufacturer.id">{{ manufacturer.name }}</option>
          }
        </select>
      </label>

      <label class="field">
        <span class="label-row">
          Cantidad
          <app-info-tip
            class="start"
            label="Cantidad"
            text="Unidades que hay ahora en la tienda. Cada venta las descuenta y cada compra registrada las suma."
          />
        </span>
        <input
          [id]="fieldId('quantity')"
          class="input num"
          type="text"
          name="quantity"
          inputmode="numeric"
          autocomplete="off"
          placeholder="0"
          [attr.aria-invalid]="invalid() === 'quantity' ? 'true' : null"
          [ngModel]="draft().quantity"
          (ngModelChange)="patch('quantity', $event)"
        />
      </label>

      <label class="field">
        <span class="label-row">
          Mínimo
          <app-info-tip
            label="Mínimo"
            text="Con esa cantidad o menos, el producto se marca como «stock bajo» para que lo repongas. Con 0 no avisa."
          />
        </span>
        <input
          [id]="fieldId('minQuantity')"
          class="input num"
          type="text"
          name="minQuantity"
          inputmode="numeric"
          autocomplete="off"
          placeholder="0"
          [attr.aria-invalid]="invalid() === 'minQuantity' ? 'true' : null"
          [ngModel]="draft().minQuantity"
          (ngModelChange)="patch('minQuantity', $event)"
        />
      </label>

      <label class="field">
        <span class="label-row">
          IVA (%)
          <app-info-tip
            class="end"
            label="IVA"
            text="El tipo de IVA del producto, en % y número entero: 21 el general en España, 23 en Portugal, o uno reducido. Va incluido en el PVP y se desglosa en el ticket. El último que uses queda como valor por defecto."
          />
        </span>
        <input
          [id]="fieldId('vatRate')"
          class="input num"
          type="text"
          name="vatRate"
          inputmode="numeric"
          autocomplete="off"
          maxlength="3"
          placeholder="21"
          [attr.aria-invalid]="invalid() === 'vatRate' ? 'true' : null"
          [ngModel]="draft().vatRate"
          (ngModelChange)="patch('vatRate', $event)"
        />
      </label>

      <label class="field">
        <span class="label-row">
          Precio compra (€)
          <app-info-tip
            class="start"
            label="Precio de compra"
            text="Lo que te cuesta una unidad al comprársela al proveedor, sin IVA. Con él se calcula el beneficio."
          />
        </span>
        <input
          [id]="fieldId('cost')"
          class="input num"
          type="text"
          name="cost"
          inputmode="decimal"
          autocomplete="off"
          placeholder="0,00"
          [attr.aria-describedby]="fieldId('margin')"
          [attr.aria-invalid]="invalid() === 'cost' ? 'true' : null"
          [ngModel]="draft().cost"
          (ngModelChange)="patch('cost', $event)"
        />
      </label>

      <div class="field">
        <span class="label-row">
          <span [id]="fieldId('cost-vat-label')">Precio ud. con IVA</span>
          <app-info-tip
            label="Precio por unidad con IVA"
            text="El precio de compra más su IVA: lo que pagas de verdad por cada unidad. Se calcula solo."
          />
        </span>
        <output
          class="input num calculated"
          [attr.aria-labelledby]="fieldId('cost-vat-label')"
          [attr.for]="fieldId('cost')"
        >
          {{ costWithVat() }}
        </output>
      </div>

      <label class="field">
        <span class="label-row">
          PVP (€)
          <app-info-tip
            class="end"
            label="PVP"
            text="Precio de venta al público: lo que paga el cliente por una unidad, con el IVA incluido."
          />
        </span>
        <input
          [id]="fieldId('price')"
          class="input num"
          type="text"
          name="price"
          inputmode="decimal"
          autocomplete="off"
          placeholder="0,00"
          [attr.aria-invalid]="invalid() === 'price' ? 'true' : null"
          [ngModel]="draft().price"
          (ngModelChange)="patch('price', $event)"
        />
      </label>

      <small [id]="fieldId('margin')" class="help wide margin" aria-live="polite">
        {{ marginHelp() }}
      </small>

      <label class="field wide">
        <span class="label-row">
          Notas
          <app-info-tip
            class="start"
            label="Notas"
            text="Cualquier apunte para ti: tallas, dónde está guardado, a quién preguntar. No se imprime."
          />
        </span>
        <textarea
          class="textarea"
          name="notes"
          rows="2"
          maxlength="500"
          [ngModel]="draft().notes"
          (ngModelChange)="patch('notes', $event)"
        ></textarea>
      </label>
    </form>
  `,
})
export class ProductForm {
  private readonly api = inject(ApiClient);

  /** Product to edit; `null` creates a new one. */
  readonly product = input<Product | null>(null);
  readonly categories = input.required<StockCategory[]>();
  /** Who the product can be bought from. */
  readonly manufacturers = input<Manufacturer[]>([]);
  /** The id of the form element, for a submit button outside of it. */
  readonly formId = input('product-form');
  /** Prefix of the field ids, so two forms on one page never share one. */
  readonly idPrefix = input('product');
  /** Whenever this changes the draft starts over from the product (a dialog opening, a sheet). */
  readonly resetOn = input<unknown>(null);

  readonly saved = output<Product>();
  /** A category was created from the form: the host adds it to its own list. */
  readonly categoryCreated = output<StockCategory>();

  /** Categories made here that the host has not handed back yet. */
  private readonly created = signal<StockCategory[]>([]);
  protected readonly creatingCategory = signal(false);
  protected readonly newCategory = signal('');
  protected readonly savingCategory = signal(false);

  protected readonly categoryOptions = computed<CategoryOption[]>(() =>
    [
      ...this.categories(),
      ...this.created().filter(({ id }) => !this.categories().some((known) => known.id === id)),
    ].map((category) => ({
      value: category.id,
      label: category.name,
      look: category,
    })),
  );

  protected readonly draft = signal<ProductDraft>(EMPTY_DRAFT);
  /** The purchase price with its VAT, worked out as it is typed; a dash while it cannot be. */
  protected readonly costWithVat = computed(() => {
    const { cost, vatRate: typedRate } = this.draft();
    const vatRate = parseVatRate(typedRate);
    const costCents = cost.trim() === '' ? 0 : eurosToCents(cost);
    return costCents === null || costCents < 0 || vatRate === null
      ? '—'
      : formatCents(withVat(costCents, vatRate));
  });
  /** What a unit leaves, worked out as the price and the cost are typed. */
  protected readonly marginHelp = computed(() => {
    const { price, cost, vatRate: typedRate } = this.draft();
    const vatRate = parseVatRate(typedRate);
    const priceCents = price.trim() === '' ? 0 : eurosToCents(price);
    const costCents = cost.trim() === '' ? 0 : eurosToCents(cost);
    if (priceCents === null || costCents === null || vatRate === null)
      return 'Escribe importes e IVA válidos para ver el margen.';
    if (costCents === 0)
      return 'Sin precio de compra: el beneficio de este producto se cuenta como todo el PVP.';
    return `Margen por unidad, sin IVA: ${netMarginText(priceCents, costCents, vatRate)}`;
  });
  readonly error = signal('');
  protected readonly invalid = signal<DraftField | null>(null);
  readonly saving = signal(false);
  /** Draft as it was when it started: with unsaved changes the frame does not close on a click outside. */
  private readonly initial = signal(JSON.stringify(EMPTY_DRAFT));
  readonly dirty = computed(() => JSON.stringify(this.draft()) !== this.initial());

  constructor() {
    effect(() => {
      this.resetOn();
      const product = this.product();
      const draft = product ? draftOf(product) : emptyDraft(lastVatRate());
      this.initial.set(JSON.stringify(draft));
      this.draft.set(draft);
      this.error.set('');
      this.invalid.set(null);
      this.creatingCategory.set(false);
      this.newCategory.set('');
    });
  }

  protected startCategory(): void {
    this.creatingCategory.set(true);
    // The field only exists once the template has drawn it.
    setTimeout(() => document.getElementById(this.fieldId('new-category'))?.focus());
  }

  /** Escape or Cancelar: back to the selector, without closing the dialog around the form. */
  protected cancelCategory(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.creatingCategory.set(false);
    this.newCategory.set('');
  }

  /** Creates the category with the default look and picks it; Enter here never saves the product. */
  protected createCategory(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    const name = this.newCategory().trim();
    if (!name || this.savingCategory()) return;
    this.savingCategory.set(true);
    this.api.createStockCategory({ name }).subscribe({
      next: (category) => {
        this.savingCategory.set(false);
        this.created.update((created) => [...created, category]);
        this.categoryCreated.emit(category);
        this.patch('categoryId', category.id);
        this.creatingCategory.set(false);
        this.newCategory.set('');
        this.error.set('');
      },
      error: (error: unknown) => {
        this.savingCategory.set(false);
        this.error.set(apiErrorMessage(error));
      },
    });
  }

  protected fieldId(name: string): string {
    return `${this.idPrefix()}-${name}`;
  }

  /** Focus goes to the name, except on touch: the keyboard would cover the form. */
  focusName(): void {
    if (!prefersNativePickers()) this.focus('name');
  }

  private focus(field: DraftField): void {
    document.getElementById(this.fieldId(field))?.focus();
  }

  protected patch<K extends keyof ProductDraft>(key: K, value: ProductDraft[K]): void {
    this.draft.update((draft) => ({ ...draft, [key]: value }));
  }

  protected save(event: Event): void {
    event.preventDefault();
    if (this.saving()) return;
    const result = readDraft(this.draft());
    if (!result.ok) {
      this.error.set(result.message);
      this.invalid.set(result.field);
      this.focus(result.field);
      return;
    }
    this.error.set('');
    this.invalid.set(null);
    this.saving.set(true);
    const product = this.product();
    const request = product
      ? this.api.updateProduct(product.id, result.values)
      : this.api.createProduct(toCreate(result.values));
    request.subscribe({
      next: (saved) => {
        this.saving.set(false);
        // Only a new product sets the default: editing an old one must not change it.
        if (!product) writeStored(VAT_RATE_KEY, String(saved.vatRate));
        this.saved.emit(saved);
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.error.set(apiErrorMessage(error));
      },
    });
  }
}
