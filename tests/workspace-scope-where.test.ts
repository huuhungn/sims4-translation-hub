// Pins the WHERE every bulk-delete path sends today, without a database. The where builders live in
// services/workspace/filters-sql.ts; to pin what is really sent, the two bulk-delete functions run against a
// recording fake of `db` and each captured WHERE is rendered with drizzle's `.toSQL()`. Since W1-06 the scope delete
// keeps approved and human_edited rows unless `includeApproved` is passed. Since W8-03a it locks the rows with that WHERE,
// then archives and deletes exactly the ids it locked.
import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { drizzle } from 'drizzle-orm/postgres-js';
import { db } from '../db';
import { lot51StringSources, projectFiles, projects, translations } from '../db/schema';
import {
  buildWorkspaceScopeWhere,
  bulkDeleteTranslations,
  bulkDeleteWorkspaceStringsByFilter,
  requireBulkDeleteWhere,
} from '../services/workspace.service';
import { createBulkDeleteConfirmationToken } from '../services/workspace/bulk-delete-confirmation';
import { PROJECT_KINDS, SOURCE_SCOPE_KINDS, TRANSLATION_STATUSES, type ResolvedWorkspaceScope } from '../types';

// bulkDeleteTranslations queues semantic removals after the delete; this makes lib/queue hand out its no-op queue
// instead of a BullMQ queue on the runner's dead Redis URL.
process.env.NEXT_PHASE = 'phase-production-build';

const renderer = drizzle.mock();

function render(where: SQL | undefined) {
  return renderer.delete(translations).where(where).toSQL();
}

function scope(overrides: Partial<ResolvedWorkspaceScope> = {}): ResolvedWorkspaceScope {
  return {
    workspaceKind: 'vanilla',
    projectId: '11111111-1111-4111-8111-111111111111',
    projectKey: 'vanilla',
    projectName: 'Vanilla',
    fileId: '22222222-2222-4222-8222-222222222222',
    fileSlug: 'base-game',
    fileTitle: 'Base Game',
    sourceScopeKind: 'pack',
    sourceScopeKey: 'BG',
    sourceLabel: 'Base Game',
    ...overrides,
  };
}

const KEEP_PROTECTED = `"translations"."status" not in ('approved', 'human_edited')`;

const SCOPE_COLUMNS =
  '"translations"."project_id" = $1 and "translations"."file_id" = $2 and ' +
  '"translations"."source_scope_kind" = $3 and "translations"."source_scope_key" = $4';

function assertNamesScope(where: SQL | undefined, expected: ResolvedWorkspaceScope, label: string) {
  const { sql, params } = render(where);
  assert.match(sql, / where /, `${label}: WHERE must not be empty`);
  assert.ok(sql.includes(SCOPE_COLUMNS), `${label}: WHERE must name the file scope\n${sql}`);
  assert.deepEqual(
    params.slice(0, 4),
    [expected.projectId, expected.fileId, expected.sourceScopeKind, expected.sourceScopeKey],
    label
  );
}

// The display status each translation status filter maps to (normalizeDisplayStatusFilter).
const DISPLAY_STATUS: Record<(typeof TRANSLATION_STATUSES)[number], string> = {
  pending: 'not_translated',
  ai_translated: 'ai_suggested',
  human_edited: 'draft',
  approved: 'approved',
  rejected: 'rejected',
  needs_review: 'needs_review',
};

type Statement = { op: 'select' | 'insert' | 'update' | 'delete' | 'execute'; table?: unknown; where?: SQL; query?: SQL };

// A chainable, awaitable stand-in for drizzle builders: records the table and WHERE, answers from `answer`.
function recordingDb(answer: (statement: Statement) => unknown[]) {
  const statements: Statement[] = [];
  const chain = (statement: Statement): unknown =>
    new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === 'then') {
            return (resolve: (value: unknown) => void, reject: (error: unknown) => void) =>
              Promise.resolve()
                .then(() => answer(statement))
                .then(resolve, reject);
          }
          return (...args: unknown[]) => {
            if (prop === 'from' && statement.table === undefined) statement.table = args[0];
            if (prop === 'where') statement.where = args[0] as SQL;
            return chain(statement);
          };
        },
      }
    );
  const start = (op: Statement['op'], table?: unknown) => {
    const statement: Statement = { op, table };
    statements.push(statement);
    return chain(statement);
  };
  const fake = {
    select: () => start('select'),
    insert: (table: unknown) => start('insert', table),
    update: (table: unknown) => start('update', table),
    delete: (table: unknown) => start('delete', table),
    execute: async (query: SQL) => {
      statements.push({ op: 'execute', query });
      return [];
    },
    transaction: async (fn: (tx: unknown) => unknown) => fn(fake),
  };
  for (const name of ['select', 'insert', 'update', 'delete', 'transaction'] as const) {
    mock.method(db, name, fake[name] as never);
  }
  return statements;
}

test.afterEach(() => mock.restoreAll());

// The rows are locked, copied to the archive and deleted, in that order and for the same ids.
function assertArchivedBeforeDelete(statements: Statement[], locked: Statement, ids: number[], label?: string) {
  const archived = statements.filter((s) => s.op === 'execute');
  const deletes = statements.filter((s) => s.op === 'delete' && s.table === translations);
  assert.equal(archived.length, 1, label);
  assert.equal(deletes.length, 1, label);
  assert.ok(statements.indexOf(locked) < statements.indexOf(archived[0]), label);
  assert.ok(statements.indexOf(archived[0]) < statements.indexOf(deletes[0]), label);
  const { sql, params } = new PgDialect().sqlToQuery(archived[0].query!);
  assert.match(sql, /insert into "translation_archive"/, label);
  assert.deepEqual(params, ['tester', `{${ids.join(',')}}`], label);
  return deletes[0];
}

const DELETE_LOCKED_IDS = 'delete from "translations" where "translations"."id" = any($1::int[])';

/** The scope delete reads `translations` twice: the count, then the lock. */
function isFirstRead(statements: Statement[], statement: Statement) {
  return statements.find((s) => s.op === 'select' && s.table === translations) === statement;
}

test('buildWorkspaceScopeWhere names project, file and source scope for every scope kind', () => {
  for (const workspaceKind of PROJECT_KINDS) {
    for (const sourceScopeKind of SOURCE_SCOPE_KINDS) {
      const resolved = scope({ workspaceKind, sourceScopeKind, sourceScopeKey: `${sourceScopeKind}-key` });
      const where = buildWorkspaceScopeWhere(resolved);
      assertNamesScope(where, resolved, `${workspaceKind}/${sourceScopeKind}`);
      assert.equal(render(where).sql, `delete from "translations" where (${SCOPE_COLUMNS})`);
    }
  }
});

test('bulkDeleteTranslations: no usable id sends no query; ids scope both the read and the delete', async () => {
  const none = recordingDb(() => []);
  assert.deepEqual(await bulkDeleteTranslations([0, -3, 1.5], 'tester'), { deletedIds: [], deletedCount: 0 });
  assert.equal(none.length, 0);
  mock.restoreAll();

  const statements = recordingDb((statement) =>
    statement.op === 'select' ? [{ id: 7, instanceId: '0x1', fileId: null, projectId: null }, { id: 9 }] : []
  );
  const result = await bulkDeleteTranslations([7, 9, 7, 0], 'tester');
  assert.deepEqual(result, { deletedIds: [7, 9], deletedCount: 2 });

  const reads = statements.filter((s) => s.op === 'select' && s.table === translations);
  const deletes = statements.filter((s) => s.op === 'delete' && s.table === translations);
  assert.equal(reads.length, 1);
  assert.equal(deletes.length, 1);
  for (const statement of [...reads, ...deletes]) {
    const { sql, params } = render(statement.where);
    assert.equal(sql, 'delete from "translations" where "translations"."id" in ($1, $2)');
    assert.deepEqual(params, [7, 9]);
  }
  assertArchivedBeforeDelete(statements, reads[0], [7, 9]);
  mock.restoreAll();

  // The delete uses the ids it read, not the ids it was given.
  const partial = recordingDb((statement) =>
    statement.op === 'select' ? [{ id: 7, instanceId: '0x1', fileId: null, projectId: null }] : []
  );
  assert.deepEqual(await bulkDeleteTranslations([7, 9], 'tester'), { deletedIds: [7], deletedCount: 1 });
  const partialDeletes = partial.filter((s) => s.op === 'delete' && s.table === translations);
  assert.equal(partialDeletes.length, 1);
  assert.deepEqual(render(partialDeletes[0].where).params, [7]);
});

test('bulkDeleteWorkspaceStringsByFilter: every filter combination deletes inside one file scope', async () => {
  const fileScope = scope();
  const defaultScope = scope({
    projectId: '33333333-3333-4333-8333-333333333333',
    fileId: '44444444-4444-4444-8444-444444444444',
    sourceScopeKey: 'BG-default',
  });
  const statuses = [undefined, ...TRANSLATION_STATUSES];

  for (const fileId of [fileScope.fileId, undefined]) {
    for (const status of statuses) {
      for (const search of [undefined, 'needle']) {
        const label = JSON.stringify({ fileId: fileId ?? null, status: status ?? null, search: search ?? null });
        const statements = recordingDb((statement) => {
          if (statement.op !== 'select') return [];
          if (statement.table === translations) return isFirstRead(statements, statement) ? [{ total: 3, protectedTotal: 1 }] : [{ id: 1 }, { id: 2 }];
          if (statement.table === projectFiles) return [fileScope];
          if (statement.table === projects) return [{ ...defaultScope, id: defaultScope.projectId }];
          if (statement.table === lot51StringSources) return [];
          throw new Error(`${label}: unexpected select`);
        });

        const confirmationToken = createBulkDeleteConfirmationToken(
          { actor: 'tester', fileId: fileId ?? defaultScope.fileId, status, search, includeApproved: false },
          [1, 2]
        );
        assert.deepEqual(await bulkDeleteWorkspaceStringsByFilter({ editedBy: 'tester', fileId, status, search, confirmationToken }), {
          deletedCount: 2,
          skippedProtected: 1,
        });

        const reads = statements.filter((s) => s.op === 'select' && s.table === translations);
        assert.equal(reads.length, 2, label);
        const [counted, locked] = reads;
        // The scope clause is always present (requireBulkDeleteWhere refuses a missing one). Without fileId the scope
        // is the default workspace assignment.
        assert.ok(locked.where, `${label}: lock without WHERE`);
        assertNamesScope(locked.where, fileId ? fileScope : defaultScope, label);

        const { sql, params } = render(counted.where);
        // The locked rows match the counted WHERE plus the protected-status exclusion.
        assert.equal(
          render(locked.where).sql,
          `${sql.replace(' where ', ' where (')} and ${KEEP_PROTECTED})`,
          `${label}: lock WHERE is the count WHERE without approved and human_edited rows`
        );
        const deleted = assertArchivedBeforeDelete(statements, locked, [1, 2], label);
        assert.deepEqual(render(deleted.where), { sql: DELETE_LOCKED_IDS, params: ['{1,2}'] }, label);
        if (status === undefined) {
          assert.doesNotMatch(sql, /"translations"\."status"/, label);
        } else {
          assert.match(sql, /"translations"\."status"/, label);
          assert.ok(params.includes(DISPLAY_STATUS[status]), `${label}: status value must reach the params`);
        }
        if (search === undefined) {
          assert.doesNotMatch(sql, / ilike /, label);
        } else {
          assert.match(sql, /"translations"\."english_text" ilike/, label);
        }
        mock.restoreAll();
      }
    }
  }
});

test('bulkDeleteWorkspaceStringsByFilter: includeApproved deletes with the counted WHERE and skips nothing', async () => {
  const fileScope = scope();
  const statements = recordingDb((statement) => {
    if (statement.op !== 'select') return [];
    // The lock gets 2 of the 3 counted rows (one changed in between): deletedCount reports the locked rows.
    if (statement.table === translations) return isFirstRead(statements, statement) ? [{ total: 3, protectedTotal: 1 }] : [{ id: 1 }, { id: 2 }];
    if (statement.table === projectFiles) return [fileScope];
    return [];
  });
  const confirmationToken = createBulkDeleteConfirmationToken(
    { actor: 'tester', fileId: fileScope.fileId, includeApproved: true },
    [1, 2]
  );
  assert.deepEqual(
    await bulkDeleteWorkspaceStringsByFilter({ editedBy: 'tester', fileId: fileScope.fileId, includeApproved: true, confirmationToken }),
    { deletedCount: 2, skippedProtected: 0 }
  );
  const [counted, locked] = statements.filter((s) => s.op === 'select' && s.table === translations);
  assert.equal(render(locked.where).sql, render(counted.where).sql);
  assertNamesScope(locked.where, fileScope, 'includeApproved');
  const deleted = assertArchivedBeforeDelete(statements, locked, [1, 2]);
  assert.deepEqual(render(deleted.where), { sql: DELETE_LOCKED_IDS, params: ['{1,2}'] });
});

test('requireBulkDeleteWhere refuses a missing WHERE', () => {
  assert.throws(() => requireBulkDeleteWhere(undefined), /without a scope/);
  const where = buildWorkspaceScopeWhere(scope());
  assert.equal(requireBulkDeleteWhere(where), where);
});
