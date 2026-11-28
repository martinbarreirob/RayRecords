import { describe, expect, it } from 'vitest';
import { BREAKPOINTS, QUERIES, SHORT_HEIGHT } from './breakpoints';
import { PHONE_QUERY } from './viewport';

describe('breakpoints', () => {
  it('orders the sizes and gives the components the same phone query as the style files', () => {
    expect(BREAKPOINTS.tablet).toBeLessThan(BREAKPOINTS.laptop);
    expect(BREAKPOINTS.laptop).toBeLessThan(BREAKPOINTS.desktop);
    expect(QUERIES.phone).toContain(String(BREAKPOINTS.tablet));
    expect(PHONE_QUERY).toBe(QUERIES.phone);
    expect(QUERIES.short).toContain(String(SHORT_HEIGHT));
  });
});
