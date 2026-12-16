import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { SessionSync } from './session-sync';

describe('SessionSync', () => {
  it('a page restored from the back/forward cache asks to read the session again', () => {
    const sync = TestBed.inject(SessionSync);
    const changed = vi.fn();
    sync.changed.subscribe(changed);
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
    expect(changed).not.toHaveBeenCalled();
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    expect(changed).toHaveBeenCalledExactlyOnceWith('restored');
  });

  it('a change announced by another tab asks the same', async () => {
    const sync = TestBed.inject(SessionSync);
    const changed = vi.fn();
    sync.changed.subscribe(changed);
    const otherTab = new BroadcastChannel('rayrecords-session');
    otherTab.postMessage('changed');
    await vi.waitFor(() => expect(changed).toHaveBeenCalledExactlyOnceWith('tab'));
    otherTab.close();
  });
});
