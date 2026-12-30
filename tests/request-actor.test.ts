// Who a request is recorded as (W8-13b): the sign-in decides, the `x-editor-id` header is at most a label.
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { NextRequest } from 'next/server';
import { ADMIN_REMEMBER_MAX_AGE_SECONDS } from '../lib/admin-session';
import { resolveRequestActor } from '../lib/request-actor';
import { signedInHeaders } from './_lib/signed-in';

const actorOf = (headers: Record<string, string>) => resolveRequestActor(new NextRequest('http://hub.test/api/probe', { headers }));
const basic = (password: string) => ({ authorization: `Basic ${btoa(`admin:${password}`)}` });
const REFUSED = { name: 'AppError', statusCode: 401, code: 'UNAUTHORIZED' };

function setPassword(t: TestContext) {
  process.env.ADMIN_PASSWORD = 'unit-test-password';
  t.after(() => delete process.env.ADMIN_PASSWORD);
}

test('a session is recorded as the admin, whatever the header says', async (t) => {
  setPassword(t);
  const session = await signedInHeaders();
  assert.equal(await actorOf(session), 'admin@sims4.local');
  assert.equal(await actorOf({ ...session, 'x-editor-id': 'forged@test' }), 'admin@sims4.local');
  assert.equal(await actorOf({ ...session, ...basic('unit-test-password'), 'x-editor-id': 'forged@test' }), 'admin@sims4.local');
});

test('Basic auth is recorded as mcp:<label>, and the label is cleaned and capped', async (t) => {
  setPassword(t);
  const labels: Array<[string | undefined, string]> = [
    [undefined, 'mcp:default'],
    ['sims4-hub-mcp', 'mcp:sims4-hub-mcp'],
    ['admin@sims4.local', 'mcp:admin@sims4.local'],
    ['a b:c/<d>', 'mcp:abcd'],
    ['  : /', 'mcp:default'],
    ['x'.repeat(65), `mcp:${'x'.repeat(64)}`],
  ];
  for (const [label, actor] of labels) {
    assert.equal(await actorOf({ ...basic('unit-test-password'), ...(label === undefined ? {} : { 'x-editor-id': label }) }), actor);
  }
});

test('a request without a valid sign-in has no actor', async (t) => {
  setPassword(t);
  await assert.rejects(actorOf({ 'x-editor-id': 'forged@test' }), REFUSED);
  await assert.rejects(actorOf({ ...basic('wrong'), 'x-editor-id': 'forged@test' }), REFUSED);
  const session = await signedInHeaders();
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + (ADMIN_REMEMBER_MAX_AGE_SECONDS + 1) * 1000 });
  await assert.rejects(actorOf(session), REFUSED);
  assert.equal(await actorOf({ ...session, ...basic('unit-test-password') }), 'mcp:default');
});
