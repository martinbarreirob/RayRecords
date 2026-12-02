import { TestBed, type ComponentFixture } from '@angular/core/testing';
import type { Voucher } from '@rayrecords/shared';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../../../core/api/api-client';
import { providePrimeNgTheme } from '../../../core/theme/provide-primeng';
import { VoucherDialog, type AppliedVoucher } from './voucher-dialog';

const DAY = 86_400_000;
const voucher = (balanceCents: number, expiresInDays: number | null): Voucher => ({
  id: 'a'.repeat(24),
  code: 'VL-4M8T2Q',
  amountCents: 2500,
  balanceCents,
  expiresAt:
    expiresInDays === null ? null : new Date(Date.now() + expiresInDays * DAY).toISOString(),
  issuedBy: { ticketId: 'b'.repeat(24), number: 40 },
  redemptions: [],
  createdAt: '2026-12-01T10:00:00.000Z',
});

describe('VoucherDialog', () => {
  function setup(load: () => unknown) {
    const api = { voucher: vi.fn((_code: string) => load()) };
    TestBed.configureTestingModule({
      providers: [providePrimeNgTheme(), { provide: ApiClient, useValue: api }],
    });
    const fixture = TestBed.createComponent(VoucherDialog);
    const confirmed: AppliedVoucher[] = [];
    fixture.componentInstance.confirmed.subscribe((value) => confirmed.push(value));
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();
    return { fixture, api, confirmed };
  }

  const doc = () => document.body;
  const applyButton = (fixture: ComponentFixture<VoucherDialog>) => {
    fixture.detectChanges();
    return [...doc().querySelectorAll<HTMLButtonElement>('button')].find(
      (node) => node.textContent?.trim() === 'Aplicar vale',
    )!;
  };

  async function search(fixture: ComponentFixture<VoucherDialog>, text: string): Promise<void> {
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    const input = doc().querySelector<HTMLInputElement>('#voucher-code')!;
    input.value = text;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    input.closest('form')!.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
  }

  it('shows the balance and the expiry and applies a valid voucher', async () => {
    const { fixture, api, confirmed } = setup(() => of(voucher(1500, 30)));
    await search(fixture, 'vl4m8t2q');
    expect(api.voucher).toHaveBeenCalledWith('vl4m8t2q');
    expect(doc().textContent).toContain('Saldo: 15,00');
    expect(doc().textContent).toContain('Válido hasta el');
    applyButton(fixture).click();
    expect(confirmed).toEqual([{ code: 'VL-4M8T2Q', balanceCents: 1500, acceptExpired: false }]);
  });

  it('does not apply a spent voucher', async () => {
    const { fixture } = setup(() => of(voucher(0, 30)));
    await search(fixture, 'VL-4M8T2Q');
    expect(doc().textContent).toContain('ya está gastado');
    expect(applyButton(fixture).disabled).toBe(true);
  });

  it('takes an expired voucher only once the cashier accepts it', async () => {
    const { fixture, confirmed } = setup(() => of(voucher(800, -3)));
    await search(fixture, 'VL-4M8T2Q');
    expect(doc().querySelector('.alert.warning')?.textContent).toContain('caducó');
    expect(applyButton(fixture).disabled).toBe(true);

    const accept = doc().querySelector<HTMLInputElement>('.accept input')!;
    accept.checked = true;
    accept.dispatchEvent(new Event('change'));
    applyButton(fixture).click();
    expect(confirmed).toEqual([{ code: 'VL-4M8T2Q', balanceCents: 800, acceptExpired: true }]);
  });

  it('says so when there is no such voucher', async () => {
    const { fixture } = setup(() =>
      throwError(() => ({
        status: 404,
        error: { error: { message: 'No hay ningún vale con ese código' } },
      })),
    );
    await search(fixture, 'VL-NOPE00');
    expect(doc().querySelector('[role="alert"]')).not.toBeNull();
  });

  it('works with no expiry', async () => {
    const { fixture } = setup(() => of(voucher(500, null)));
    await search(fixture, 'VL-4M8T2Q');
    expect(doc().textContent).toContain('Sin caducidad');
    expect(applyButton(fixture).disabled).toBe(false);
  });
});
