// Protection matrix, approval part (W0-09b): the workspace approve/unapprove writers, suggestion approval (direct and
// through finalizeWorkspaceOptionEvaluations auto-approve, with and without forceApprove) and the migrate-imports
// route run against the W0-09a seeds (one row per status). A protected row (approved, human_edited) keeps its
// protected columns byte for byte unless PROTECTED_ROW_RULES names that writer and status with a reason; every outcome
// is recorded from today's code in tests/fixtures/approved-protection-approval.expected.json.
// Regenerate the fixture (only when a reviewed behaviour change requires it):
//   UPDATE_APPROVED_PROTECTION_APPROVAL_FIXTURE=1 npm run test:db
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { auditLog, translationSuggestions, translations, translationVersions } from '@/db/schema';
import { toBulkApprovalUndoEntries } from '@/lib/bulk-approval-undo';
import {
  approveTranslationSuggestion,
  finalizeWorkspaceOptionEvaluations,
} from '@/services/translation-suggestions.service';
import {
  approveWorkspaceString,
  bulkApproveTranslations,
  bulkUnapproveTranslations,
  revertBulkApproval,
  unapproveWorkspaceString,
} from '@/services/workspace.service';
import type { CandidateScore } from '@/types';
import { POST as migrateImports } from '../../app/api/workspace/migrate-imports/route';
import { registerTestDatabaseHooks } from './harness';
import { normalizeJobId, recordQueuedJobs } from './queue-recorder';
import { PROTECTED_STATUSES, SEED_EDITED_AT, SEEDED_STATUSES, seedTranslationStatuses } from './seed-translation-statuses';

registerTestDatabaseHooks();
// The runner sets SKIP_ENV_VALIDATION, so lib/env.ts hands back raw process.env without the schema default; without
// it `score >= undefined` is false and strict auto-approve could never approve here, unlike on live.
process.env.AUTO_APPROVE_MIN_SCORE_PERCENT ??= '95';

const FIXTURE = 'tests/fixtures/approved-protection-approval.expected.json';
const UPDATE = process.env.UPDATE_APPROVED_PROTECTION_APPROVAL_FIXTURE === '1';
const PROTECTED_COLUMNS = ['vietnameseText', 'status', 'lastEditedBy', 'lastEditedAt'] as const;
const EDITOR = 'approver@test';
const IMPORTED_AT = new Date('2026-02-03T04:05:06.000Z');

// Protected rows a writer changes on purpose, with the reason. `text`: only vietnameseText is held byte for byte
// (an explicit status change of that row, versioned). `none`: the outcome is recorded but nothing is held.
type Rule = { keeps: 'text' | 'none'; reason: string };
const PROTECTED_ROW_RULES: Record<string, Partial<Record<'approved' | 'human_edited', Rule>>> = {
  approveWorkspaceString: {
    human_edited: { keeps: 'text', reason: 'explicit approve of that row: becomes approved, text kept, version row written' },
  },
  unapproveWorkspaceString: {
    approved: { keeps: 'text', reason: 'explicit unapprove of that row: becomes needs_review, text kept, version row written' },
  },
  bulkApproveTranslations: {
    human_edited: { keeps: 'text', reason: 'explicit bulk approve of that row: becomes approved, text kept, version row written' },
  },
  bulkUnapproveTranslations: {
    approved: { keeps: 'text', reason: 'explicit bulk unapprove of that row: becomes needs_review, text kept, version row written' },
  },
  revertBulkApproval: {
    approved: {
      keeps: 'text',
      reason: 'an undo entry for a row approved before the bulk approve, at its current version, demotes it: the ' +
        'entries come from the client and only status and version are checked',
    },
    human_edited: { keeps: 'text', reason: 'bulk approve then undo: status restored, last_edited_* name the undo editor' },
  },
  approveTranslationSuggestion: {
    approved: {
      keeps: 'none',
      reason: 'explicit approve of a suggestion: its text replaces the row text (no alreadyApproved guard); the version ' +
        'row holds the new text, so the old text survives only in an earlier version row',
    },
    human_edited: { keeps: 'none', reason: 'explicit approve of a suggestion: its text replaces the row text, as for approved' },
  },
  // Strict auto-approve (no forceApprove) skips approved and human_edited rows since W1-10, so it has no rule.
  'finalizeWorkspaceOptionEvaluations autoApprove forceApprove': {
    approved: { keeps: 'none', reason: 'forceApprove (bulk evaluate_approve) passes the protected-status guard and replaces the text' },
    human_edited: { keeps: 'none', reason: 'forceApprove (bulk evaluate_approve) passes the protected-status guard and replaces the text' },
  },
};

// Recorded outcomes a later wave is expected to change; the fixture diff of that wave is the review item.
const TARGETS: Record<string, string> = {
  'POST /api/workspace/migrate-imports':
    'W8-05: the route skips only approved rows, so its repair UPDATE targets the human_edited row too. Today that ' +
    'UPDATE fails before any write (a JS Date in a raw sql template is sent as Date.toString(), which Postgres ' +
    'rejects), the transaction rolls back and the route answers 500, so no row changes; a fix of that bug must ' +
    'come with the W8-05 guard or this test fails on the human_edited row',
};

type Seeded = Awaited<ReturnType<typeof seedTranslationStatuses>>;
type Row = Seeded['rows'][number];
type Writer = {
  /** Extra seed rows the writer needs; the protected-row snapshot is taken after it. */
  setup?: (seeded: Seeded) => Promise<void>;
  run: (seeded: Seeded) => Promise<unknown>;
};

async function caught(call: () => Promise<unknown>): Promise<unknown> {
  try {
    return (await call()) ?? null;
  } catch (error) {
    return { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }
}

/** Runs the writer once per seeded row; the result is keyed by the row's status. */
function eachRow(write: (row: Row) => Promise<unknown>) {
  return async ({ rows }: Seeded) => {
    const returns: Record<string, unknown> = {};
    for (const row of rows) returns[row.status] = await caught(() => write(row));
    return returns;
  };
}

/** One ready AI suggestion per row. */
async function seedSuggestions({ rows }: Seeded) {
  return await db
    .insert(translationSuggestions)
    .values(rows.map((row) => ({ translationId: row.id, suggestedText: `Gợi ý ${row.status}`, source: 'ai' as const })))
    .returning();
}

/** One suggestion per row, scored as a safe auto-approve candidate (100%, Vietnamese, format pass, no risk flag). */
async function seedScoredSuggestions(seeded: Seeded) {
  for (const suggestion of await seedSuggestions(seeded)) {
    const candidate: CandidateScore = {
      id: `SUG-${suggestion.id}`,
      text: suggestion.suggestedText,
      score: 10,
      scorePercent: 100,
      absoluteScore: 100,
      reasoning: 'seeded score',
      rank: 1,
      languageStatus: 'vietnamese',
      formatStatus: 'pass',
      riskFlags: [],
    };
    await db.update(translations).set({ candidateScores: [candidate] }).where(eq(translations.id, suggestion.translationId));
  }
}

const finalize = (forceApprove: boolean): Writer => ({
  setup: seedScoredSuggestions,
  run: eachRow((row) =>
    finalizeWorkspaceOptionEvaluations({ translationId: row.id, evaluatedBy: EDITOR, autoApprove: true, forceApprove }),
  ),
});

/** Approves the one suggestion of every row, as a person's choice (explicit) or as an automatic approval. */
const approveSuggestions = (explicit?: true): Writer => ({
  setup: async (seeded) => void (await seedSuggestions(seeded)),
  run: async (seeded) => {
    const suggestions = await db.select().from(translationSuggestions).orderBy(asc(translationSuggestions.id));
    const byTranslation = new Map(suggestions.map((suggestion) => [suggestion.translationId, suggestion.id]));
    return eachRow((row) => approveTranslationSuggestion({ suggestionId: byTranslation.get(row.id)!, approvedBy: EDITOR, explicit }))(seeded);
  },
});

/** One dictionary-import version row per seeded row of these statuses, newer than the seed edit, at its version. */
const migrateImportsOf = (statuses: readonly string[]): Writer => ({
  setup: async ({ rows }) => {
    await db.insert(translationVersions).values(
      rows.filter((row) => statuses.includes(row.status)).map((row) => ({
        translationId: row.id,
        version: row.version,
        vietnameseText: `Nhập từ điển ${row.status}`,
        editedBy: 'dictionary-import',
        editSource: 'dictionary_import',
        createdAt: IMPORTED_AT,
      })),
    );
  },
  run: async () => {
    const response = await migrateImports();
    return { status: response.status, body: await response.json() };
  },
});

const WRITERS: Record<string, Writer> = {
  approveWorkspaceString: { run: eachRow((row) => approveWorkspaceString(row.id, EDITOR)) },
  unapproveWorkspaceString: { run: eachRow((row) => unapproveWorkspaceString(row.id, EDITOR)) },
  bulkApproveTranslations: { run: ({ rows }) => bulkApproveTranslations(rows.map((row) => row.id), EDITOR) },
  bulkUnapproveTranslations: { run: ({ rows }) => bulkUnapproveTranslations(rows.map((row) => row.id), EDITOR) },
  revertBulkApproval: {
    // The UI path: bulk approve every row, then undo with the entries the UI builds from that result, plus one entry
    // for the row that was approved before (what a stale or forged request can send).
    run: async ({ rows }) => {
      const approved = await bulkApproveTranslations(rows.map((row) => row.id), EDITOR);
      const seededApproved = rows.find((row) => row.status === 'approved')!;
      const entries = [
        ...toBulkApprovalUndoEntries(approved),
        { id: seededApproved.id, previousStatus: 'needs_review' as const, approvedVersion: seededApproved.version },
      ];
      return { bulkApprove: approved, entries, revert: await revertBulkApproval(entries, EDITOR) };
    },
  },
  approveTranslationSuggestion: approveSuggestions(true),
  'approveTranslationSuggestion automatic': approveSuggestions(),
  'finalizeWorkspaceOptionEvaluations autoApprove': finalize(false),
  'finalizeWorkspaceOptionEvaluations autoApprove forceApprove': finalize(true),
  'POST /api/workspace/migrate-imports': migrateImportsOf(SEEDED_STATUSES),
  'POST /api/workspace/migrate-imports protected rows only': migrateImportsOf(PROTECTED_STATUSES),
};

const ISO_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g;
// Date.toString() of a query param inside an error message: its form depends on the local time zone.
const LOCAL_TIME = /\w{3} \w{3} \d{2} \d{4} \d{2}:\d{2}:\d{2} GMT[+-]\d{4} \([^)]*\)/g;
const FIXED_TIMES = new Set([SEED_EDITED_AT.toISOString(), IMPORTED_AT.toISOString()]);

// Stable form for the fixture: seeded times stay, any other time (also inside a text) becomes '<now>', timestamped
// job ids lose the timestamp, seeded ids get names.
function normalize(value: unknown, ids: Map<string, string>): unknown {
  if (value instanceof Date) value = value.toISOString();
  if (typeof value === 'string') {
    if (ids.has(value)) return ids.get(value);
    const text = value
      .replace(ISO_TIME, (time) => (FIXED_TIMES.has(time) ? time : '<now>'))
      .replace(LOCAL_TIME, '<local time>');
    return text.startsWith('semantic-') ? normalizeJobId(text) : text;
  }
  if (Array.isArray(value)) return value.map((item) => normalize(item, ids));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalize(item, ids)]));
  }
  return value;
}

async function readTables() {
  return {
    translations: await db.select().from(translations).orderBy(asc(translations.id)),
    translationVersions: await db.select().from(translationVersions).orderBy(asc(translationVersions.id)),
    translationSuggestions: await db.select().from(translationSuggestions).orderBy(asc(translationSuggestions.id)),
    auditLog: await db.select().from(auditLog).orderBy(asc(auditLog.id)),
  };
}

function changedColumns(before: Record<string, unknown>, after: Record<string, unknown> | undefined) {
  if (!after) return 'deleted';
  return Object.keys(after)
    .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .sort();
}

// The read keeps a path literal for the text-assert ratchet; this keeps it on the same file as the write.
assert.equal(FIXTURE, 'tests/fixtures/approved-protection-approval.expected.json');
const fixture = UPDATE ? undefined : JSON.parse(readFileSync('tests/fixtures/approved-protection-approval.expected.json', 'utf8'));
const expected: Record<string, unknown> = fixture?.writers ?? {};
const recorded: Record<string, unknown> = {};

after(() => {
  if (!UPDATE) return;
  // A filtered run would drop the writers that did not run from the fixture.
  const missing = Object.keys(WRITERS).filter((name) => !(name in recorded));
  if (missing.length) throw new Error(`fixture not written, writers not run: ${missing.join(', ')}`);
  const writers = Object.fromEntries(Object.keys(WRITERS).map((name) => [name, recorded[name]]));
  writeFileSync(FIXTURE, `${JSON.stringify({ wave: 'W0-09b', protectedRowRules: PROTECTED_ROW_RULES, targets: TARGETS, writers }, null, 2)}\n`);
});

test('the protected-row rules and targets match the recorded fixture', { skip: UPDATE }, () => {
  assert.deepEqual(fixture?.protectedRowRules, PROTECTED_ROW_RULES);
  assert.deepEqual(fixture?.targets, TARGETS);
  assert.deepEqual(Object.keys(fixture?.writers ?? {}).sort(), Object.keys(WRITERS).sort());
});

for (const [name, writer] of Object.entries(WRITERS)) {
  test(`${name}: protected rows keep their bytes unless a rule names them, and the outcome matches the matrix`, async () => {
    const seeded = await seedTranslationStatuses();
    await writer.setup?.(seeded);
    const ids = new Map([[seeded.project.id, '<project>'], [seeded.file.id, '<file>']]);
    // The seed sequence runs across tests, so instance ids and English texts depend on test order.
    for (const row of seeded.rows) {
      ids.set(row.instanceId, `<instance-${row.status}>`);
      ids.set(row.englishText, `<english-${row.status}>`);
    }
    const beforeRows = (await readTables()).translations;
    const before = new Map(beforeRows.map((row) => [row.id, row]));

    const returns = await caught(() => writer.run(seeded));

    const tables = await readTables();
    const afterById = new Map(tables.translations.map((row) => [row.id, row]));
    const outcome = {
      returns,
      translations: Object.fromEntries(
        beforeRows.map((row) => {
          const now = afterById.get(row.id);
          const changed = changedColumns(row, now);
          const values = Array.isArray(changed) && now
            ? Object.fromEntries(changed.map((key) => [key, now[key as keyof typeof now]]))
            : changed;
          return [row.status, values];
        }),
      ),
      insertedTranslations: tables.translations.filter((row) => !before.has(row.id)),
      translationVersions: tables.translationVersions,
      translationSuggestions: tables.translationSuggestions,
      auditLog: tables.auditLog,
      queuedJobs: await recordQueuedJobs(),
    };
    recorded[name] = normalize(outcome, ids);

    for (const row of beforeRows.filter((seed) => PROTECTED_STATUSES.includes(seed.status))) {
      const rule = PROTECTED_ROW_RULES[name]?.[row.status as 'approved' | 'human_edited'];
      const now = afterById.get(row.id);
      if (rule) {
        // A rule must still be needed: once a fix stops the change, the rule goes and the full check applies again.
        const changed = changedColumns(row, now);
        const released = rule.keeps === 'none' ? PROTECTED_COLUMNS : (['status', 'lastEditedBy', 'lastEditedAt'] as const);
        assert.ok(
          changed === 'deleted' || released.some((column) => changed.includes(column)),
          `rule for ${name}/${row.status} no longer needed, remove it`,
        );
      }
      if (rule?.keeps === 'none') continue;
      assert.ok(now, `${name} removed the ${row.status} row`);
      for (const column of rule?.keeps === 'text' ? (['vietnameseText'] as const) : PROTECTED_COLUMNS) {
        assert.deepEqual(now[column], row[column], `${name} changed ${column} of the ${row.status} row`);
      }
    }
    if (!UPDATE) assert.deepEqual(recorded[name], expected[name]);
  });
}
