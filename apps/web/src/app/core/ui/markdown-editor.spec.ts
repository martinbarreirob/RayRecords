import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { MarkdownEditor } from './markdown-editor';

describe('MarkdownEditor', () => {
  function setup(value: string): ComponentFixture<MarkdownEditor> {
    const fixture = TestBed.createComponent(MarkdownEditor);
    fixture.componentRef.setInput('label', 'Descripción');
    fixture.componentRef.setInput('placeholder', 'Escribe algo');
    fixture.componentRef.setInput('value', value);
    document.body.append(fixture.nativeElement as HTMLElement);
    fixture.detectChanges();
    return fixture;
  }

  const root = (fixture: ComponentFixture<MarkdownEditor>) => fixture.nativeElement as HTMLElement;
  const source = (fixture: ComponentFixture<MarkdownEditor>) =>
    root(fixture).querySelector<HTMLTextAreaElement>('textarea.source');
  const switchTo = (fixture: ComponentFixture<MarkdownEditor>, name: 'Vista' | 'Editar') => {
    const button = [...root(fixture).querySelectorAll<HTMLButtonElement>('.segmented button')].find(
      (b) => b.textContent!.trim() === name,
    )!;
    button.click();
    fixture.detectChanges();
  };

  /** The formatter is downloaded apart: waits until it has taken the place of the plain text. */
  async function mounted(fixture: ComponentFixture<MarkdownEditor>): Promise<HTMLElement> {
    await vi.waitFor(
      () => expect(root(fixture).querySelector('.ProseMirror')).not.toBeNull(),
      4000,
    );
    fixture.detectChanges();
    return root(fixture).querySelector<HTMLElement>('.ProseMirror')!;
  }

  afterEach(() => document.body.replaceChildren());

  it('opens a text formatted and read only, after showing it as it is stored', async () => {
    const fixture = setup('# Plan\n\n- uno\n- **dos**');
    expect(root(fixture).querySelector('.plain')!.textContent).toContain('# Plan');
    expect(source(fixture)).toBeNull();

    const view = await mounted(fixture);
    expect(root(fixture).querySelector('.plain')).toBeNull();
    expect(view.querySelector('h1')!.textContent).toBe('Plan');
    expect([...view.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['uno', 'dos']);
    expect(view.querySelector('li strong')!.textContent).toBe('dos');
    expect(view.getAttribute('contenteditable')).toBe('false');
  });

  it('shows the Markdown source to edit it, with every mark, and reports what is typed', async () => {
    const fixture = setup('Texto con **negrita**');
    const changes: string[] = [];
    const blurs: unknown[] = [];
    fixture.componentInstance.valueChange.subscribe((value) => changes.push(value));
    fixture.componentInstance.blurred.subscribe(() => blurs.push(true));

    switchTo(fixture, 'Editar');
    const field = source(fixture)!;
    expect(field.value).toBe('Texto con **negrita**');
    expect(document.activeElement).not.toBe(field);

    field.value = 'Texto con **negrita** y *más';
    field.dispatchEvent(new Event('input'));
    field.dispatchEvent(new Event('blur'));
    expect(changes).toEqual(['Texto con **negrita** y *más']);
    expect(blurs).toHaveLength(1);

    // The echo of what was typed keeps the mode.
    fixture.componentRef.setInput('value', changes[0]);
    fixture.detectChanges();
    expect(source(fixture)).not.toBeNull();

    const view = await mounted(fixture);
    switchTo(fixture, 'Vista');
    expect(source(fixture)).toBeNull();
    expect(view.querySelector('strong')!.textContent).toBe('negrita');
  });

  it('opens an empty text to write it, and an empty view starts writing on a press', async () => {
    const fixture = setup('');
    expect(source(fixture)!.placeholder).toBe('Escribe algo');

    switchTo(fixture, 'Vista');
    const box = root(fixture).querySelector<HTMLElement>('.box')!;
    expect(box.classList).toContain('blank');
    expect(box.getAttribute('data-placeholder')).toBe('Escribe algo');
    box.click();
    fixture.detectChanges();
    expect(document.activeElement).toBe(source(fixture));
  });

  it('a double click on the formatted text goes to edit it, and focus() writes at the end', () => {
    const fixture = setup('Algo');
    root(fixture).querySelector('.box')!.dispatchEvent(new MouseEvent('dblclick'));
    fixture.detectChanges();
    expect(document.activeElement).toBe(source(fixture));

    switchTo(fixture, 'Vista');
    fixture.componentInstance.focus();
    fixture.detectChanges();
    const field = source(fixture)!;
    expect(document.activeElement).toBe(field);
    expect(field.selectionStart).toBe(4);
  });

  it('keeps the switch out of the box that scrolls, which holds the text in either mode', () => {
    const fixture = setup('Algo');
    const body = root(fixture).querySelector('.body')!;
    expect(body.classList).toContain('scroll-fade');
    expect(body.contains(root(fixture).querySelector('.segmented'))).toBe(false);
    expect(body.contains(root(fixture).querySelector('.box'))).toBe(true);
    switchTo(fixture, 'Editar');
    expect(body.contains(source(fixture))).toBe(true);
  });

  it('a text from outside replaces the view and opens in the mode that suits it', async () => {
    const fixture = setup('Primero');
    const changes: string[] = [];
    fixture.componentInstance.valueChange.subscribe((value) => changes.push(value));
    const view = await mounted(fixture);
    switchTo(fixture, 'Editar');

    fixture.componentRef.setInput('value', '## Segundo');
    fixture.detectChanges();
    expect(source(fixture)).toBeNull();
    expect(view.querySelector('h2')!.textContent).toBe('Segundo');

    fixture.componentRef.setInput('value', '');
    fixture.detectChanges();
    expect(source(fixture)!.value).toBe('');
    expect(changes).toEqual([]);
  });
});
