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
  const summary = describeElement(root.querySelector('button')!, '/listas/tareas?q=a');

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

  it('shortens a long text', () => {
    const long = mount(`<p>${'a'.repeat(500)}</p>`);

    expect(describeElement(long.firstElementChild!, '/').text).toHaveLength(200);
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
