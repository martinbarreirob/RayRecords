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

  /** The editor is downloaded apart: waits until it has taken the place of the plain text. */
  async function mounted(fixture: ComponentFixture<MarkdownEditor>): Promise<HTMLElement> {
    const root = fixture.nativeElement as HTMLElement;
    await vi.waitFor(() => expect(root.querySelector('.ProseMirror')).not.toBeNull(), 4000);
    fixture.detectChanges();
    return root.querySelector<HTMLElement>('.ProseMirror')!;
  }

  afterEach(() => document.body.replaceChildren());

  it('shows the text as it is stored until the editor arrives, then formatted', async () => {
    const fixture = setup('# Plan\n\n- uno\n- **dos**');
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.plain')!.textContent).toContain('# Plan');

    const editor = await mounted(fixture);
    expect(root.querySelector('.plain')).toBeNull();
    expect(editor.querySelector('h1')!.textContent).toBe('Plan');
    expect([...editor.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['uno', 'dos']);
    expect(editor.querySelector('li strong')!.textContent).toBe('dos');
    expect(editor.getAttribute('role')).toBe('textbox');
    expect(editor.getAttribute('aria-label')).toBe('Descripción');
  });

  it('shows the placeholder only while it is empty', async () => {
    const fixture = setup('');
    const box = (fixture.nativeElement as HTMLElement).querySelector('.box')!;
    expect(box.classList).toContain('blank');
    expect(box.getAttribute('data-placeholder')).toBe('Escribe algo');
    await mounted(fixture);
    expect(box.classList).toContain('blank');

    fixture.componentRef.setInput('value', 'Algo');
    fixture.detectChanges();
    expect(box.classList).not.toContain('blank');
  });

  it('replaces the text when another value comes from outside, without reporting a change', async () => {
    const fixture = setup('Primero');
    const changes: string[] = [];
    fixture.componentInstance.valueChange.subscribe((value) => changes.push(value));
    const editor = await mounted(fixture);

    fixture.componentRef.setInput('value', '## Segundo');
    fixture.detectChanges();
    expect(editor.querySelector('h2')!.textContent).toBe('Segundo');
    expect(changes).toEqual([]);
  });
});
