import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import type { BoardColumn, CreateItem, Item, List, UpdateItem } from '@rayrecords/shared';
import { of } from 'rxjs';
import { ApiClient } from '../../core/api/api-client';
import { MarkdownEditor } from '../../core/ui/markdown-editor';
import { draftCard } from './board-logic';
import { ItemSidebar } from './item-sidebar';

const stamp = '2026-11-04T09:00:00.000Z';
const item = {
  id: 'a'.repeat(24),
  listId: 'b'.repeat(24),
  title: 'Reserva online',
  text: 'Probar con el calendario',
  tags: [],
  extra: {},
  column: 'enCurso',
  order: 1,
  source: 'manual',
  createdAt: stamp,
  updatedAt: stamp,
} as Item;
const columns: BoardColumn[] = [
  { key: 'porHacer', label: 'Por hacer', color: 'blue' },
  { key: 'enCurso', label: 'En curso', color: 'amber' },
  { key: 'hecho', label: 'Hecho', color: 'green' },
];

describe('ItemSidebar', () => {
  let updates: { id: string; input: UpdateItem }[];
  let creates: CreateItem[];

  function setup(shown: Item = item, attached = false): ComponentFixture<ItemSidebar> {
    updates = [];
    creates = [];
    const api = {
      createItem: (input: CreateItem) => {
        creates.push(input);
        return of({ ...item, ...input, id: 'c'.repeat(24) } as unknown as Item);
      },
      updateItem: (id: string, input: UpdateItem) => {
        updates.push({ id, input });
        return of({ ...item, ...input } as unknown as Item);
      },
    };
    TestBed.configureTestingModule({ providers: [{ provide: ApiClient, useValue: api }] });
    const fixture = TestBed.createComponent(ItemSidebar);
    // Only an element in the document can take the focus.
    if (attached) document.body.append(fixture.nativeElement as HTMLElement);
    fixture.componentRef.setInput('item', shown);
    fixture.componentRef.setInput('columns', columns);
    fixture.detectChanges();
    return fixture;
  }

  const el = (fixture: ComponentFixture<ItemSidebar>) => fixture.nativeElement as HTMLElement;

  /** The description: what it shows, and typing in it or leaving it as its editor reports them. */
  function description(fixture: ComponentFixture<ItemSidebar>) {
    const editor = fixture.debugElement.query(By.directive(MarkdownEditor))
      .componentInstance as MarkdownEditor;
    return {
      value: () => editor.value(),
      type: (text: string) => {
        editor.valueChange.emit(text);
        fixture.detectChanges();
      },
      leave: () => editor.blurred.emit(),
    };
  }

  it('is a panel with the title and the description on the left and the properties on the right', () => {
    const fixture = setup();
    const panel = el(fixture).querySelector('aside.panel')!;
    expect(panel.querySelector('.main input.title')).not.toBeNull();
    expect(panel.querySelector('.main app-markdown-editor.description')).not.toBeNull();
    expect(panel.querySelector<HTMLInputElement>('input.title')!.value).toBe('Reserva online');
    expect(description(fixture).value()).toBe('Probar con el calendario');
    const props = panel.querySelector('.props')!;
    const labels = [...props.querySelectorAll('.label')].map((l) => l.textContent!.trim());
    expect(labels).toEqual(['Properties', 'Etiquetas']);
    // The delete button is the last thing of the properties.
    expect(props.lastElementChild!.textContent!.trim()).toBe('Eliminar');
    expect(panel.querySelector('button[aria-label="Cerrar"]')).toBeNull();
  });

  it('shows the state and the priority as chips that open a menu with the options', () => {
    const fixture = setup();
    const root = el(fixture);
    const chips = root.querySelectorAll<HTMLElement>('app-dropdown .trigger');
    expect(chips[0]!.textContent).toContain('En curso');
    expect(chips[0]!.querySelector('app-status-icon')).not.toBeNull();
    expect(chips[1]!.textContent).toContain('Sin prioridad');
    expect(document.body.querySelector('.dd-menu')).toBeNull();

    chips[0]!.click();
    fixture.detectChanges();
    const options = document.body.querySelectorAll<HTMLElement>('.dd-menu .dd-opt');
    expect([...options].map((o) => o.textContent!.trim())).toEqual([
      'Por hacer',
      'En curso',
      'Hecho',
    ]);
    expect(options[1]!.getAttribute('aria-selected')).toBe('true');

    const moved: string[] = [];
    fixture.componentInstance.moveTo.subscribe((key) => moved.push(key));
    options[2]!.click();
    fixture.detectChanges();
    expect(moved).toEqual(['hecho']);
    expect(document.body.querySelector('.dd-menu')).toBeNull();
  });

  it('saves the priority in extra and clears it with null', () => {
    const fixture = setup();
    const sidebar = fixture.componentInstance as unknown as { setPriority(v: string | null): void };
    sidebar.setPriority('high');
    sidebar.setPriority(null);
    expect(updates.map((u) => u.input)).toEqual([
      { extra: { priority: 'high' } },
      { extra: { priority: null } },
    ]);
  });

  it('a press on empty space of the panel takes the focus out of the text', () => {
    const fixture = setup();
    document.body.append(el(fixture));
    const title = el(fixture).querySelector<HTMLInputElement>('input.title')!;
    title.focus();
    expect(document.activeElement).toBe(title);
    el(fixture)
      .querySelector('.props .label')!
      .dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(document.activeElement).not.toBe(title);
    el(fixture).remove();
  });

  it('saves the title and the description when they lose the focus, and only if they changed', () => {
    const fixture = setup();
    const text = description(fixture);
    text.leave();
    expect(updates).toHaveLength(0);

    text.type('Nueva descripción');
    text.leave();
    expect(updates).toEqual([
      { id: item.id, input: { title: 'Reserva online', text: 'Nueva descripción' } },
    ]);

    // Saved already: leaving it does not save the same again.
    text.leave();
    expect(updates).toHaveLength(1);
  });

  it('clears the description with null and keeps the old title when it is left empty', () => {
    const fixture = setup();
    const title = el(fixture).querySelector<HTMLInputElement>('input.title')!;
    title.value = '  ';
    title.dispatchEvent(new Event('input'));
    title.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(updates).toHaveLength(0);
    expect(title.value).toBe('Reserva online');

    description(fixture).type('');
    description(fixture).leave();
    expect(updates[0]!.input).toEqual({ title: 'Reserva online', text: null });
  });

  it('a plus button at the end of the labels shows the field to add one', async () => {
    const fixture = setup();
    const root = el(fixture);
    expect(root.querySelector('input[aria-label="Añadir etiqueta"]')).toBeNull();
    root.querySelector<HTMLElement>('button.add-tag')!.click();
    fixture.detectChanges();
    const input = root.querySelector<HTMLInputElement>('input[aria-label="Añadir etiqueta"]')!;
    input.value = ' Urgente ';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(updates).toEqual([{ id: item.id, input: { tags: ['urgente'] } }]);
  });

  describe('a new card', () => {
    const draft = draftCard(item.listId, 'porHacer');

    it('opens empty, in its column, with no priority, no delete button and the cursor in the title', () => {
      const fixture = setup(draft, true);
      const root = el(fixture);
      const title = root.querySelector<HTMLInputElement>('input.title')!;
      expect(title.value).toBe('');
      expect(document.activeElement).toBe(title);
      const chips = root.querySelectorAll<HTMLElement>('app-dropdown .trigger');
      expect(chips[0]!.textContent).toContain('Por hacer');
      expect(chips[1]!.textContent).toContain('Sin prioridad');
      expect(root.querySelector('.props .btn.danger')).toBeNull();
      root.remove();
    });

    it('saves nothing while it has no title, and keeps what is chosen in the draft', () => {
      const fixture = setup(draft);
      const changes: Item[] = [];
      fixture.componentInstance.draftChange.subscribe((next) => changes.push(next));
      const sidebar = fixture.componentInstance as unknown as { setPriority(v: string): void };
      sidebar.setPriority('high');
      el(fixture).querySelector('input.title')!.dispatchEvent(new Event('blur'));
      expect(creates).toHaveLength(0);
      expect(updates).toHaveLength(0);
      expect(changes).toEqual([{ ...draft, extra: { priority: 'high' } }]);
    });

    it('is created once with its title, column and what was chosen, and goes on as that card', () => {
      const fixture = setup({ ...draft, tags: ['web'], extra: { priority: 'low' } });
      const created: Item[] = [];
      fixture.componentInstance.created.subscribe((card) => created.push(card));
      const title = el(fixture).querySelector<HTMLInputElement>('input.title')!;
      title.value = ' Nueva tarea ';
      title.dispatchEvent(new Event('input'));
      title.dispatchEvent(new Event('blur'));
      expect(creates).toEqual([
        {
          listId: item.listId,
          title: 'Nueva tarea',
          tags: ['web'],
          extra: { priority: 'low' },
          source: 'manual',
          column: 'porHacer',
        },
      ]);
      expect(created).toHaveLength(1);

      // The owner swaps the draft for the card: what is being typed stays and is saved to it.
      const text = description(fixture);
      text.type('Detalles');
      fixture.componentRef.setInput('item', { ...created[0]!, text: undefined });
      fixture.detectChanges();
      expect(text.value()).toBe('Detalles');
      text.leave();
      expect(creates).toHaveLength(1);
      expect(updates).toEqual([
        { id: created[0]!.id, input: { title: 'Nueva tarea', text: 'Detalles' } },
      ]);
    });
  });

  it('slides out and then closes with Escape or a click outside', async () => {
    for (const close of [
      (root: HTMLElement) => root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
      (root: HTMLElement) => root.querySelector<HTMLElement>('.backdrop')!.click(),
    ]) {
      TestBed.resetTestingModule();
      const fixture = setup();
      let closed = 0;
      fixture.componentInstance.closed.subscribe(() => closed++);
      close(el(fixture));
      fixture.detectChanges();
      expect(el(fixture).querySelector('aside.panel')!.classList).toContain('leaving');
      expect(closed).toBe(0);
      await new Promise((resolve) => setTimeout(resolve, 220));
      expect(closed).toBe(1);
    }
  });
  it('copies the card as text, with what is being written, once it knows its list', async () => {
    const fixture = setup();
    expect(el(fixture).querySelector('[data-copy]')).toBeNull();

    const copied: string[] = [];
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (text: string) => Promise.resolve(void copied.push(text)) },
    });
    fixture.componentRef.setInput('list', {
      name: 'Web',
      fieldDefs: [],
      board: { columns },
    } as unknown as List);
    description(fixture).type('Con el calendario nuevo');
    el(fixture).querySelector<HTMLButtonElement>('[data-copy]')!.click();
    await fixture.whenStable();
    Reflect.deleteProperty(navigator, 'clipboard');

    expect(copied).toEqual([
      '# Reserva online\n\n- Lista: Web\n- Estado: En curso\n\nCon el calendario nuevo\n',
    ]);
    expect(el(fixture).querySelector('[data-copy]')?.textContent).toContain('Copiado');
  });
});
