import {
  appendToTask,
  describeElement,
  selectorOf,
  suggestedTitle,
  summaryRows,
  summaryToText,
} from './inspect-logic';

function mount(html: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = html;
  return root;
}

describe('selectorOf', () => {
  it('joins the tag, the id and the classes, without the ones Angular adds', () => {
    const el = mount('<button id="save" class="btn ghost ng-star-inserted">x</button>');

    expect(selectorOf(el.firstElementChild!)).toBe('button#save.btn.ghost');
  });
});

describe('describeElement', () => {
  const root = mount(
    '<app-root><main><app-list-board><section class="column">' +
      '<button class="btn" aria-label="Nueva tarjeta">  Añadir\n  tarjeta </button>' +
      '</section></app-list-board></main></app-root>',
  );
  const phone = { width: 375, height: 812 };
  const summary = describeElement(root.querySelector('button')!, '/listas/tareas?q=a', phone);

  it('names the element, its screen and the components around it', () => {
    expect(summary).toMatchObject({
      element: 'button.btn',
      page: '/listas/tareas',
      components: 'app-root > app-list-board',
      path: 'section.column > button.btn',
      label: 'Nueva tarjeta',
      text: 'Añadir tarjeta',
    });
  });

  it('records the window it was seen in and the layout that goes with it', () => {
    const at = (width: number) => describeElement(root, '/', { width, height: 800 }).screen;

    expect(summary.screen).toBe('375 × 812 px (móvil)');
    expect(summaryToText(summary)).toContain('- Pantalla: 375 × 812 px (móvil)');
    expect([768, 1024, 1440].map(at)).toEqual([
      '768 × 800 px (tableta)',
      '1024 × 800 px (portátil)',
      '1440 × 800 px (escritorio)',
    ]);
  });

  it('shortens a long text', () => {
    const long = mount(`<p>${'a'.repeat(500)}</p>`);

    expect(describeElement(long.firstElementChild!, '/', phone).text).toHaveLength(200);
  });

  it('reads as a note followed by the non-empty rows', () => {
    const text = summaryToText({ ...summary, label: '' }, ' Debería ser más grande ');

    expect(text.startsWith('Debería ser más grande\n\n- Elemento: button.btn\n')).toBe(true);
    expect(text).not.toContain('Etiqueta');
    expect(summaryRows(summary).map((row) => row.label)).toContain('Etiqueta');
  });

  it('suggests a title from the label and the screen', () => {
    expect(suggestedTitle(summary)).toBe('Nueva tarjeta (/listas/tareas)');
  });
});

describe('appendToTask', () => {
  it('adds the text under the notes the task had, or alone when it had none', () => {
    expect(appendToTask('antes', 'nuevo')).toBe('antes\n\n---\n\nnuevo');
    expect(appendToTask(undefined, 'nuevo')).toBe('nuevo');
  });
});
