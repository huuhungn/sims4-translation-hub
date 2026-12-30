// The token a `scope: "all"` bulk delete needs (W8-03b): issued for one scope, one actor and one row count, for 10 minutes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createAdminSessionToken } from '../lib/admin-session';
import {
  createBulkDeleteConfirmationToken,
  readBulkDeleteConfirmationToken,
  type BulkDeleteConfirmationScope,
} from '../services/workspace/bulk-delete-confirmation';

const SCOPE: BulkDeleteConfirmationScope = {
  actor: 'admin@sims4.local',
  fileId: '22222222-2222-4222-8222-222222222222',
  status: 'pending',
  search: 'llama',
  includeApproved: false,
};
const refused = (reason: RegExp) => ({ name: 'ConfirmationRequiredError', statusCode: 409, code: 'CONFIRMATION_REQUIRED', message: reason });

test('a token returns the confirmed count for its own scope, however the search is padded', () => {
  const token = createBulkDeleteConfirmationToken(SCOPE, 12);
  assert.equal(readBulkDeleteConfirmationToken(SCOPE, token), 12);
  assert.equal(readBulkDeleteConfirmationToken({ ...SCOPE, search: ' llama ' }, token), 12);
});

test('a token is refused for any other scope or actor', () => {
  const token = createBulkDeleteConfirmationToken(SCOPE, 12);
  const others: Array<Partial<BulkDeleteConfirmationScope>> = [
    { actor: 'mcp:default' },
    { fileId: '33333333-3333-4333-8333-333333333333' },
    { status: undefined },
    { search: undefined },
    { includeApproved: true },
  ];
  for (const other of others) {
    assert.throws(() => readBulkDeleteConfirmationToken({ ...SCOPE, ...other }, token), refused(/does not match/), JSON.stringify(other));
  }
});

test('a missing, edited or foreign token is refused', async () => {
  const token = createBulkDeleteConfirmationToken(SCOPE, 12);
  const [expiresAt, , signature] = token.split('.');
  assert.throws(() => readBulkDeleteConfirmationToken(SCOPE, undefined), refused(/needs a confirmation token/));
  for (const bad of [`${expiresAt}.13.${signature}`, `${Number(expiresAt) + 1}.12.${signature}`, `${token}.x`, '..', 'x', await createAdminSessionToken({ remember: false })]) {
    assert.throws(() => readBulkDeleteConfirmationToken(SCOPE, bad), refused(/does not match/), bad);
  }
});

test('a token expires after ten minutes', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) });
  const token = createBulkDeleteConfirmationToken(SCOPE, 12);
  t.mock.timers.tick(10 * 60 * 1000);
  assert.equal(readBulkDeleteConfirmationToken(SCOPE, token), 12);
  t.mock.timers.tick(1);
  assert.throws(() => readBulkDeleteConfirmationToken(SCOPE, token), refused(/has expired/));
});
