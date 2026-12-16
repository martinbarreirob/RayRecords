import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { PlanCanvas, type CanvasGesture } from './plan-canvas';
import { planData } from './restaurant-testing';

@Component({
  imports: [PlanCanvas],
  template: `<app-plan-canvas
    [plan]="plan"
    [mode]="mode()"
    (gesture)="gestures.push($event)"
    (picked)="picked.push($event.id)"
  />`,
})
class Host {
  readonly plan = planData();
  readonly mode = signal<'edit' | 'view'>('view');
  readonly gestures: CanvasGesture[] = [];
  readonly picked: string[] = [];
}

const press = (target: EventTarget, type: string, x: number, y: number) =>
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      isPrimary: true,
      clientX: x,
      clientY: y,
      button: 0,
    }),
  );

describe('tester: PlanCanvas', () => {
  function setup(mode: 'edit' | 'view') {
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.mode.set(mode);
    fixture.detectChanges();
    const canvas = fixture.debugElement.children[0]!.componentInstance as PlanCanvas;
    return { fixture, canvas, el: fixture.nativeElement as HTMLElement };
  }

  it('view mode: dragging the empty floor pans', () => {
    const { fixture, canvas, el } = setup('view');
    const before = canvas.currentView();
    press(el.querySelector('svg')!, 'pointerdown', 100, 100);
    press(document, 'pointermove', 180, 100);
    press(document, 'pointerup', 180, 100);
    expect(canvas.currentView().x).toBeLessThan(before.x);
    fixture.destroy();
  });

  it('edit mode: dragging a table emits move gestures and an end, no pan', () => {
    const { fixture, canvas, el } = setup('edit');
    const before = canvas.currentView();
    press(el.querySelector('[data-table="t1"]')!, 'pointerdown', 100, 100);
    press(document, 'pointermove', 140, 100);
    press(document, 'pointerup', 140, 100);
    const host = fixture.componentInstance;
    expect(host.picked).toEqual(['t1']);
    expect(host.gestures.map((g) => g.phase)).toEqual(['move', 'end']);
    expect(host.gestures[0]!.dx).toBeCloseTo(40 / before.scale, 6);
    expect(canvas.currentView()).toEqual(before);
    fixture.destroy();
  });

  it('a press shorter than the threshold is a click: no gesture', () => {
    const { fixture, el } = setup('edit');
    press(el.querySelector('[data-table="t2"]')!, 'pointerdown', 100, 100);
    press(document, 'pointermove', 103, 102);
    press(document, 'pointerup', 103, 102);
    expect(fixture.componentInstance.gestures).toEqual([]);
    fixture.destroy();
  });

  // FINDING: in view mode (phone, Servicio) a press on a table only selects it; the drag that
  // follows never pans, so on a phone the plan can only be moved by touching the empty floor,
  // which a full room barely has.
  it('view mode: dragging that starts on a table pans too', () => {
    const { fixture, canvas, el } = setup('view');
    const before = canvas.currentView();
    press(el.querySelector('[data-table="t1"]')!, 'pointerdown', 100, 100);
    press(document, 'pointermove', 180, 100);
    press(document, 'pointerup', 180, 100);
    expect(canvas.currentView().x).toBeLessThan(before.x);
    fixture.destroy();
  });

  it('the floor is a parquet pattern in metres, with a faint grid only while editing', () => {
    const { fixture, el } = setup('view');
    const pattern = el.querySelector('pattern#plan-floor')!;
    expect(pattern.getAttribute('width')).toBe('0.9');
    expect(pattern.getAttribute('height')).toBe('0.3');
    // The second row of planks starts half a plank along.
    const joints = [...pattern.querySelectorAll('.floor-joint')];
    expect(
      joints.some((j) => j.getAttribute('x') === '0.45' && j.getAttribute('y') === '0.15'),
    ).toBe(true);
    expect(el.querySelector('rect.floor')!.getAttribute('fill')).toBe('url(#plan-floor)');
    expect(el.querySelector('.grid-overlay')).toBeNull();
    fixture.componentInstance.mode.set('edit');
    fixture.detectChanges();
    expect(el.querySelector('.grid-overlay')).not.toBeNull();
    fixture.destroy();
  });

  it('zoomed far out the floor is plain: the joints would shimmer', () => {
    const { fixture, canvas, el } = setup('view');
    for (let i = 0; i < 12; i++) canvas.zoom(0.5);
    fixture.detectChanges();
    expect(canvas.currentView().scale).toBeLessThan(20);
    expect(el.querySelector('rect.floor')).toBeNull();
    expect(el.querySelector('rect.room')).not.toBeNull();
    fixture.destroy();
  });

  it('edit mode: Tab onto an element selects it; view mode keeps the plan out of the tab order', () => {
    const { fixture, el } = setup('edit');
    const t2 = el.querySelector<SVGElement>('[data-table="t2"]')!;
    expect(t2.getAttribute('tabindex')).toBe('0');
    expect(t2.getAttribute('role')).toBe('button');
    expect(t2.getAttribute('aria-label')).toContain('Mesa 2');
    t2.dispatchEvent(new FocusEvent('focus'));
    expect(fixture.componentInstance.picked).toEqual(['t2']);
    fixture.componentInstance.mode.set('view');
    fixture.detectChanges();
    expect(t2.getAttribute('tabindex')).toBeNull();
    expect(el.querySelector('svg')!.getAttribute('role')).toBe('img');
    fixture.destroy();
  });
});
