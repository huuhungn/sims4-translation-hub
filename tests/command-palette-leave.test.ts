import assert from 'node:assert/strict';
import test from 'node:test';
import { guardPageLeave, keepDraft, mayLeavePage } from '../lib/command-palette';

test('a page with unsaved text stops a move inside the hub and a closed tab, until the guard is gone', () => {
  const page = new EventTarget();
  Object.assign(globalThis, { window: page });
  try {
    let unsaved = true;
    const release = guardPageLeave(() => unsaved);
    const close = () => {
      const event = new Event('beforeunload', { cancelable: true });
      page.dispatchEvent(event);
      return event.defaultPrevented;
    };
    assert.equal(mayLeavePage(), false);
    assert.equal(close(), true);
    const stops = (ctrlKey: boolean) => {
      let stopped = false;
      keepDraft({ ctrlKey, metaKey: false, shiftKey: false, preventDefault: () => { stopped = true; } });
      return stopped;
    };
    assert.deepEqual([stops(false), stops(true)], [true, false]);
    unsaved = false;
    assert.equal(mayLeavePage(), true);
    assert.equal(close(), false);
    unsaved = true;
    release();
    assert.equal(mayLeavePage(), true);
    assert.equal(close(), false);
  } finally {
    Reflect.deleteProperty(globalThis, 'window');
  }
});
