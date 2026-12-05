import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { providePrimeNgTheme } from '../../../core/theme/provide-primeng';
import { TicketVoidDialog } from './ticket-void-dialog';

describe('TicketVoidDialog', () => {
  function setup(number = 51) {
    TestBed.configureTestingModule({ providers: [providePrimeNgTheme()] });
    const fixture = TestBed.createComponent(TicketVoidDialog);
    const confirmed: number[] = [];
    fixture.componentInstance.confirmed.subscribe((value) => confirmed.push(value));
    fixture.componentRef.setInput('number', number);
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();
    return { fixture, confirmed };
  }

  const doc = () => document.body;
  const confirmButton = () =>
    [...doc().querySelectorAll<HTMLButtonElement>('button')].find(
      (node) => node.textContent?.trim() === 'Anular ticket',
    )!;

  /** Lets the ngModel of the box register before it is typed in, then types. */
  async function type(fixture: ComponentFixture<TicketVoidDialog>, text: string): Promise<void> {
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    const input = doc().querySelector<HTMLInputElement>('#ticket-void-number')!;
    input.value = text;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  it('shows the number of the ticket to void', () => {
    setup();
    expect(doc().textContent).toContain('000051');
  });

  it('waits for the number typed again before it voids', async () => {
    const { fixture, confirmed } = setup();
    expect(confirmButton().disabled).toBe(true);

    await type(fixture, '52');
    expect(confirmButton().disabled).toBe(true);
    doc().querySelector('form')!.dispatchEvent(new Event('submit'));
    expect(confirmed).toEqual([]);

    // With or without the zeros in front.
    await type(fixture, '000051');
    expect(confirmButton().disabled).toBe(false);
    await type(fixture, '51');
    expect(confirmButton().disabled).toBe(false);
    doc().querySelector('form')!.dispatchEvent(new Event('submit'));
    expect(confirmed).toEqual([51]);
  });

  it('starts empty every time it opens', async () => {
    const { fixture } = setup();
    await type(fixture, '51');
    fixture.componentRef.setInput('open', false);
    fixture.detectChanges();
    fixture.componentRef.setInput('open', true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(doc().querySelector<HTMLInputElement>('#ticket-void-number')!.value).toBe('');
  });
});
