import { initialsOf, shownName } from './user-name';

describe('shownName', () => {
  it('is the display name, or the username without one', () => {
    expect(shownName({ username: 'ana', displayName: 'Ana García' })).toBe('Ana García');
    expect(shownName({ username: 'ana' })).toBe('ana');
    expect(shownName({ username: 'ana', displayName: '' })).toBe('ana');
  });
});

describe('initialsOf', () => {
  it('takes the first letter of two words, or two letters of one', () => {
    expect(initialsOf('Ana García')).toBe('AG');
    expect(initialsOf('ana')).toBe('AN');
    expect(initialsOf('élia.martín')).toBe('ÉM');
    expect(initialsOf('  ')).toBe('?');
  });
});
