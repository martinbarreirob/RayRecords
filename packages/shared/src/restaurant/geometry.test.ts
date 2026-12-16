import { describe, expect, it } from 'vitest';
import { CHAIR_SIZE_M } from './constants';
import {
  boxOf,
  chairOutward,
  chairPolygon,
  chairPositions,
  chairsPerSide,
  circlePolygon,
  insideRoom,
  minGap,
  obstaclePolygon,
  pointInPolygon,
  polygonArea,
  polygonGap,
  polygonsOverlap,
  rectPolygon,
  rotate,
  sideCapacity,
  tableBody,
  tableFootprint,
  wallGap,
} from './geometry';
import { table, rect6 } from './test-fixtures';

const close = (value: number, expected: number) => expect(value).toBeCloseTo(expected, 6);

describe('rotate and rectPolygon', () => {
  it('turns clockwise on screen (y down)', () => {
    const p = rotate({ x: 1, y: 0 }, 90);
    close(p.x, 0);
    close(p.y, 1);
  });

  it('a rectangle turned 90° swaps its extents', () => {
    const box = boxOf([rectPolygon(5, 5, 2, 1, 90)]);
    close(box.maxX - box.minX, 1);
    close(box.maxY - box.minY, 2);
  });

  it('a square turned 45° reaches its half diagonal', () => {
    const box = boxOf([rectPolygon(0, 0, 1, 1, 45)]);
    close(box.maxX, Math.SQRT1_2);
  });

  it('an obstacle turns around its centre, its rect being top-left', () => {
    const box = boxOf([obstaclePolygon({ rect: { x: 1, y: 1, w: 2, h: 1 }, rotation: 90 })]);
    close(box.minX, 1.5);
    close(box.maxX, 2.5);
    close(box.minY, 0.5);
    close(box.maxY, 2.5);
  });
});

describe('tableBody', () => {
  it('draws a round table as a polygon inscribed in its circle, never larger', () => {
    const body = tableBody(table('r', 2, 2, { shape: 'round', widthM: 1, depthM: 1 }));
    expect(body).toHaveLength(64);
    for (const p of body) expect(Math.hypot(p.x - 2, p.y - 2)).toBeCloseTo(0.5, 9);
    // Between two corners it falls short of the circle by under a millimetre.
    expect(pointInPolygon({ x: 2, y: 2.4993 }, body)).toBe(true);
    expect(pointInPolygon({ x: 2.5001, y: 2 }, body)).toBe(false);
    expect(circlePolygon(0, 0, 1).length).toBe(64);
  });
});

describe('chairsPerSide', () => {
  it('a square 4-top has one chair per side', () => {
    expect(chairsPerSide({ widthM: 0.8, depthM: 0.8, seats: 4 })).toEqual({
      top: 1,
      right: 1,
      bottom: 1,
      left: 1,
    });
  });

  it('fills the long sides first: a 1.6 m 6-top is 2 + 2 and one at each end', () => {
    expect(chairsPerSide({ widthM: 1.6, depthM: 0.8, seats: 6 })).toEqual({
      top: 2,
      right: 1,
      bottom: 2,
      left: 1,
    });
  });

  it('a 1.2 m 4-top keeps the ends free', () => {
    expect(chairsPerSide({ widthM: 1.2, depthM: 0.8, seats: 4 })).toEqual({
      top: 2,
      right: 0,
      bottom: 2,
      left: 0,
    });
  });

  it('a 2-top faces its chairs across the table', () => {
    expect(chairsPerSide({ widthM: 0.7, depthM: 0.7, seats: 2 })).toEqual({
      top: 1,
      right: 0,
      bottom: 1,
      left: 0,
    });
  });

  it('a table deeper than wide has its long sides left and right', () => {
    expect(chairsPerSide({ widthM: 0.8, depthM: 1.6, seats: 4 })).toEqual({
      top: 0,
      right: 2,
      bottom: 0,
      left: 2,
    });
  });

  it('spreads seats beyond what fits round all sides', () => {
    const counts = chairsPerSide({ widthM: 0.8, depthM: 0.8, seats: 10 });
    expect(counts.top + counts.right + counts.bottom + counts.left).toBe(10);
    expect(counts).toEqual({ top: 3, right: 2, bottom: 3, left: 2 });
  });

  it('a side fits one chair per 0.6 m and always at least one', () => {
    expect(sideCapacity(0.3)).toBe(1);
    expect(sideCapacity(1.2)).toBe(2);
    expect(sideCapacity(1.79)).toBe(2);
    expect(sideCapacity(1.8)).toBe(3);
  });
});

describe('chairPositions', () => {
  it('puts each chair touching the middle of its side', () => {
    const chairs = chairPositions(table('a', 2, 2));
    expect(chairs.map((c) => c.side)).toEqual(['top', 'right', 'bottom', 'left']);
    close(chairs[0]!.x, 2);
    close(chairs[0]!.y, 2 - 0.4 - CHAIR_SIZE_M / 2);
    close(chairs[1]!.x, 2 + 0.4 + CHAIR_SIZE_M / 2);
    close(chairs[1]!.y, 2);
    // Touching, not overlapping, the table top.
    const body = tableBody(table('a', 2, 2));
    for (const chair of chairs) {
      expect(polygonsOverlap(chairPolygon(chair), body)).toBe(false);
      expect(polygonGap(chairPolygon(chair), body).distance).toBeLessThan(1e-9);
    }
  });

  it('spreads chairs evenly along a long side', () => {
    const top = chairPositions(rect6('a', 5, 5)).filter((c) => c.side === 'top');
    expect(top.map((c) => Math.round(c.x * 100) / 100)).toEqual([4.6, 5.4]);
  });

  it('turns the chairs with the table', () => {
    const chairs = chairPositions(rect6('a', 5, 5, { rotation: 90 }));
    // Turned a quarter, the long sides (top and bottom) face east and west.
    const top = chairs.filter((c) => c.side === 'top');
    for (const chair of top) close(chair.x, 5 + 0.4 + CHAIR_SIZE_M / 2);
  });

  it('places round-table chairs evenly from the top', () => {
    const chairs = chairPositions(
      table('r', 0, 0, { shape: 'round', widthM: 1, depthM: 1, seats: 4 }),
    );
    const radius = 0.5 + CHAIR_SIZE_M / 2;
    expect(chairs.map((c) => c.side)).toEqual(['around', 'around', 'around', 'around']);
    close(chairs[0]!.x, 0);
    close(chairs[0]!.y, -radius);
    close(chairs[1]!.x, radius);
    close(chairs[2]!.y, radius);
    for (const chair of chairs) close(Math.hypot(chair.x, chair.y), radius);
  });

  it('knows which way each chair backs away from its table', () => {
    const square = chairPositions(table('a', 2, 2, { rotation: 90 })).map(chairOutward);
    // Turned a quarter: the top chair now backs east, the right one south.
    close(square[0]!.x, 1);
    close(square[1]!.y, 1);
    const round = chairPositions(
      table('r', 0, 0, { shape: 'round', widthM: 1, depthM: 1, seats: 3 }),
    );
    for (const chair of round) {
      const out = chairOutward(chair);
      const radial = Math.hypot(chair.x, chair.y);
      close(out.x, chair.x / radial);
      close(out.y, chair.y / radial);
    }
  });

  it('the footprint box covers the table and its chairs', () => {
    const { box } = tableFootprint(table('a', 2, 2));
    close(box.minX, 2 - 0.4 - CHAIR_SIZE_M);
    close(box.maxY, 2 + 0.4 + CHAIR_SIZE_M);
  });
});

describe('overlap and gaps', () => {
  const a = rectPolygon(0, 0, 1, 1);

  it('shapes that only touch do not overlap', () => {
    expect(polygonsOverlap(a, rectPolygon(1, 0, 1, 1))).toBe(false);
    expect(polygonsOverlap(a, rectPolygon(0.99, 0, 1, 1))).toBe(true);
  });

  it('separates a turned square near a corner', () => {
    // The diamond's left point is 0.707 from its centre: at 1.21 it clears the corner at 0.5.
    expect(polygonsOverlap(a, rectPolygon(1.21, 1.21, 1, 1, 45))).toBe(false);
    expect(polygonsOverlap(a, rectPolygon(1.1, 0, 1, 1, 45))).toBe(true);
  });

  it('measures the free gap and where', () => {
    const gap = polygonGap(a, rectPolygon(3, 0, 1, 1));
    close(gap.distance, 2);
    close(gap.from.x, 0.5);
    close(gap.to.x, 2.5);
  });

  it('measures diagonally between corners', () => {
    close(polygonGap(a, rectPolygon(2, 2, 1, 1)).distance, Math.SQRT2);
  });

  it('gives 0 for overlapping shapes and the smallest of many', () => {
    expect(polygonGap(a, rectPolygon(0.5, 0.5, 1, 1)).distance).toBe(0);
    close(minGap([a], [rectPolygon(5, 0, 1, 1), rectPolygon(0, 2, 1, 1)]).distance, 1);
  });

  it('checks the room and the walls', () => {
    expect(insideRoom(rectPolygon(0.5, 0.5, 1, 1), 10, 10)).toBe(true);
    expect(insideRoom(rectPolygon(0.4, 0.5, 1, 1), 10, 10)).toBe(false);
    const gap = wallGap(rectPolygon(9, 5, 1, 1), 10, 10);
    close(gap.distance, 0.5);
    close(gap.to.x, 10);
  });

  it('computes polygon areas', () => {
    close(polygonArea(rectPolygon(0, 0, 2, 3, 30)), 6);
  });
});
