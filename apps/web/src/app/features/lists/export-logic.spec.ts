import type { Item, List } from '@rayrecords/shared';
import { exportFileName, itemToText, itemsToCsv, itemsToText } from './export-logic';

function list(extra: Partial<List> = {}): List {
  return {
    id: 'l1',
    name: 'Tareas',
    slug: 'tareas',
    kind: 'board',
    fieldDefs: [],
    order: 0,
    archived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  };
}

function item(title: string, extra: Partial<Item> = {}): Item {
  return {
    id: title,
    listId: 'l1',
    title,
    tags: [],
    extra: {},
    order: 0,
    source: 'manual',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  };
}

const board = list({
  board: {
    columns: [
      { key: 'todo', label: 'Por hacer' },
      { key: 'done', label: 'Hecho' },
    ],
  },
});

describe('itemsToCsv', () => {
  it('writes a header and one row per item, with the fields of the list', () => {
    const shopping = list({
      kind: 'shopping',
      fieldDefs: [{ key: 'price', label: 'Precio', type: 'money' }],
    });
    const csv = itemsToCsv(shopping, [
      item('Pan', { extra: { price: 125 }, tags: ['casa', 'semana'], doneAt: '2026-01-02' }),
    ]);

    expect(csv.split('\r\n')).toEqual([
      'Título,Hecho,Precio,Fecha,Etiquetas,Enlace,Notas',
      'Pan,Sí,1.25,,"casa, semana",,',
    ]);
  });

  it('quotes commas, quotes and line breaks', () => {
    const csv = itemsToCsv(list({ kind: 'free' }), [item('Di "hola", ya', { text: 'uno\ndos' })]);

    expect(csv).toContain('"Di ""hola"", ya",No,,,,"uno\ndos"');
  });

  it('on a board adds state and priority and follows the order of the columns', () => {
    const csv = itemsToCsv(board, [
      item('b', { column: 'done' }),
      item('a', { column: 'todo', extra: { priority: 'high' } }),
      item('c', { column: 'gone' }),
    ]);

    expect(csv.split('\r\n')).toEqual([
      'Título,Estado,Hecho,Prioridad,Fecha,Etiquetas,Enlace,Notas',
      'a,Por hacer,No,Alta,,,,',
      'b,Hecho,No,,,,,',
      'c,Sin estado,No,,,,,',
    ]);
  });
});

describe('itemsToText', () => {
  it('groups a board by column, with the data and the notes under each card', () => {
    const text = itemsToText(board, [
      item('Arreglar el login', {
        column: 'todo',
        extra: { priority: 'urgent' },
        dueDate: '2026-12-01',
        time: '10:00',
        tags: ['bug'],
        text: 'Falla en móvil\n\nRevisar la cookie',
      }),
      item('Publicar', { column: 'done', doneAt: '2026-01-02' }),
    ]);

    expect(text).toBe(
      [
        '# Tareas',
        '',
        '## Por hacer (1)',
        '',
        '- [ ] Arreglar el login',
        '  Prioridad: Urgente · Fecha: 2026-12-01 10:00 · Etiquetas: bug',
        '  > Falla en móvil',
        '  >',
        '  > Revisar la cookie',
        '',
        '## Hecho (1)',
        '',
        '- [x] Publicar',
        '',
      ].join('\n'),
    );
  });

  it('a plain list has no headings and shows amounts as the app does', () => {
    const shopping = list({
      name: 'Compra',
      kind: 'shopping',
      fieldDefs: [{ key: 'price', label: 'Precio', type: 'money' }],
    });
    const text = itemsToText(shopping, [item('Pan', { extra: { price: 125 } })]);

    expect(text).toMatch(/^# Compra\n\n- \[ \] Pan\n {2}Precio: 1,25\s€\n$/);
  });
});

describe('itemToText', () => {
  it('writes the task alone: title, where it stands and its notes untouched', () => {
    const text = itemToText(
      board,
      item('Arreglar el login', {
        column: 'todo',
        extra: { priority: 'high' },
        tags: ['bug'],
        text: 'Falla en **móvil**\n\n- revisar la cookie',
      }),
    );

    expect(text).toBe(
      [
        '# Arreglar el login',
        '',
        '- Lista: Tareas',
        '- Estado: Por hacer',
        '- Prioridad: Alta',
        '- Etiquetas: bug',
        '',
        'Falla en **móvil**',
        '',
        '- revisar la cookie',
        '',
      ].join('\n'),
    );
  });

  it('says when it is done and leaves out what it does not have', () => {
    const text = itemToText(list({ kind: 'free' }), item('Pan', { doneAt: '2026-01-02' }));

    expect(text).toBe('# Pan\n\n- Lista: Tareas\n- Hecho: Sí\n');
  });
});

describe('exportFileName', () => {
  it('joins the slug, the day and the extension', () => {
    expect(exportFileName(board, 'csv', '2026-11-29')).toBe('tareas-2026-11-29.csv');
  });
});
