import { Component, input, signal } from '@angular/core';
import { Icon } from './icon';

let nextId = 0;

/**
 * A small "i" next to a label that explains it: the text shows in a bubble while the pointer is
 * over the icon, and a click or a tap toggles it (touch screens have no hover). The icon is left
 * out of the tab order, so Tab goes from one field of a form straight to the next. The bubble is
 * the button's description, so a screen reader reads it with the button.
 */
@Component({
  selector: 'app-info-tip',
  imports: [Icon],
  host: { '(keydown.escape)': 'open.set(false)' },
  styles: `
    :host {
      position: relative;
      display: inline-flex;
      vertical-align: middle;
    }

    button {
      display: inline-flex;
      padding: 2px;
      border: 0;
      border-radius: var(--radius-pill);
      background: none;
      color: var(--muted);
      font-size: var(--text-base);
      cursor: help;
    }

    button:hover,
    button:focus-visible {
      color: var(--text);
    }

    .bubble {
      position: absolute;
      z-index: var(--z-popover);
      bottom: calc(100% + var(--space-1));
      left: 50%;
      width: max-content;
      max-width: min(260px, 70vw);
      padding: var(--space-2) var(--space-3);
      border: 1px solid var(--line);
      border-radius: var(--radius-sm);
      background: var(--surface);
      box-shadow: var(--shadow-md);
      color: var(--text);
      font-size: var(--text-xs);
      font-weight: 400;
      line-height: 1.4;
      text-align: left;
      white-space: normal;
      transform: translateX(-50%);
      visibility: hidden;
      opacity: 0;
      transition: opacity 0.12s ease;
      pointer-events: none;
    }

    :host(.start) .bubble {
      left: 0;
      transform: none;
    }

    :host(.end) .bubble {
      right: 0;
      left: auto;
      transform: none;
    }

    button:hover + .bubble,
    button:focus-visible + .bubble,
    .bubble.open {
      visibility: visible;
      opacity: 1;
    }
  `,
  template: `
    <button
      type="button"
      tabindex="-1"
      [attr.aria-label]="'Qué es: ' + label()"
      [attr.aria-describedby]="id"
      [attr.aria-expanded]="open()"
      (click)="toggle($event)"
      (blur)="open.set(false)"
    >
      <app-icon name="info-circle" />
    </button>
    <span class="bubble" role="tooltip" [id]="id" [class.open]="open()">{{ text() }}</span>
  `,
})
export class InfoTip {
  /** What is being explained, for the name of the button ("Qué es: Mínimo"). */
  readonly label = input.required<string>();
  /** The explanation. */
  readonly text = input.required<string>();

  protected readonly id = `info-tip-${nextId++}`;
  protected readonly open = signal(false);

  /** Inside a label a click would also go to its field: the tip keeps it. */
  protected toggle(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.open.update((open) => !open);
  }
}
