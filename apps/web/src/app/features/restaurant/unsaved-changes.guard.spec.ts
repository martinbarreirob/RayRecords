import type { ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UNSAVED_CHANGES_QUESTION, unsavedChangesGuard } from './unsaved-changes.guard';

const run = (dirty: boolean) =>
  unsavedChangesGuard(
    { hasUnsavedChanges: () => dirty },
    {} as ActivatedRouteSnapshot,
    {} as RouterStateSnapshot,
    {} as RouterStateSnapshot,
  );

describe('unsavedChangesGuard', () => {
  afterEach(() => vi.restoreAllMocks());

  it('leaves freely without changes', () => {
    const confirm = vi.spyOn(window, 'confirm');
    expect(run(false)).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('asks with changes and stays if the answer is no', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(run(true)).toBe(false);
    expect(confirm).toHaveBeenCalledWith(UNSAVED_CHANGES_QUESTION);
    confirm.mockReturnValue(true);
    expect(run(true)).toBe(true);
  });
});
