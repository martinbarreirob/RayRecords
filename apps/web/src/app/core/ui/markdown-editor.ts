import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { Editor } from '@tiptap/core';

/**
 * A text that is written as Markdown and shown formatted while it is typed: «# » starts a heading,
 * «- » or «1. » a list, «> » a quote, and **bold**, *italic* and the code marks turn as soon as they
 * are closed. What goes in and what comes out is the Markdown source, so it is stored as plain text.
 *
 * The editor (TipTap) is heavy and only this component needs it: it is downloaded when the first
 * one is drawn. Until it arrives the text shows as it is stored.
 */
@Component({
  selector: 'app-markdown-editor',
  styles: `
    @use './breakpoints' as bp;

    :host {
      display: flex;
      flex-direction: column;
      min-width: 0;
      color: var(--text);
      line-height: 1.55;
      cursor: text;

      /* Under 16px iOS zooms the page when the text takes the focus. */
      @include bp.below(tablet) {
        font-size: max(16px, var(--text-base));
      }
    }

    .box {
      position: relative;
      display: flex;
      flex: 1 1 auto;
      flex-direction: column;
    }

    .box.blank::before {
      position: absolute;
      inset: 0 0 auto;
      color: var(--muted);
      content: attr(data-placeholder);
      pointer-events: none;
    }

    .plain {
      margin: 0;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }

    :host ::ng-deep .ProseMirror {
      flex: 1 1 auto;
      outline: 0;
      overflow-wrap: anywhere;

      > * {
        margin: 0;
      }

      > * + * {
        margin-top: var(--space-2);
      }

      h1,
      h2,
      h3,
      h4 {
        font-weight: 600;
        line-height: 1.3;
        letter-spacing: -0.01em;
      }

      > h1,
      > h2,
      > h3 {
        margin-top: var(--space-4);

        &:first-child {
          margin-top: 0;
        }
      }

      h1 {
        font-size: var(--text-xl);
      }

      h2 {
        font-size: var(--text-lg);
      }

      h3,
      h4 {
        font-size: var(--text-base);
      }

      ul,
      ol {
        padding-left: var(--space-5);
      }

      li p {
        margin: 0;
      }

      li + li,
      li > ul,
      li > ol {
        margin-top: var(--space-1);
      }

      blockquote {
        padding-left: var(--space-3);
        border-left: 3px solid var(--line-strong);
        color: var(--muted);
      }

      code {
        padding: 1px var(--space-1);
        border-radius: var(--radius-sm);
        background: var(--surface-2);
        font-size: 0.92em;
      }

      pre {
        padding: var(--space-3);
        overflow-x: auto;
        border-radius: var(--radius-control);
        background: var(--surface-2);

        code {
          padding: 0;
          background: none;
        }
      }

      hr {
        border: 0;
        border-top: 1px solid var(--line);
      }

      a {
        color: inherit;
        text-decoration: underline;
        text-underline-offset: 2px;
        cursor: pointer;
      }
    }
  `,
  template: `
    <div
      #box
      class="box"
      [class.blank]="empty()"
      [attr.data-placeholder]="placeholder()"
      (mousedown)="focusEnd($event)"
    >
      @if (!ready()) {
        <p class="plain">{{ value() }}</p>
      }
    </div>
  `,
})
export class MarkdownEditor {
  /** The Markdown source. */
  readonly value = input('');
  readonly label = input.required<string>();
  readonly placeholder = input('');

  /** The Markdown source after every change made by typing. */
  readonly valueChange = output<string>();
  readonly blurred = output<void>();

  private readonly box = viewChild.required<ElementRef<HTMLElement>>('box');
  protected readonly ready = signal(false);
  protected readonly empty = signal(true);

  private editor: Editor | null = null;
  /** What the editor holds, as Markdown: a `value` equal to it is not written back into it. */
  private shown = '';
  /** `focus()` was asked for before the editor arrived. */
  private focusPending = false;
  private destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.editor?.destroy();
    });
    afterNextRender(() => void this.mount());
    // A value that comes from outside (another card) replaces the text; the echo of what was just
    // typed does not, or the cursor would jump.
    effect(() => {
      const value = this.value();
      untracked(() => {
        if (!this.editor) {
          this.empty.set(!value);
          return;
        }
        if (value === this.shown) return;
        this.shown = value;
        this.editor.commands.setContent(value, { contentType: 'markdown', emitUpdate: false });
        this.empty.set(this.editor.isEmpty);
      });
    });
  }

  /** Puts the cursor at the end of the text (as soon as the editor is there). */
  focus(): void {
    if (this.editor) this.editor.commands.focus('end');
    else this.focusPending = true;
  }

  /** A press on the free space under the text writes at its end. */
  protected focusEnd(event: MouseEvent): void {
    if (event.target !== this.box().nativeElement) return;
    event.preventDefault();
    this.focus();
  }

  private async mount(): Promise<void> {
    const [{ Editor }, { StarterKit }, { Markdown }] = await Promise.all([
      import('@tiptap/core'),
      import('@tiptap/starter-kit'),
      import('@tiptap/markdown'),
    ]);
    if (this.destroyed) return;
    this.shown = this.value();
    const editor = new Editor({
      element: this.box().nativeElement,
      // Underline has no Markdown form: it would be lost on saving.
      extensions: [StarterKit.configure({ underline: false }), Markdown],
      content: this.shown,
      contentType: 'markdown',
      editorProps: {
        attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': this.label() },
      },
      onUpdate: () => {
        this.shown = editor.getMarkdown();
        this.empty.set(editor.isEmpty);
        this.valueChange.emit(this.shown);
      },
      onBlur: () => this.blurred.emit(),
    });
    this.editor = editor;
    this.empty.set(editor.isEmpty);
    this.ready.set(true);
    if (this.focusPending) editor.commands.focus('end');
    this.focusPending = false;
  }
}
