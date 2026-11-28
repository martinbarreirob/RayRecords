/**
 * Below this distance (sum of |dx| and |dy|) a press is a click, not a drag. Deliberately generous:
 * a click with a slight hand tremor must not move anything.
 */
export const DRAG_THRESHOLD = 8;

export interface PointerDragHandlers {
  /** The pointer moved. */
  move(event: PointerEvent): void;
  /** Something scrolled under a still pointer: positions have to be worked out again. */
  reflow?(): void;
  /** The gesture is over: released (`commit`), or cancelled by the system or with Escape. */
  end(commit: boolean): void;
}

/**
 * Follows a drag that has just started on `pointerdown`, on the document, so it keeps going when
 * the pointer leaves the element (or the element moves in the DOM). Text is not selected meanwhile
 * and Escape cancels. Returns a function that stops listening without calling `end`.
 */
export function trackPointerDrag(handlers: PointerDragHandlers): () => void {
  const move = (event: PointerEvent) => handlers.move(event);
  const reflow = () => handlers.reflow?.();
  const noSelect = (event: Event) => event.preventDefault();
  const stop = () => {
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
    document.removeEventListener('pointercancel', cancel);
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('selectstart', noSelect);
    window.removeEventListener('scroll', reflow, true);
  };
  const finish = (commit: boolean) => () => {
    stop();
    handlers.end(commit);
  };
  const up = finish(true);
  const cancel = finish(false);
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    cancel();
  };
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
  document.addEventListener('pointercancel', cancel);
  document.addEventListener('keydown', onKey);
  document.addEventListener('selectstart', noSelect);
  window.addEventListener('scroll', reflow, { capture: true, passive: true });
  return stop;
}
