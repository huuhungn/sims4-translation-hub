// The token a `scope: "all"` bulk delete needs (W8-03b): issued for one scope, one actor and one set of rows, for 10 minutes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { bulkDeleteScopeSchema } from '../app/api/workspace/strings/bulk-delete/scope-schema';
import { createAdminSessionToken } from '../lib/admin-session';
import {
  bulkDeleteRowSet,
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
const IDS = [3, 5, 8];
const refused = (reason: RegExp) => ({ name: 'ConfirmationRequiredError', statusCode: 409, code: 'CONFIRMATION_REQUIRED', message: reason });

test('a token returns the confirmed row set for its own scope, however the search is padded', () => {
  const token = createBulkDeleteConfirmationToken(SCOPE, IDS);
  assert.equal(readBulkDeleteConfirmationToken(SCOPE, token), bulkDeleteRowSet(IDS));
  assert.equal(readBulkDeleteConfirmationToken({ ...SCOPE, search: ' llama ' }, token), bulkDeleteRowSet(IDS));
});

test('a token is refused for any other scope or actor', () => {
  const token = createBulkDeleteConfirmationToken(SCOPE, IDS);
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

test('a project delete token holds for its own project and actor only, and never for a bulk delete', () => {
  const project = { actor: SCOPE.actor, projectId: SCOPE.fileId };
  const token = createBulkDeleteConfirmationToken(project, IDS);
  assert.equal(readBulkDeleteConfirmationToken(project, token), bulkDeleteRowSet(IDS));
  for (const other of [{ ...project, actor: 'mcp:default' }, { ...project, projectId: '33333333-3333-4333-8333-333333333333' }, SCOPE]) {
    assert.throws(() => readBulkDeleteConfirmationToken(other, token), refused(/does not match/), JSON.stringify(other));
  }
  assert.throws(() => readBulkDeleteConfirmationToken(project, undefined), refused(new RegExp(`/api/projects/${project.projectId}/delete-confirmation`)));
});

test('a missing, edited or foreign token is refused', async () => {
  const token = createBulkDeleteConfirmationToken(SCOPE, IDS);
  const [expiresAt, rowSet, signature] = token.split('.');
  const otherRowSet = bulkDeleteRowSet([3, 5, 9]);
  assert.throws(() => readBulkDeleteConfirmationToken(SCOPE, undefined), refused(/needs a confirmation token/));
  for (const bad of [`${expiresAt}.${otherRowSet}.${signature}`, `${Number(expiresAt) + 1}.${rowSet}.${signature}`, `${token}.x`, '..', 'x', await createAdminSessionToken({ remember: false })]) {
    assert.throws(() => readBulkDeleteConfirmationToken(SCOPE, bad), refused(/does not match/), bad);
  }
});

test('the scope of a delete refuses a filter it does not apply', () => {
  assert.equal(bulkDeleteScopeSchema.safeParse({ scope: 'all', filters: { status: 'pending' } }).success, true);
  for (const filters of [{ content: 'has_emoji' }, { packs: ['BG'] }, { serach: 'llama' }]) {
    assert.equal(bulkDeleteScopeSchema.safeParse({ scope: 'all', filters }).success, false, JSON.stringify(filters));
  }
});

test('a token expires after ten minutes', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 0, 1) });
  const token = createBulkDeleteConfirmationToken(SCOPE, IDS);
  t.mock.timers.tick(10 * 60 * 1000);
  assert.equal(readBulkDeleteConfirmationToken(SCOPE, token), bulkDeleteRowSet(IDS));
  t.mock.timers.tick(1);
  assert.throws(() => readBulkDeleteConfirmationToken(SCOPE, token), refused(/has expired/));
});
