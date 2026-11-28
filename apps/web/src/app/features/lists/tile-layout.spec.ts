import type { ListTile } from '@rayrecords/shared';
import { describe, expect, it } from 'vitest';
import {
  cellNear,
  cellOrigin,
  gridMetrics,
  moveTile,
  packTiles,
  resizeTile,
  resolveTiles,
  sameTiles,
  shiftTile,
  sizeAfterDrag,
  sizeLabel,
} from './tile-layout';

const tile = (id: string, w: 1 | 2 = 1, h: 1 | 2 = 1): ListTile => ({ id, w, h });
const at = (tiles: readonly ListTile[], columns = 4) =>
  Object.fromEntries(packTiles(tiles, columns).map((t) => [t.id, `${t.col},${t.row}`]));
const ids = (tiles: readonly ListTile[]) => tiles.map((t) => t.id).join('');

describe('resolveTiles', () => {
  it('lays the lists out by itself while nothing is saved: two big ones, the calendar, the rest', () => {
    expect(resolveTiles([], ['a', 'b', 'c', 'd'], 'ev')).toEqual([
      tile('a', 2, 2),
      tile('b', 2, 2),
      tile('ev'),
      tile('c'),
      tile('d'),
    ]);
    expect(resolveTiles([], [], 'ev')).toEqual([tile('ev')]);
  });

  it('keeps the saved order and sizes, drops what is gone and adds new lists at the end', () => {
    const saved = [tile('c', 2, 1), tile('gone', 2, 2), tile('ev', 1, 2), tile('a')];
    expect(resolveTiles(saved, ['a', 'b', 'c'], 'ev')).toEqual([
      tile('c', 2, 1),
      tile('ev', 1, 2),
      tile('a'),
      tile('b'),
    ]);
  });

  it('goes back to the automatic layout when nothing saved still exists', () => {
    expect(resolveTiles([tile('gone', 2, 2)], ['a'], 'ev')).toEqual([tile('a', 2, 2), tile('ev')]);
  });
});

describe('packTiles', () => {
  it('fills each row from the left and starts another when one is full', () => {
    expect(at([tile('a'), tile('b'), tile('c'), tile('d'), tile('e')])).toEqual({
      a: '0,0',
      b: '1,0',
      c: '2,0',
      d: '3,0',
      e: '0,1',
    });
  });

  it('lets small tiles fill the gaps a big one leaves', () => {
    // a takes two columns and two rows; b is a wide one next to it; c and d go under b.
    const placed = at([tile('a', 2, 2), tile('b', 2, 1), tile('c'), tile('d'), tile('e')]);
    expect(placed).toEqual({ a: '0,0', b: '2,0', c: '2,1', d: '3,1', e: '0,2' });
  });

  it('sends a tile that does not fit to the next row and fills the gap with a later one', () => {
    const placed = at([tile('a'), tile('b'), tile('c'), tile('wide', 2, 1), tile('small')]);
    expect(placed).toEqual({ a: '0,0', b: '1,0', c: '2,0', wide: '0,1', small: '3,0' });
  });

  it('cuts a wide tile to a grid of one column', () => {
    const placed = packTiles([tile('a', 2, 2), tile('b')], 1);
    expect(placed.map((t) => `${t.col},${t.row}`)).toEqual(['0,0', '0,2']);
    // The placed tile says the width it really takes, so it never asks for a column that is not there.
    expect(placed.map((t) => `${t.w}x${t.h}`)).toEqual(['1x2', '1x1']);
  });
});

describe('moveTile', () => {
  const tiles = [tile('a', 2, 2), tile('b', 2, 2), tile('c'), tile('d'), tile('p', 2, 1)];

  it('brings a tile to the first place and the rest flow after it', () => {
    const next = moveTile(tiles, 'p', { col: 0, row: 0 });
    expect(ids(next)).toBe('pabcd');
    expect(at(next)['p']).toBe('0,0');
  });

  it('drops the tile as near the cell as the packing allows', () => {
    const row = [tile('a'), tile('b'), tile('c'), tile('d'), tile('e')];
    expect(ids(moveTile(row, 'e', { col: 2, row: 0 }))).toBe('abecd');
    expect(ids(moveTile(row, 'a', { col: 0, row: 1 }))).toBe('bcdea');
  });

  it('leaves the tile where it is when no other place is nearer', () => {
    const row = [tile('a'), tile('b'), tile('c')];
    expect(ids(moveTile(row, 'b', { col: 1, row: 0 }))).toBe('abc');
    // Beyond the last tile there is no cell to take: the last place is the nearest.
    expect(ids(moveTile(row, 'a', { col: 3, row: 4 }))).toBe('bca');
    expect(moveTile(row, 'nope', { col: 0, row: 0 })).toEqual(row);
  });
});

describe('shiftTile and resizeTile', () => {
  const row = [tile('a'), tile('b'), tile('c')];

  it('moves a tile one place earlier or later, and stops at the ends', () => {
    expect(ids(shiftTile(row, 'b', -1))).toBe('bac');
    expect(ids(shiftTile(row, 'b', 1))).toBe('acb');
    expect(ids(shiftTile(row, 'a', -1))).toBe('abc');
    expect(ids(shiftTile(row, 'c', 1))).toBe('abc');
  });

  it('resizes one tile, never beyond two cells or under one', () => {
    expect(resizeTile(row, 'b', { w: 2, h: 2 })[1]).toEqual(tile('b', 2, 2));
    expect(resizeTile(row, 'b', { w: 5, h: 0 })[1]).toEqual(tile('b', 2, 1));
    expect(sameTiles(resizeTile(row, 'b', { w: 1, h: 1 }), row)).toBe(true);
    expect(sameTiles(resizeTile(row, 'b', { w: 2, h: 1 }), row)).toBe(false);
    expect(sameTiles(shiftTile(row, 'b', 1), row)).toBe(false);
  });
});

describe('the grid on screen', () => {
  // 4 columns of 100 px with 20 px between them; rows of 176 px.
  const m = gridMetrics(460, 4, 20);

  it('works out the cell width and where each cell starts', () => {
    expect(m.cell).toBe(100);
    expect(cellOrigin({ col: 2, row: 1 }, m)).toEqual({ x: 240, y: 196 });
  });

  it('finds the cell nearest to a point, inside the grid', () => {
    expect(cellNear({ x: 250, y: 190 }, 1, m)).toEqual({ col: 2, row: 1 });
    expect(cellNear({ x: -80, y: -40 }, 1, m)).toEqual({ col: 0, row: 0 });
    // A wide tile cannot start on the last column.
    expect(cellNear({ x: 900, y: 0 }, 2, m)).toEqual({ col: 2, row: 0 });
    expect(cellNear({ x: 900, y: 0 }, 1, m)).toEqual({ col: 3, row: 0 });
  });

  it('grows or shrinks a tile once the corner is dragged half a cell', () => {
    const small = { w: 1, h: 1 } as const;
    expect(sizeAfterDrag(small, 50, 80, m)).toEqual({ w: 1, h: 1 });
    expect(sizeAfterDrag(small, 70, 20, m)).toEqual({ w: 2, h: 1 });
    expect(sizeAfterDrag(small, 20, 120, m)).toEqual({ w: 1, h: 2 });
    expect(sizeAfterDrag(small, 900, 900, m)).toEqual({ w: 2, h: 2 });
    expect(sizeAfterDrag({ w: 2, h: 2 }, -70, -120, m)).toEqual({ w: 1, h: 1 });
    // One column: nothing to widen into.
    expect(sizeAfterDrag(small, 900, 0, gridMetrics(300, 1, 20))).toEqual({ w: 1, h: 1 });
  });

  it('names a size as columns by rows', () => {
    expect(sizeLabel({ w: 2, h: 1 })).toBe('2 × 1');
  });
});
