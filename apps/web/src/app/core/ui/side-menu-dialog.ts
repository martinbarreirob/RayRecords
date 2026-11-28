import { Component, input, model, output } from '@angular/core';
import { DialogModule } from 'primeng/dialog';
import { Icon } from './icon';
import type { IconName } from './tabler-icons.generated';

/** One entry of the menu on the left. */
export interface SideMenuSection<Id extends string = string> {
  id: Id;
  label: string;
  icon: IconName;
  /** Destructive section: its entry is drawn in the danger tone. */
  danger?: boolean;
}

/**
 * A dialog with a menu on the left and the selected section on the right. The host projects the
 * section itself (`@switch` on `active`) and, optionally, the footer with `[dialogFooter]` (a
 * single element that lays itself out).
 * On a phone it fills the screen and the menu becomes a strip of tabs above the section.
 * While `locked` the dialog does not close with a click outside or Escape.
 */
@Component({
  selector: 'app-side-menu-dialog',
  imports: [DialogModule, Icon],
  styles: `
    @use './breakpoints' as bp;

    .split {
      display: grid;
      grid-template-columns: 190px minmax(0, 1fr);
      gap: var(--space-5);
      align-items: start;
      min-height: 320px;
    }

    .menu {
      display: flex;
      flex-direction: column;
      gap: var(--space-1);
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .entry {
      display: flex;
      align-items: center;
      gap: var(--space-3);
      width: 100%;
      min-height: var(--control-height);
      padding: var(--space-2) var(--space-3);
      border: 0;
      border-radius: var(--radius-md);
      background: transparent;
      color: var(--text);
      font: inherit;
      text-align: left;
      cursor: pointer;

      &:hover {
        background: var(--row-hover);
      }

      &[aria-current='page'] {
        background: var(--accent-soft);
        font-weight: 500;
      }

      &.danger {
        color: var(--danger);
      }

      app-icon {
        font-size: 18px;
      }
    }

    .section {
      min-width: 0;
      padding-left: var(--space-5);
      border-left: 1px solid var(--line);
    }

    @include bp.below(tablet) {
      :host ::ng-deep .side-menu-dialog {
        height: 100dvh;
        max-height: 100dvh;
        border-radius: 0;
      }

      .split {
        grid-template-columns: minmax(0, 1fr);
        gap: var(--space-4);
        min-height: 0;
      }

      .menu {
        flex-direction: row;
        gap: var(--space-1);
        overflow-x: auto;
        padding-bottom: var(--space-1);
        border-bottom: 1px solid var(--line);
        scrollbar-width: none;
      }

      .menu li {
        flex: none;
      }

      .entry {
        min-height: var(--touch-target);
        white-space: nowrap;
      }

      .section {
        padding-left: 0;
        border-left: 0;
      }

      :host ::ng-deep .side-menu-dialog .input,
      :host ::ng-deep .side-menu-dialog .btn {
        font-size: max(16px, var(--text-base));
      }
    }
  `,
  template: `
    <p-dialog
      [header]="header()"
      [visible]="open()"
      (visibleChange)="$event || closed.emit()"
      [modal]="true"
      [draggable]="false"
      [closeOnEscape]="!locked()"
      [dismissableMask]="!locked()"
      [style]="{ width: 'min(760px, 94vw)' }"
      [breakpoints]="{ '767px': '100vw' }"
      styleClass="side-menu-dialog"
    >
      <div class="split">
        <nav aria-label="Secciones">
          <ul class="menu">
            @for (section of sections(); track section.id) {
              <li>
                <button
                  type="button"
                  class="entry"
                  [class.danger]="section.danger"
                  [attr.aria-current]="section.id === active() ? 'page' : null"
                  [attr.data-section]="section.id"
                  (click)="active.set(section.id)"
                >
                  <app-icon [name]="section.icon" />
                  {{ section.label }}
                </button>
              </li>
            }
          </ul>
        </nav>
        <div class="section">
          <ng-content />
        </div>
      </div>

      @if (hasFooter()) {
        <ng-template #footer>
          <ng-content select="[dialogFooter]" />
        </ng-template>
      }
    </p-dialog>
  `,
})
export class SideMenuDialog<Id extends string = string> {
  readonly header = input.required<string>();
  readonly open = input(false);
  readonly sections = input.required<readonly SideMenuSection<Id>[]>();
  /** Id of the section on screen. */
  readonly active = model.required<Id>();
  /** No closing by a click outside or Escape (unsaved changes). */
  readonly locked = input(false);
  /** The host projects a `[dialogFooter]`. */
  readonly hasFooter = input(false);

  /** The dialog asked to close (the X, Escape or a click outside). */
  readonly closed = output<void>();
}
