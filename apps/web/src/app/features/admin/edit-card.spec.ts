import { Component, signal, viewChild } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { CardEdit, CardRead, EditCard } from './edit-card';

@Component({
  imports: [EditCard, CardRead, CardEdit],
  template: `
    <app-edit-card
      #card
      heading="Notas"
      cardId="test-notes"
      name="notes"
      focus="#test-field"
      [canSave]="canSave()"
      [error]="error()"
      (opened)="opened = opened + 1"
      (saved)="saved = saved + 1"
    >
      <ng-template cardRead><p class="read">Texto guardado</p></ng-template>
      <ng-template cardEdit><input id="test-field" class="input" /></ng-template>
    </app-edit-card>
  `,
})
class Host {
  readonly card = viewChild.required(EditCard);
  readonly canSave = signal(false);
  readonly error = signal('');
  opened = 0;
  saved = 0;
}

describe('EditCard', () => {
  let fixture: ComponentFixture<Host>;
  const el = () => fixture.nativeElement as HTMLElement;
  const query = <T extends Element = HTMLElement>(selector: string) =>
    el().querySelector<T>(selector);
  function click(selector: string): void {
    query(selector)!.click();
    fixture.detectChanges();
  }

  beforeEach(() => {
    fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
  });

  it('reads as text with «Editar» next to the heading that names it', () => {
    expect(query('h2')?.id).toBe('test-notes');
    expect(query('section')?.getAttribute('aria-labelledby')).toBe('test-notes');
    expect(query('.read')?.textContent).toBe('Texto guardado');
    expect(query('.edit-notes')?.getAttribute('aria-describedby')).toBe('test-notes');
    expect(query('#test-field')).toBeNull();
  });

  it('«Editar» asks the host to fill the fields, shows them and focuses the first one', async () => {
    click('.edit-notes');
    await fixture.whenStable();
    expect(fixture.componentInstance.opened).toBe(1);
    expect(query('.read')).toBeNull();
    expect(query('.edit-notes')).toBeNull();
    expect(query('form')?.getAttribute('aria-labelledby')).toBe('test-notes');
    expect(document.activeElement?.id).toBe('test-field');
  });

  it('«Guardar» waits for something to save, then asks the host to save', () => {
    click('.edit-notes');
    expect(query<HTMLButtonElement>('.save-notes')!.disabled).toBe(true);
    fixture.componentInstance.canSave.set(true);
    fixture.detectChanges();
    click('.save-notes');
    expect(fixture.componentInstance.saved).toBe(1);
    // It stays open until the host says the save went through.
    expect(query('#test-field')).not.toBeNull();
    fixture.componentInstance.card().close();
    fixture.detectChanges();
    expect(query('.read')).not.toBeNull();
  });

  it('a refused save shows the reason with the fields still open', () => {
    click('.edit-notes');
    fixture.componentInstance.error.set('No se pudo guardar.');
    fixture.detectChanges();
    const alert = query('[role="alert"]');
    expect(alert?.textContent).toContain('No se pudo guardar.');
    expect(alert?.id).toBe('test-notes-error');
    expect(query('#test-field')).not.toBeNull();
  });

  it('«Cancelar» goes back to reading and returns the focus to «Editar»', async () => {
    click('.edit-notes');
    click('.cancel-notes');
    await fixture.whenStable();
    expect(query('#test-field')).toBeNull();
    expect(query('.read')).not.toBeNull();
    expect(fixture.componentInstance.saved).toBe(0);
    expect(document.activeElement?.classList).toContain('edit-notes');
  });
});
