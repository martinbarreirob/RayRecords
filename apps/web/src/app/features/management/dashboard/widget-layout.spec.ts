import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LAYOUT,
  WIDGETS,
  WIDGET_NAMES,
  addWidget,
  hiddenWidgets,
  resolveLayout,
} from './widget-layout';

describe('widget layout', () => {
  it('shows the default arrangement until something is saved', () => {
    expect(resolveLayout([])).toEqual([...DEFAULT_LAYOUT]);
    expect(DEFAULT_LAYOUT.map((tile) => tile.id)).toContain('manufacturers');
  });

  it('keeps a saved arrangement as it is, without adding what it does not mention', () => {
    const saved = [
      { id: 'daily' as const, w: 4, h: 3 },
      { id: 'sales' as const, w: 2, h: 1 },
    ];
    expect(resolveLayout(saved)).toEqual(saved);
  });

  it('offers the widgets that are not on the dashboard', () => {
    const hidden = hiddenWidgets(DEFAULT_LAYOUT).map((widget) => widget.id);
    expect(hidden).toEqual(['purchases', 'lowStock']);
    expect(hiddenWidgets(WIDGETS.map(({ id, w, h }) => ({ id, w, h })))).toEqual([]);
  });

  it('adds a widget at the end at its usual size, once', () => {
    const added = addWidget(DEFAULT_LAYOUT, 'lowStock');
    expect(added.at(-1)).toEqual({ id: 'lowStock', w: 1, h: 2 });
    expect(addWidget(added, 'lowStock')).toEqual(added);
  });

  it('names every widget', () => {
    for (const widget of WIDGETS) expect(WIDGET_NAMES[widget.id]).toBe(widget.name);
  });
});
