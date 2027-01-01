import assert from 'node:assert/strict';
import test from 'node:test';
import { guardPageLeave, keepDraft, mayLeavePage } from '../lib/command-palette';

test('a page with unsaved text stops a move inside the hub and a closed tab, until the guard is gone', () => {
  const navigation = new EventTarget();
  const page = Object.assign(new EventTarget(), { navigation });
  Object.assign(globalThis, { window: page });
  try {
    let unsaved = true;
    const release = guardPageLeave(() => unsaved);
    const close = () => {
      const event = new Event('beforeunload', { cancelable: true });
      page.dispatchEvent(event);
      return event.defaultPrevented;
    };
    /** Back, Forward or a link, as the browser reports it: the ones it lets nobody stop are not cancelable. */
    const moveStopped = (navigationType: string, sameDocument = true, cancelable = true) => {
      const event = Object.assign(new Event('navigate', { cancelable }), { navigationType, destination: { sameDocument } });
      navigation.dispatchEvent(event);
      return event.defaultPrevented;
    };
    assert.equal(mayLeavePage(), false);
    assert.equal(close(), true);
    assert.equal(moveStopped('traverse'), true);
    assert.equal(moveStopped('traverse', false), false, 'another document: beforeunload asks');
    assert.equal(moveStopped('replace'), false, 'the page itself updates its URL');
    assert.equal(moveStopped('traverse', true, false), false);
    const stops = (ctrlKey: boolean) => {
      let stopped = false;
      keepDraft({ ctrlKey, metaKey: false, shiftKey: false, preventDefault: () => { stopped = true; } });
      return stopped;
    };
    assert.deepEqual([stops(false), stops(true)], [true, false]);
    unsaved = false;
    assert.equal(mayLeavePage(), true);
    assert.equal(close(), false);
    assert.equal(moveStopped('traverse'), false);
    unsaved = true;
    release();
    assert.equal(mayLeavePage(), true);
    assert.equal(moveStopped('traverse'), false);
    assert.equal(close(), false);
  } finally {
    Reflect.deleteProperty(globalThis, 'window');
  }
});
