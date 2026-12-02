import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { ConfirmationService } from 'primeng/api';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { of } from 'rxjs';
import { ApiClient } from '../../../core/api/api-client';
import { PRINT_SETTINGS_KEY, PrintSettingsStore } from '../../../core/print/print-settings';
import { providePrimeNgTheme } from '../../../core/theme/provide-primeng';
import { PrintSettingsDialog } from './print-settings-dialog';

const LOGO = 'data:image/png;base64,iVBORw0KGgo=';

describe('PrintSettingsDialog', () => {
  beforeEach(() => localStorage.clear());

  const empty = { logo: '', name: '', address: '', taxId: '', footer: '' };
  const saveBusiness = vi.fn((business: typeof empty) => of(business));

  function setup(saved?: { shop: typeof empty; width: 58 | 80 }) {
    saveBusiness.mockClear();
    TestBed.configureTestingModule({
      providers: [
        providePrimeNgTheme(),
        ConfirmationService,
        {
          provide: ApiClient,
          useValue: { business: () => of(saved?.shop ?? empty), saveBusiness },
        },
      ],
    });
    if (saved) TestBed.inject(PrintSettingsStore).save({ width: saved.width, text: 'bold' });
    const fixture = TestBed.createComponent(PrintSettingsDialog);
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();
    fixture.detectChanges();
    const closed = vi.fn();
    fixture.componentInstance.closed.subscribe(closed);
    return { fixture, closed };
  }

  const dialog = () =>
    [...document.querySelectorAll<HTMLElement>('.print-settings-dialog')].at(-1)!;
  const field = (name: string) =>
    dialog().querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  const button = (label: string) =>
    [...dialog().querySelectorAll<HTMLButtonElement>('button')].find(
      (node) => node.textContent?.trim() === label,
    )!;
  const previewDoc = () => dialog().querySelector<HTMLIFrameElement>('iframe')!.srcdoc;

  function type(fixture: ComponentFixture<PrintSettingsDialog>, name: string, value: string) {
    const input = field(name);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  const shop = {
    logo: LOGO,
    name: 'Tienda Ray',
    address: 'Calle 1',
    taxId: 'B1',
    footer: 'Hasta pronto',
  };

  it('starts from what is saved: title, address, tax id, footer and logo', async () => {
    const { fixture } = setup({ shop, width: 58 });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(field('name').value).toBe('Tienda Ray');
    expect(field('address').value).toBe('Calle 1');
    expect(field('taxId').value).toBe('B1');
    expect(field('footer').value).toBe('Hasta pronto');
    expect(dialog().querySelector('.logo-thumb')).not.toBeNull();
    expect(button('58 mm').getAttribute('aria-pressed')).toBe('true');
  });

  it('shows a preview of the receipt that follows what is typed', async () => {
    const { fixture } = setup();
    await fixture.whenStable();
    type(fixture, 'name', 'Mi tienda');
    type(fixture, 'footer', 'Vuelva pronto');
    expect(previewDoc()).toContain('<h1>Mi tienda</h1>');
    expect(previewDoc()).toContain('Vuelva pronto');
  });

  it('saves the business in the account and the roll and text in the browser, then closes', async () => {
    const { fixture, closed } = setup();
    await fixture.whenStable();
    type(fixture, 'name', 'Mi tienda');
    button('80 mm').click();
    button('Consolas').click();
    // The confirmation has no host here: accept it as the dialog would.
    const confirm = vi
      .spyOn(TestBed.inject(ConfirmationService), 'confirm')
      .mockImplementation((options) => {
        options.accept?.();
        return TestBed.inject(ConfirmationService);
      });
    button('Guardar').click();
    fixture.detectChanges();

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(saveBusiness).toHaveBeenCalledWith(expect.objectContaining({ name: 'Mi tienda' }));
    expect(JSON.parse(localStorage.getItem(PRINT_SETTINGS_KEY)!)).toEqual({
      width: 80,
      text: 'consolas',
    });
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('previews the text option chosen, bold by default', async () => {
    const { fixture } = setup();
    await fixture.whenStable();
    expect(button('Negrita').getAttribute('aria-pressed')).toBe('true');
    expect(previewDoc()).toContain('font: bold 12px');

    button('Más grande').click();
    fixture.detectChanges();
    expect(button('Más grande').getAttribute('aria-pressed')).toBe('true');
    expect(previewDoc()).toContain('font: 13px');
  });

  it('removes the logo', async () => {
    const { fixture } = setup({ shop, width: 80 });
    await fixture.whenStable();
    fixture.detectChanges();
    button('Quitar logo').click();
    fixture.detectChanges();
    expect(dialog().querySelector('.logo-thumb')).toBeNull();
    expect(previewDoc()).not.toContain('<img');
  });

  it('does not save until the confirmation is accepted', async () => {
    const { fixture, closed } = setup();
    await fixture.whenStable();
    type(fixture, 'name', 'Mi tienda');
    const confirm = vi.spyOn(TestBed.inject(ConfirmationService), 'confirm');
    button('Guardar').click();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(saveBusiness).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
  });

  it('does not save when cancelled', async () => {
    const { fixture, closed } = setup();
    await fixture.whenStable();
    type(fixture, 'name', 'Otro');
    button('Cancelar').click();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(saveBusiness).not.toHaveBeenCalled();
  });
});
