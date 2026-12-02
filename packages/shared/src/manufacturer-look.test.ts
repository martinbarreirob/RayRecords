import { describe, expect, it } from 'vitest';
import { manufacturerInitials } from './manufacturer-look';

describe('manufacturerInitials', () => {
  it('takes the initials of the first two words', () => {
    expect(manufacturerInitials('Distribuciones Norte')).toBe('DN');
    expect(manufacturerInitials('Cafés Altamira S.L.')).toBe('CA');
  });

  it('takes the first two letters of a one-word name', () => {
    expect(manufacturerInitials('Bijusol')).toBe('BI');
    expect(manufacturerInitials('  ñandú ')).toBe('ÑA');
  });

  it('skips link words, unless they are all there is', () => {
    expect(manufacturerInitials('Lácteos del Valle')).toBe('LV');
    expect(manufacturerInitials('La Casa de las Velas')).toBe('CV');
    expect(manufacturerInitials('De La')).toBe('DL');
  });

  it('ignores punctuation and has a mark for a name with no letters', () => {
    expect(manufacturerInitials('Acme & Co.')).toBe('AC');
    expect(manufacturerInitials('3M España')).toBe('3E');
    expect(manufacturerInitials('—')).toBe('?');
  });
});
