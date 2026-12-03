import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { InfoTip } from './info-tip';

@Component({
  imports: [InfoTip],
  template: `
    <label class="field">
      <span class="label-row">
        Mínimo
        <app-info-tip label="Mínimo" text="Con esa cantidad o menos avisa." />
      </span>
      <input id="tip-field" />
    </label>
  `,
})
class Host {}

describe('InfoTip', () => {
  async function setup() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const bubble = root.querySelector<HTMLElement>('[role="tooltip"]')!;
    const hover = (target: Element, over: boolean) => {
      target.dispatchEvent(new MouseEvent(over ? 'mouseenter' : 'mouseleave'));
      fixture.detectChanges();
    };
    return { fixture, root, bubble, hover };
  }

  it('shows over the label text or the icon, not over the field', async () => {
    const { root, bubble, hover } = await setup();
    expect(bubble.classList.contains('open')).toBe(false);

    hover(root.querySelector('.label-row')!, true);
    expect(bubble.classList.contains('open')).toBe(true);
    hover(root.querySelector('.label-row')!, false);
    expect(bubble.classList.contains('open')).toBe(false);

    hover(root.querySelector('#tip-field')!, true);
    expect(bubble.classList.contains('open')).toBe(false);
  });

  it('is not the control of its label, so the label still leads to the field', async () => {
    const { root } = await setup();
    const label = root.querySelector('label')!;
    expect(label.control?.id).toBe('tip-field');
    expect(root.querySelector('app-info-tip button')).toBeNull();
  });

  it('toggles with a click without reaching the field, and Escape closes it', async () => {
    const { fixture, root, bubble } = await setup();
    const icon = root.querySelector<HTMLElement>('[role="button"]')!;
    expect(icon.tabIndex).toBe(-1);
    expect(icon.getAttribute('aria-describedby')).toBe(bubble.id);

    icon.click();
    fixture.detectChanges();
    expect(bubble.classList.contains('open')).toBe(true);
    expect(document.activeElement?.id).not.toBe('tip-field');

    icon.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(bubble.classList.contains('open')).toBe(false);
  });
});
