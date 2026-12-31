import assert from 'node:assert/strict';
import test from 'node:test';
import { runCheck } from '../services/health.service';

test('a dependency that answers is ok; one that fails or hangs is down', async () => {
  assert.equal(await runCheck(async () => 'PONG'), 'ok');
  assert.equal(await runCheck(async () => { throw new Error('refused'); }), 'down');
  assert.equal(await runCheck(() => new Promise(() => {}), 20), 'down');
});
