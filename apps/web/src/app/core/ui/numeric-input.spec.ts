import { describe, expect, it } from 'vitest';
import { acceptsNumeric, sanitizeNumeric } from './numeric-input';

describe('numeric input', () => {
  it('takes only digits in a whole number', () => {
    expect(acceptsNumeric('', 'integer')).toBe(true);
    expect(acceptsNumeric('120', 'integer')).toBe(true);
    expect(acceptsNumeric('12a', 'integer')).toBe(false);
    expect(acceptsNumeric('1,5', 'integer')).toBe(false);
    expect(acceptsNumeric('-3', 'integer')).toBe(false);
  });

  it('takes an amount with a comma or a dot and two decimals at most', () => {
    expect(acceptsNumeric('12', 'decimal')).toBe(true);
    expect(acceptsNumeric('12,', 'decimal')).toBe(true);
    expect(acceptsNumeric('12,5', 'decimal')).toBe(true);
    expect(acceptsNumeric('12.50', 'decimal')).toBe(true);
    expect(acceptsNumeric('12,505', 'decimal')).toBe(false);
    expect(acceptsNumeric('1,2,3', 'decimal')).toBe(false);
    expect(acceptsNumeric('12€', 'decimal')).toBe(false);
  });

  it('cleans what was pasted', () => {
    expect(sanitizeNumeric('12 uds.', 'integer')).toBe('12');
    expect(sanitizeNumeric('abc', 'integer')).toBe('');
    expect(sanitizeNumeric('12,50 €', 'decimal')).toBe('12,50');
    expect(sanitizeNumeric('€ 7.999', 'decimal')).toBe('7.99');
    expect(sanitizeNumeric('precio 8', 'decimal')).toBe('8');
  });
});
