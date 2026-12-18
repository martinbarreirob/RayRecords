import {
  Component,
  computed,
  DestroyRef,
  ElementRef,
  Injector,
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
import { ScrollFade } from './scroll-fade';

/** How the text is shown: formatted, or as its Markdown source to write it. */
type MarkdownMode = 'view' | 'edit';

/**
 * A text written as Markdown, with two modes chosen with a switch at its top right («Editar»
 * first, then «Vista», as in a code editor with its preview): «Editar» shows the Markdown source
 * in a plain field, every mark as it is typed, and «Vista» shows it formatted (headings, lists,
 * quotes, bold, code, links). What goes in and what comes out is the Markdown source, so it is
 * stored as plain text.
 *
 * It opens in «Vista» when there is text and in «Editar» when there is none; a double click on the
 * formatted text goes to «Editar». The formatter (TipTap, read only) is heavy and only this
 * component needs it: it is downloaded the first time «Vista» is shown, so writing a new text
 * never waits for it. Until it arrives the text shows as it is stored.
 */
@Component({
  selector: 'app-markdown-editor',
  imports: [ScrollFade],
  styles: `
    @use './breakpoints' as bp;

    :host {
      display: flex;
      flex-direction: column;
      min-width: 0;
      color: var(--text);
      line-height: 1.55;

      /* Under 16px iOS zooms the page when the text takes the focus. */
      @include bp.below(tablet) {
        font-size: max(16px, var(--text-base));
      }
    }

    .bar {
      display: flex;
      flex: none;
      justify-content: flex-end;
      margin-bottom: var(--space-2);
    }

    /*
     * The text under the switch: in a box of limited height it is the only thing that scrolls, so
     * the switch (and whatever is above the editor) stays in sight.
     */
    .body {
      display: flex;
      flex: 1 1 auto;
      flex-direction: column;
      min-height: 0;
      overflow-y: auto;
      overscroll-behavior: contain;
    }

    .box {
      position: relative;
      display: flex;
      flex: 1 1 auto;
      flex-direction: column;
    }

    .box[hidden] {
      display: none;
    }

    .box.blank::before {
      position: absolute;
      inset: 0 0 auto;
      color: var(--muted);
      content: attr(data-placeholder);
      pointer-events: none;
    }

    /* It grows with its text (never scrolls itself): the box around it scrolls. */
    .source {
      display: block;
      flex: 1 0 auto;
      width: 100%;
      margin: 0;
      padding: 0;
      border: 0;
      outline: 0;
      background: transparent;
      font: inherit;
      resize: none;
      field-sizing: content;
      overflow-wrap: anywhere;

      &::placeholder {
        color: var(--muted);
      }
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
    <div class="bar">
      <div class="segmented sm" role="group" [attr.aria-label]="'Modo de ' + label().toLowerCase()">
        <button type="button" [attr.aria-pressed]="mode() === 'edit'" (click)="mode.set('edit')">
          Editar
        </button>
        <button type="button" [attr.aria-pressed]="mode() === 'view'" (click)="mode.set('view')">
          Vista
        </button>
      </div>
    </div>

    <div class="body" appScrollFade>
      @if (mode() === 'edit') {
        <textarea
          #source
          class="source"
          spellcheck="true"
          [attr.aria-label]="label()"
          [placeholder]="placeholder()"
          [value]="value()"
          (input)="valueChange.emit(source.value)"
          (blur)="blurred.emit()"
        ></textarea>
      }

      <div
        #box
        class="box"
        [hidden]="mode() !== 'view'"
        [class.blank]="blank()"
        [attr.data-placeholder]="placeholder()"
        (dblclick)="focus()"
        (click)="editIfBlank()"
      >
        @if (!ready()) {
          <p class="plain">{{ value() }}</p>
        }
      </div>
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
  private readonly source = viewChild<ElementRef<HTMLTextAreaElement>>('source');
  private readonly injector = inject(Injector);
  protected readonly ready = signal(false);
  protected readonly mode = signal<MarkdownMode>('edit');
  /** The formatted view has nothing to show: it shows the placeholder. */
  protected readonly blank = computed(() => !this.value().trim());

  private editor: Editor | null = null;
  /** The Markdown the formatted view holds: the same text is not parsed again. */
  private rendered: string | null = null;
  private loading = false;
  private destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.editor?.destroy();
    });
    // A value that comes from outside (another card) opens in the mode that suits it; the echo of
    // what is being typed in the field leaves the mode as it is.
    effect(() => {
      const value = this.value();
      untracked(() => {
        if (value === this.source()?.nativeElement.value) return;
        this.mode.set(value.trim() ? 'view' : 'edit');
      });
    });
    // The formatter is downloaded the first time the view is shown, and fills it with the text.
    effect(() => {
      if (this.mode() !== 'view') return;
      if (!this.ready()) {
        untracked(() => void this.mount());
        return;
      }
      const value = this.value();
      untracked(() => this.render(value));
    });
  }

  /** Goes to «Editar» and puts the cursor at the end of the source. */
  focus(): void {
    this.mode.set('edit');
    afterNextRender(
      () => {
        const field = this.source()?.nativeElement;
        if (!field) return;
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
      },
      { injector: this.injector },
    );
  }

  /** A press on the empty view, which only shows the placeholder, starts writing. */
  protected editIfBlank(): void {
    if (this.blank()) this.focus();
  }

  private render(value: string): void {
    if (!this.editor || value === this.rendered) return;
    this.rendered = value;
    this.editor.commands.setContent(value, { contentType: 'markdown', emitUpdate: false });
  }

  private async mount(): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    let modules;
    try {
      modules = await Promise.all([
        import('@tiptap/core'),
        import('@tiptap/starter-kit'),
        import('@tiptap/markdown'),
      ]);
    } catch {
      // It could not be downloaded (offline, a new deploy): the text stays as it is stored and
      // the next time «Vista» is shown it tries again.
      this.loading = false;
      return;
    }
    const [{ Editor }, { StarterKit }, { Markdown }] = modules;
    if (this.destroyed) return;
    this.editor = new Editor({
      element: this.box().nativeElement,
      editable: false,
      // Underline has no Markdown form.
      extensions: [StarterKit.configure({ underline: false }), Markdown],
      contentType: 'markdown',
      editorProps: {
        attributes: { role: 'document', 'aria-label': this.label() },
      },
    });
    this.ready.set(true);
  }
}
