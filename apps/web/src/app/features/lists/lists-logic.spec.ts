import { aliasError, cleanAlias, sortByRecent } from './lists-logic';

describe('lists-logic: capture alias', () => {
  it('cleanAlias lowercases and removes spaces', () => {
    expect(cleanAlias('  Peli ')).toBe('peli');
    expect(cleanAlias('mi lista')).toBe('milista');
  });

  it('an empty or valid alias has no error', () => {
    expect(aliasError('')).toBeNull();
    expect(aliasError('peli')).toBeNull();
    expect(aliasError('compra2')).toBeNull();
    expect(aliasError('a'.repeat(20))).toBeNull();
  });

  it('explains why it is not valid', () => {
    expect(aliasError('1peli')).toBe('Debe empezar por una letra');
    expect(aliasError('a')).toBe('Necesita al menos 2 caracteres');
    expect(aliasError('a'.repeat(21))).toBe('Máximo 20 caracteres');
    expect(aliasError('película')).toBe('Solo letras sin tilde y números, sin espacios');
    expect(aliasError('a-b')).toBe('Solo letras sin tilde y números, sin espacios');
  });
});

describe('lists-logic: recency order', () => {
  const l = (id: string, updatedAt: string, order = 1000) => ({ id, updatedAt, order });
  const ids = (lists: { id: string }[]) => lists.map((x) => x.id);

  it('puts the most recently edited first', () => {
    const lists = [
      l('a', '2026-11-01T10:00:00.000Z'),
      l('b', '2026-11-03T10:00:00.000Z'),
      l('c', '2026-11-02T10:00:00.000Z'),
    ];
    expect(ids(sortByRecent(lists))).toEqual(['b', 'c', 'a']);
  });

  it('breaks ties by the old manual order and then keeps the input order', () => {
    const same = '2026-11-01T10:00:00.000Z';
    expect(ids(sortByRecent([l('a', same, 3000), l('b', same, 1000), l('c', same, 2000)]))).toEqual(
      ['b', 'c', 'a'],
    );
    expect(ids(sortByRecent([l('x', same), l('y', same), l('z', same)]))).toEqual(['x', 'y', 'z']);
  });

  it('does not mutate the input', () => {
    const lists = [l('a', '2026-11-01T10:00:00.000Z'), l('b', '2026-11-02T10:00:00.000Z')];
    sortByRecent(lists);
    expect(ids(lists)).toEqual(['a', 'b']);
  });
});
