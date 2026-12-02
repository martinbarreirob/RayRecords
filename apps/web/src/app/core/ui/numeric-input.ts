import { Directive, ElementRef, inject, input } from '@angular/core';

/** What a numeric field takes: whole numbers, or an amount with up to two decimals. */
export type NumericKind = 'integer' | 'decimal';

/** Whether `text` is something a field of that kind may hold while it is being typed. */
export function acceptsNumeric(text: string, kind: NumericKind): boolean {
  return kind === 'integer' ? /^\d*$/.test(text) : /^\d*(?:[.,]\d{0,2})?$/.test(text);
}

/** `text` without what the field does not take: only digits and, in an amount, one separator. */
export function sanitizeNumeric(text: string, kind: NumericKind): string {
  if (kind === 'integer') return text.replace(/\D/g, '');
  const [whole = '', ...rest] = text.replace(/[^\d.,]/g, '').split(/[.,]/);
  if (!rest.length) return whole;
  const separator = text.includes(',') ? ',' : '.';
  return `${whole}${separator}${rest.join('').slice(0, 2)}`;
}

/**
 * A text field that only takes a number: `appNumeric="integer"` (digits) or `"decimal"` (an
 * amount, with a comma or a dot and two decimals at most). A key that would break it is not
 * typed at all; anything else that gets in (a paste, a drop, autofill) is cleaned at once.
 */
@Directive({
  selector: 'input[appNumeric]',
  host: { '(beforeinput)': 'guard($event)', '(input)': 'clean()' },
})
export class NumericInput {
  readonly appNumeric = input<NumericKind>('integer');
  private readonly field = inject<ElementRef<HTMLInputElement>>(ElementRef).nativeElement;

  protected guard(event: InputEvent): void {
    if (event.inputType !== 'insertText' || event.isComposing || event.data === null) return;
    const { value } = this.field;
    const start = this.field.selectionStart ?? value.length;
    const end = this.field.selectionEnd ?? start;
    const next = value.slice(0, start) + event.data + value.slice(end);
    if (!acceptsNumeric(next, this.appNumeric())) event.preventDefault();
  }

  protected clean(): void {
    const { value } = this.field;
    if (acceptsNumeric(value, this.appNumeric())) return;
    this.field.value = sanitizeNumeric(value, this.appNumeric());
    // The form only learns the value from an input event; this one is already clean.
    this.field.dispatchEvent(new Event('input', { bubbles: true }));
  }
}
