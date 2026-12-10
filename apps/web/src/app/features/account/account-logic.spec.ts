import {
  checklistPasses,
  contactChanges,
  contactDraftOf,
  describeDevice,
  hasChanges,
  passwordChecklist,
} from './account-logic';

const STORED = {
  displayName: 'Ana García',
  email: 'ana@ejemplo.es',
  address: { line1: 'Calle Mayor 1', postalCode: '28013', city: 'Madrid', country: 'España' },
};

describe('contactChanges', () => {
  it('an untouched form changes nothing', () => {
    const result = contactChanges(STORED, contactDraftOf(STORED));
    expect(result.error).toBeUndefined();
    expect(hasChanges(result.changes)).toBe(false);
  });

  it('sends only what changed, trimmed, and clears emptied fields', () => {
    const draft = {
      ...contactDraftOf(STORED),
      displayName: '  Ana  ',
      email: '',
      phone: '600 1 2 3',
    };
    expect(contactChanges(STORED, draft).changes).toEqual({
      displayName: 'Ana',
      email: null,
      phone: '600 1 2 3',
    });
  });

  it('the email goes lowercase and a malformed one is refused', () => {
    const draft = { ...contactDraftOf(STORED), email: 'ANA@Ejemplo.ES' };
    expect(contactChanges(STORED, draft).changes).toEqual({});
    expect(contactChanges(STORED, { ...draft, email: 'ana@' }).error).toEqual({
      field: 'email',
      message: 'El correo no parece válido.',
    });
  });

  it('a phone with letters is refused', () => {
    const draft = { ...contactDraftOf(null), phone: '600-ABC' };
    expect(contactChanges(null, draft).error?.field).toBe('phone');
  });

  it('an address goes whole, and says which required parts are missing', () => {
    const draft = { ...contactDraftOf(null), line1: 'Calle Sol 2', city: 'Sevilla' };
    expect(contactChanges(null, draft).error).toEqual({
      field: 'postalCode',
      message: 'Para guardar la dirección falta el código postal y el país.',
    });
    const full = { ...draft, postalCode: '41001', country: 'España', line2: ' 3.º ' };
    expect(contactChanges(null, full).changes.address).toEqual({
      line1: 'Calle Sol 2',
      line2: '3.º',
      postalCode: '41001',
      city: 'Sevilla',
      country: 'España',
    });
  });

  it('emptying every address field removes the address', () => {
    const draft = {
      ...contactDraftOf(STORED),
      line1: '',
      postalCode: '',
      city: '',
      country: '',
    };
    expect(contactChanges(STORED, draft).changes).toEqual({ address: null });
  });
});

describe('passwordChecklist', () => {
  it('ticks each rule and the confirmation as they are met', () => {
    const empty = passwordChecklist('', '', { username: 'ana', currentPassword: 'vieja' });
    expect(empty.map((check) => [check.id, check.ok])).toEqual([
      ['length', false],
      ['username', true],
      ['common', true],
      ['different', true],
      ['match', false],
    ]);
    const good = passwordChecklist('caballo grapa pila', 'caballo grapa pila', {
      username: 'ana',
      currentPassword: 'vieja',
    });
    expect(checklistPasses(good)).toBe(true);
  });

  it('a password with the username or equal to the current one fails', () => {
    const withName = passwordChecklist('soy-ana-y-punto', 'soy-ana-y-punto', { username: 'ana' });
    expect(withName.find((check) => check.id === 'username')?.ok).toBe(false);
    const same = passwordChecklist('misma clave larga', 'misma clave larga', {
      username: 'luis',
      currentPassword: 'misma clave larga',
    });
    expect(same.find((check) => check.id === 'different')?.ok).toBe(false);
    expect(checklistPasses(same)).toBe(false);
  });
});

describe('describeDevice', () => {
  it('names the browser and the system', () => {
    expect(
      describeDevice(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
      ),
    ).toBe('Chrome en Windows');
    expect(
      describeDevice(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      ),
    ).toBe('Safari en iOS');
    expect(
      describeDevice('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'),
    ).toBe('Firefox en Linux');
  });

  it('falls back when unknown', () => {
    expect(describeDevice(undefined)).toBe('Dispositivo desconocido');
    expect(describeDevice('curl/8.0')).toBe('Dispositivo desconocido');
  });
});
