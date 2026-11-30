import { BREAKPOINTS } from '../../core/ui/breakpoints';

/**
 * Pure side of the element inspector: what is worth saying about a picked element and how it reads
 * as text (to copy, or to keep in a task). It only reads the DOM it is given.
 */

export interface ElementSummary {
  /** The element as a short selector: `button.btn.ghost`. */
  element: string;
  /** The screen it was picked on (the route, without the query). */
  page: string;
  /** The Angular components around it, outermost first: `app-root > app-list-board`. */
  components: string;
  /** Selector path from the nearest component down to the element. */
  path: string;
  /** Its accessible name, title or placeholder, when it has one. */
  label: string;
  /** Its visible text, shortened. */
  text: string;
  /** `120 × 36 px`. */
  size: string;
  /** The window it was seen in, and the layout that goes with it: `375 × 812 px (móvil)`. */
  screen: string;
}

/** The layout a window of that width gets, as the breakpoints name it. */
function layoutOf(width: number): string {
  if (width < BREAKPOINTS.tablet) return 'móvil';
  if (width < BREAKPOINTS.laptop) return 'tableta';
  return width < BREAKPOINTS.desktop ? 'portátil' : 'escritorio';
}

const MAX_TEXT = 200;
const MAX_CLASSES = 3;
const MAX_PATH = 5;

function shorten(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function isComponent(element: Element): boolean {
  return element.localName.startsWith('app-');
}

/** `button#save.btn.ghost`: the tag, the id and the first classes (not the ones Angular adds). */
export function selectorOf(element: Element): string {
  const classes = [...element.classList]
    .filter((name) => !name.startsWith('ng-'))
    .slice(0, MAX_CLASSES)
    .map((name) => `.${name}`);
  return `${element.localName}${element.id ? `#${element.id}` : ''}${classes.join('')}`;
}

export function describeElement(
  element: Element,
  page: string,
  viewport: { width: number; height: number },
): ElementSummary {
  const ancestors: Element[] = [];
  for (let at: Element | null = element; at; at = at.parentElement) ancestors.unshift(at);

  const components = ancestors.filter(isComponent);
  const owner = components.at(-1);
  const below = owner ? ancestors.slice(ancestors.indexOf(owner) + 1) : ancestors;
  const rect = element.getBoundingClientRect();

  return {
    element: selectorOf(element),
    page: page.split(/[?#]/)[0] || '/',
    components: components.map((component) => component.localName).join(' > '),
    path: below.slice(-MAX_PATH).map(selectorOf).join(' > '),
    label: shorten(
      element.getAttribute('aria-label') ??
        element.getAttribute('title') ??
        element.getAttribute('placeholder') ??
        element.getAttribute('alt') ??
        '',
      MAX_TEXT,
    ),
    text: shorten(element.textContent ?? '', MAX_TEXT),
    size: `${Math.round(rect.width)} × ${Math.round(rect.height)} px`,
    screen: `${viewport.width} × ${viewport.height} px (${layoutOf(viewport.width)})`,
  };
}

/** The rows of the summary, in the order they are shown and written; empty ones are left out. */
export function summaryRows(summary: ElementSummary): { label: string; value: string }[] {
  return [
    { label: 'Elemento', value: summary.element },
    { label: 'Página', value: summary.page },
    { label: 'Componentes', value: summary.components },
    { label: 'Ruta', value: summary.path },
    { label: 'Etiqueta', value: summary.label },
    { label: 'Texto', value: summary.text },
    { label: 'Tamaño', value: summary.size },
    { label: 'Pantalla', value: summary.screen },
  ].filter((row) => row.value !== '');
}

/** The summary as Markdown, under the note written about it (if any). */
export function summaryToText(summary: ElementSummary, note = ''): string {
  const rows = summaryRows(summary).map(({ label, value }) => `- ${label}: ${value}`);
  return [note.trim(), rows.join('\n')].filter(Boolean).join('\n\n');
}

/** A first title for the task: what the element says, and where it is. */
export function suggestedTitle(summary: ElementSummary): string {
  const name = shorten(summary.label || summary.text || summary.element, 60);
  return `${name} (${summary.page})`;
}

/** The notes of a task with `addition` under them, set apart by a rule. */
export function appendToTask(existing: string | undefined, addition: string): string {
  return [existing?.trim(), addition].filter(Boolean).join('\n\n---\n\n');
}
