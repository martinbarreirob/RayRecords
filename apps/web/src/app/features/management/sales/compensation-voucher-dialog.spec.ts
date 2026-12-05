import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { CreateCompensationVoucher } from '@rayrecords/shared';
import { describe, expect, it } from 'vitest';
import { providePrimeNgTheme } from '../../../core/theme/provide-primeng';
import { CompensationVoucherDialog } from './compensation-voucher-dialog';

describe('CompensationVoucherDialog', () => {
  function setup() {
    TestBed.configureTestingModule({ providers: [providePrimeNgTheme()] });
    const fixture = TestBed.createComponent(CompensationVoucherDialog);
    const confirmed: CreateCompensationVoucher[] = [];
    fixture.componentInstance.confirmed.subscribe((value) => confirmed.push(value));
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();
    return { fixture, confirmed };
  }

  const doc = () => document.body;
  const submit = (fixture: ComponentFixture<CompensationVoucherDialog>) => {
    doc().querySelector('#compensation-voucher-form')!.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
  };
  const alertText = () => doc().querySelector('[role="alert"]')?.textContent?.trim() ?? '';

  /** Lets the ngModel of the boxes register before they are typed in, then types. */
  async function type(
    fixture: ComponentFixture<CompensationVoucherDialog>,
    field: 'amount' | 'reason',
    text: string,
  ): Promise<void> {
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    const input = doc().querySelector<HTMLInputElement>(`#compensation-voucher-${field}`)!;
    input.value = text;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  it('says the voucher is free and does not count as a sale', () => {
    setup();
    expect(doc().textContent).toContain('sin cobrar nada');
    expect(doc().textContent).toContain('no cuenta como venta');
    expect(doc().textContent).toContain('Crear e imprimir');
  });

  it('takes the amount with a comma or a dot, and the reason when there is one', async () => {
    const { fixture, confirmed } = setup();
    await type(fixture, 'amount', '12,50');
    await type(fixture, 'reason', '  Disco rayado ');
    submit(fixture);
    await type(fixture, 'amount', '7.5');
    await type(fixture, 'reason', '   ');
    submit(fixture);
    expect(confirmed).toEqual([
      { amountCents: 1250, reason: 'Disco rayado' },
      { amountCents: 750 },
    ]);
  });

  it('wants an amount above zero and up to the limit', async () => {
    const { fixture, confirmed } = setup();
    submit(fixture);
    expect(alertText()).toContain('mayor que cero');
    await type(fixture, 'amount', '0');
    submit(fixture);
    expect(alertText()).toContain('mayor que cero');
    await type(fixture, 'amount', 'doce');
    submit(fixture);
    expect(alertText()).toContain('mayor que cero');
    await type(fixture, 'amount', '1000,01');
    submit(fixture);
    expect(alertText()).toContain('no puede pasar de');
    expect(doc().querySelector('#compensation-voucher-amount')!.getAttribute('aria-invalid')).toBe(
      'true',
    );
    expect(confirmed).toEqual([]);

    await type(fixture, 'amount', '1000');
    submit(fixture);
    expect(confirmed).toEqual([{ amountCents: 100000 }]);
    expect(alertText()).toBe('');
  });

  it('shows what went wrong when the host created it', () => {
    const { fixture } = setup();
    fixture.componentRef.setInput('error', 'Sin conexión');
    fixture.detectChanges();
    expect(alertText()).toBe('Sin conexión');
  });
});
