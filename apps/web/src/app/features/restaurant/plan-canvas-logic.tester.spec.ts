import { describe, expect, it } from 'vitest';
import {
  angleTo,
  duplicateElements,
  handlePositions,
  hitTest,
  historyOf,
  moveElements,
  panBy,
  planToScreen,
  pushHistory,
  redoHistory,
  resizeElement,
  screenToPlan,
  setRotation,
  undoHistory,
  zoomAt,
} from './plan-canvas-logic';
import { counterIds, planData, table } from './restaurant-testing';

/** Tester checks of the canvas maths beyond the implementer's spec. */

describe('tester: screen and metres under zoom and pan', () => {
  it('a room point stays under the pointer through any sequence of zooms and pans', () => {
    let view = { x: -1.3, y: 0.7, scale: 37 };
    const anchor = { x: 211, y: 143 };
    const fixed = screenToPlan(view, anchor);
    view = zoomAt(view, 1.25, anchor);
    view = zoomAt(view, 1.25, anchor);
    view = zoomAt(view, 1 / 1.25, anchor);
    const back = planToScreen(view, fixed);
    expect(back.x).toBeCloseTo(anchor.x, 6);
    expect(back.y).toBeCloseTo(anchor.y, 6);
    // A pan of n pixels moves every room point n pixels on screen.
    const panned = panBy(view, 40, -25);
    const moved = planToScreen(panned, fixed);
    expect(moved.x).toBeCloseTo(anchor.x + 40, 6);
    expect(moved.y).toBeCloseTo(anchor.y - 25, 6);
  });

  it('zooming past the limits keeps the anchor still too', () => {
    const view = { x: 0, y: 0, scale: 390 };
    const anchor = { x: 100, y: 100 };
    const fixed = screenToPlan(view, anchor);
    const zoomed = zoomAt(view, 10, anchor);
    expect(zoomed.scale).toBe(400);
    const back = planToScreen(zoomed, fixed);
    expect(back.x).toBeCloseTo(100, 6);
    expect(back.y).toBeCloseTo(100, 6);
  });
});

describe('tester: hit testing', () => {
  it('a rect table turned 90° is hit along its new long axis only', () => {
    const plan = planData({
      tables: [table('t1', 5, 5, { shape: 'rect', widthM: 2, depthM: 0.8, rotation: 90 })],
    });
    // Long side now vertical: half length 1 + 0.45 chair margin.
    expect(hitTest(plan, { x: 5, y: 6.3 })?.id).toBe('t1');
    expect(hitTest(plan, { x: 6.3, y: 5 })).toBeNull();
  });

  it('a round table is hit as a circle, not as its bounding square', () => {
    const plan = planData({
      tables: [table('t1', 5, 5, { shape: 'round', widthM: 0.9, depthM: 0.9 })],
    });
    // Grown radius 0.45 + 0.45 = 0.9; the square corner at 0.85, 0.85 is 1.2 m away.
    expect(hitTest(plan, { x: 5.6, y: 5.6 })?.id).toBe('t1');
    expect(hitTest(plan, { x: 5.85, y: 5.85 })).toBeNull();
  });

  it('a turned obstacle is hit by its turned footprint', () => {
    const plan = planData({
      tables: [],
      obstacles: [{ id: 'o1', kind: 'bar', rotation: 90, rect: { x: 3, y: 4.65, w: 3, h: 0.7 } }],
    });
    // Centre 4.5, 5: turned, it spans y 3.5..6.5 and x 4.15..4.85.
    expect(hitTest(plan, { x: 4.5, y: 3.7 })?.id).toBe('o1');
    expect(hitTest(plan, { x: 3.2, y: 5 })).toBeNull();
  });
});

describe('tester: transforms', () => {
  it('rotation follows the handle about the centre of the element', () => {
    const plan = planData({ tables: [table('t1', 4, 4, { shape: 'rect', widthM: 1.6 })] });
    const center = { x: 4, y: 4 };
    // Handle dragged to the right of the centre: 90°.
    const turned = setRotation(plan, 't1', angleTo(center, { x: 6, y: 4 }));
    expect(turned.tables[0]).toMatchObject({ x: 4, y: 4, rotation: 90 });
    // The rotate handle of the turned table is now to the right of its centre.
    const handles = handlePositions(turned, 't1', 0.5)!;
    expect(handles.rotate!.x).toBeGreaterThan(4);
    expect(handles.rotate!.y).toBeCloseTo(4, 6);
  });

  it('resizing a turned obstacle keeps its centre and turn', () => {
    const plan = planData({
      tables: [],
      obstacles: [{ id: 'o1', kind: 'bar', rotation: 90, rect: { x: 3, y: 4.65, w: 3, h: 0.7 } }],
    });
    // Corner handle of the turned bar dragged to local (2, 0.5) => 4 x 1.
    const resized = resizeElement(plan, 'o1', { x: 4.5 - 0.5, y: 5 + 2 });
    const o = resized.obstacles[0]!;
    expect(o.rotation).toBe(90);
    expect(o.rect.w).toBe(4);
    expect(o.rect.h).toBe(1);
    expect(o.rect.x + o.rect.w / 2).toBeCloseTo(4.5, 6);
    expect(o.rect.y + o.rect.h / 2).toBeCloseTo(5, 6);
  });

  it('Alt (no snap step) moves a group by the exact pointer delta', () => {
    const plan = planData();
    const moved = moveElements(plan, ['t1', 't2'], 0.123, -0.071, 0);
    expect(moved.tables[0]).toMatchObject({ x: 2.12, y: 1.93 });
    expect(moved.tables[1]).toMatchObject({ x: 5.12, y: 1.93 });
  });

  it('duplicating several tables gives every copy a label not used anywhere', () => {
    const plan = planData({
      tables: [table('t1', 2, 2), table('t3', 5, 2), table('t4', 2, 5)],
    });
    const copy = duplicateElements(plan, ['t1', 't3', 't4'], counterIds());
    const labels = copy.plan.tables.map((t) => t.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels.slice(3)).toEqual(['2', '5', '6']);
  });
});

describe('tester: undo stack', () => {
  it('a merged run is undone in one step back to the state before the run', () => {
    let h = historyOf('a');
    h = pushHistory(h, 'b');
    h = pushHistory(h, 'c', 'nudge');
    h = pushHistory(h, 'd', 'nudge');
    expect(undoHistory(h).present).toBe('b');
  });

  it('after an undo the same key starts a new step instead of merging', () => {
    let h = historyOf('a');
    h = pushHistory(h, 'b', 'nudge');
    h = undoHistory(h);
    h = pushHistory(h, 'c', 'nudge');
    h = pushHistory(h, 'd', 'other');
    h = undoHistory(h);
    expect(h.present).toBe('c');
    h = undoHistory(h);
    expect(h.present).toBe('a');
    expect(redoHistory(redoHistory(h)).present).toBe('d');
  });
});
