import { Component, computed, input } from '@angular/core';
import { Icon } from '../../../core/ui/icon';
import {
  DEFAULT_MANUFACTURER_COLOR,
  DEFAULT_MANUFACTURER_TEXT_COLOR,
  manufacturerInitials,
} from '@rayrecords/shared';

/**
 * A manufacturer in short: its initials on its own colored square ("Bijusol" is BI); with no name,
 * a dash on a plain square for "Sin proveedor". The name next to it is what screen readers read,
 * so the square itself is hidden from them. Sizes and hairline follow `<app-category-badge>`.
 */
@Component({
  selector: 'app-supplier-avatar',
  imports: [Icon],
  host: {
    'aria-hidden': 'true',
    '[class]': "'size-' + size()",
    '[style.background]': 'background()',
    '[style.color]': 'foreground()',
  },
  styles: `
    :host {
      display: inline-flex;
      flex: none;
      align-items: center;
      justify-content: center;
      /* A hairline keeps a square of the page's own color visible. */
      box-shadow: inset 0 0 0 1px color-mix(in srgb, currentColor 14%, transparent);
      font-weight: 700;
      letter-spacing: 0.02em;
      line-height: 1;
      user-select: none;
    }

    /* Next to a name in a field or a list line, where a bigger square would make it taller. */
    :host(.size-xs) {
      width: 20px;
      height: 20px;
      border-radius: 5px;
      font-size: var(--text-2xs);
    }

    :host(.size-sm) {
      width: 32px;
      height: 32px;
      border-radius: var(--radius-sm);
      font-size: var(--text-xs);
    }

    :host(.size-md) {
      width: 40px;
      height: 40px;
      border-radius: var(--radius-md);
      font-size: var(--text-sm);
    }

    :host(.size-lg) {
      width: 56px;
      height: 56px;
      border-radius: var(--radius-lg);
      font-size: var(--text-xl);
    }
  `,
  template: `
    @if (name() === null) {
      <app-icon name="minus" />
    } @else {
      {{ initials() }}
    }
  `,
})
export class SupplierAvatar {
  /** `null` for a purchase bought from nobody in particular. */
  readonly name = input.required<string | null>();
  readonly color = input<string | undefined>();
  readonly textColor = input<string | undefined>();
  readonly size = input<'xs' | 'sm' | 'md' | 'lg'>('md');

  protected readonly initials = computed(() => manufacturerInitials(this.name() ?? ''));
  protected readonly background = computed(() =>
    this.name() === null ? 'var(--surface-2)' : (this.color() ?? DEFAULT_MANUFACTURER_COLOR),
  );
  protected readonly foreground = computed(() =>
    this.name() === null ? 'var(--muted)' : (this.textColor() ?? DEFAULT_MANUFACTURER_TEXT_COLOR),
  );
}
