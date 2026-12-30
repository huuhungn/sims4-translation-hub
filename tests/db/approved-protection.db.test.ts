// Protection matrix (W0-09a): every live `translations` writer in services/translation.service.ts runs against one
// seeded row per status. Approved and human_edited rows must keep their protected columns byte for byte; every other
// outcome (row changes, return values, versions, suggestions, audit rows, queued jobs) is recorded from today's code
// in tests/fixtures/approved-protection.expected.json, so any later change to it is a review item.
// Regenerate the fixture (only when a reviewed behaviour change requires it):
//   UPDATE_APPROVED_PROTECTION_FIXTURE=1 npm run test:db
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { asc } from 'drizzle-orm';
import { db } from '@/db';
import { auditLog, translationSuggestions, translations, translationVersions } from '@/db/schema';
import {
  applyBatchGeneratedSuggestion,
  applyCandidateEvaluationResult,
  applyGeneratedFallbackResult,
  listTranslationsForBatchTranslation,
  markBatchTranslationFailure,
  markCandidateEvaluationFailure,
  upsertIngestedTranslation,
  upsertProjectSourceProjection,
} from '@/services/translation.service';
import type { CandidateScore } from '@/types';
import { registerTestDatabaseHooks } from './harness';
import { recordQueuedJobs } from './queue-recorder';
import { PROTECTED_STATUSES, SEED_EDITED_AT, seedTranslationStatuses } from './seed-translation-statuses';

registerTestDatabaseHooks();

const FIXTURE = 'tests/fixtures/approved-protection.expected.json';
const UPDATE = process.env.UPDATE_APPROVED_PROTECTION_FIXTURE === '1';
const PROTECTED_COLUMNS = ['vietnameseText', 'status', 'lastEditedBy', 'lastEditedAt'] as const;

// Writers whose protected-row outcome is recorded but not held to the "keeps bytes" rule, with the reason.
// Empty since W1-07 guarded markBatchTranslationFailure; a new entry needs a reviewed reason.
const KEEPS_BYTES_EXEMPT: Record<string, string> = {};

type Seeded = Awaited<ReturnType<typeof seedTranslationStatuses>>;
type Row = Awaited<ReturnType<typeof seedTranslationStatuses>>['rows'][number];

function score(id: string, text: string, value: number): CandidateScore {
  return { id, text, score: value, reasoning: `reason ${id}`, rank: 1 };
}

const WRITERS: Record<string, (row: Row, seeded: Seeded) => Promise<unknown>> = {
  upsertIngestedTranslation: (row, { project, file }) =>
    upsertIngestedTranslation({
      instanceId: row.instanceId,
      dlcTag: 'BASE_GAME',
      englishText: `Ingested English ${row.id}`,
      vietnameseText: 'ignored by the writer',
      aiSuggestion: 'ignored by the writer',
      candidates: [`Ingest candidate ${row.id}`],
      originalRow: 7,
      projectId: project.id,
      fileId: file.id,
    }),
  upsertProjectSourceProjection: (row, { project, file }) =>
    upsertProjectSourceProjection({
      instanceId: row.instanceId,
      englishText: `Projected English ${row.id}`,
      sourceContentHash: `hash-${row.id}`,
      projectId: project.id,
      fileId: file.id,
      sourceScopeKind: 'pack',
      sourceScopeKey: 'BASE_GAME',
      sourceLabel: 'Base Game',
    }),
  applyBatchGeneratedSuggestion: (row) =>
    applyBatchGeneratedSuggestion(row.id, { aiSuggestion: `Gợi ý AI ${row.id}`, evaluationReason: 'batch reason' }),
  markBatchTranslationFailure: (row) => markBatchTranslationFailure(row.id, 'batch failed'),
  applyGeneratedFallbackResult: (row) =>
    applyGeneratedFallbackResult(row.id, {
      generatedText: `Dự phòng ${row.id}`,
      bestScore: 40,
      bestReasoning: 'fallback reason',
      candidateScores: [score('A', `Dự phòng ${row.id}`, 40)],
    }),
  applyCandidateEvaluationResult: (row) =>
    applyCandidateEvaluationResult(row.id, {
      winningCandidateIndex: 0,
      bestScore: 90,
      bestText: `Ứng viên thắng ${row.id}`,
      bestReasoning: 'evaluation reason',
      candidateScores: [score('A', `Ứng viên thắng ${row.id}`, 90)],
    }),
  markCandidateEvaluationFailure: (row) => markCandidateEvaluationFailure(row.id, 'evaluation failed'),
};

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

// Stable form for the fixture: the seed time stays, any other time becomes '<now>', seeded ids get names.
function normalize(value: unknown, ids: Map<string, string>): unknown {
  if (value instanceof Date) value = value.toISOString();
  if (typeof value === 'string') {
    if (ids.has(value)) return ids.get(value);
    if (ISO_TIME.test(value)) return value === SEED_EDITED_AT.toISOString() ? value : '<now>';
    return value;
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

const fixture = UPDATE ? undefined : JSON.parse(readFileSync('tests/fixtures/approved-protection.expected.json', 'utf8'));
const expected: Record<string, unknown> = fixture?.writers ?? {};
const recorded: Record<string, unknown> = {};

after(() => {
  if (!UPDATE) return;
  // A filtered run would drop the writers that did not run from the fixture.
  const missing = Object.keys(WRITERS).filter((name) => !(name in recorded));
  if (missing.length) throw new Error(`fixture not written, writers not run: ${missing.join(', ')}`);
  const writers = Object.fromEntries(Object.keys(WRITERS).map((name) => [name, recorded[name]]));
  writeFileSync(FIXTURE, `${JSON.stringify({ wave: 'W0-09a', keepsBytesExempt: KEEPS_BYTES_EXEMPT, writers }, null, 2)}\n`);
});

test('the keeps-bytes exemptions match the recorded fixture', { skip: UPDATE }, () => {
  assert.deepEqual(fixture?.keepsBytesExempt, KEEPS_BYTES_EXEMPT);
});

for (const [name, write] of Object.entries(WRITERS)) {
  test(`${name}: protected rows keep their bytes and the outcome matches the recorded matrix`, async () => {
    const seeded = await seedTranslationStatuses();
    const ids = new Map([[seeded.project.id, '<project>'], [seeded.file.id, '<file>']]);
    // The seed sequence runs across tests, so instance ids depend on test order.
    for (const row of seeded.rows) ids.set(row.instanceId, `<instance-${row.status}>`);
    const before = new Map(seeded.rows.map((row) => [row.id, row]));
    // Caller path of markBatchTranslationFailure: the worker marks every row this query returns (no status filter).
    const batchSelection = name === 'markBatchTranslationFailure'
      ? (await listTranslationsForBatchTranslation(seeded.rows.map((row) => row.id))).map((row) => row.status).sort()
      : undefined;

    const returns: Record<string, unknown> = {};
    for (const row of seeded.rows) {
      try {
        returns[row.status] = (await write(row, seeded)) ?? null;
      } catch (error) {
        returns[row.status] = { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
      }
    }

    const tables = await readTables();
    const afterById = new Map(tables.translations.map((row) => [row.id, row]));
    const outcome: Record<string, unknown> = {
      returns,
      translations: Object.fromEntries(
        seeded.rows.map((row) => {
          const changed = changedColumns(row, afterById.get(row.id));
          const now = afterById.get(row.id);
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
    if (batchSelection) outcome.batchSelectionStatuses = batchSelection;
    recorded[name] = normalize(outcome, ids);

    if (!(name in KEEPS_BYTES_EXEMPT)) {
      for (const row of seeded.rows.filter((seed) => PROTECTED_STATUSES.includes(seed.status))) {
        const now = afterById.get(row.id);
        assert.ok(now, `${name} removed the ${row.status} row`);
        for (const column of PROTECTED_COLUMNS) {
          assert.deepEqual(now[column], row[column], `${name} changed ${column} of the ${row.status} row`);
        }
      }
    }
    if (!UPDATE) assert.deepEqual(recorded[name], expected[name]);
  });
}

// The matrix has no needs_review row: a retried batch marks the same row again, and that second run demotes nothing.
test('markBatchTranslationFailure: the audit row says whether the status changed', async () => {
  const { rows: [aiTranslated, approved] } = await seedTranslationStatuses(['ai_translated', 'approved']);
  await markBatchTranslationFailure(aiTranslated.id, 'first run');
  await markBatchTranslationFailure(aiTranslated.id, 'second run');
  await markBatchTranslationFailure(approved.id, 'first run');

  const audits = await db.select().from(auditLog).orderBy(asc(auditLog.id));
  assert.deepEqual(audits.map((row) => [row.entityId, row.details]), [
    [aiTranslated.id, { reason: 'first run', statusChanged: true }],
    [aiTranslated.id, { reason: 'second run', statusChanged: false }],
    [approved.id, { reason: 'first run', statusChanged: false }],
  ]);
});
