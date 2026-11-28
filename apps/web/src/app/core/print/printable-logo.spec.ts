import { describe, expect, it } from 'vitest';
import { ditherToMonochrome } from './printable-logo';

/** A width × height picture filled with one RGBA colour. */
function filled(width: number, height: number, rgba: [number, number, number, number]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return data;
}

function blackShare(data: Uint8ClampedArray): number {
  let black = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] === 0) black++;
  return black / (data.length / 4);
}

describe('ditherToMonochrome', () => {
  it('leaves only pure black or white, fully opaque', () => {
    const data = filled(8, 8, [90, 140, 200, 255]);
    ditherToMonochrome(data, 8, 8);
    for (let i = 0; i < data.length; i += 4) {
      expect([0, 255]).toContain(data[i]);
      expect(data[i + 1]).toBe(data[i]);
      expect(data[i + 2]).toBe(data[i]);
      expect(data[i + 3]).toBe(255);
    }
  });

  it('keeps a mid grey as a mix of dots instead of dropping it', () => {
    const data = filled(16, 16, [128, 128, 128, 255]);
    ditherToMonochrome(data, 16, 16);
    expect(blackShare(data)).toBeGreaterThan(0.4);
    expect(blackShare(data)).toBeLessThan(0.6);
  });

  it('keeps a light grey as some dots, which a plain threshold would erase', () => {
    const data = filled(16, 16, [200, 200, 200, 255]);
    ditherToMonochrome(data, 16, 16);
    expect(blackShare(data)).toBeGreaterThan(0.1);
    expect(blackShare(data)).toBeLessThan(0.35);
  });

  it('prints black as black and treats transparency as paper', () => {
    const black = filled(4, 4, [0, 0, 0, 255]);
    ditherToMonochrome(black, 4, 4);
    expect(blackShare(black)).toBe(1);

    const clear = filled(4, 4, [0, 0, 0, 0]);
    ditherToMonochrome(clear, 4, 4);
    expect(blackShare(clear)).toBe(0);
  });
});
