// Protection matrix, remaining writers (W0-09c): the workspace target, autosave and delete writers and the suggestion
// and evaluation-score writers run against the W0-09a seeds (one row per status) plus one suggestion and one version
// row per seeded translation. A protected row (approved, human_edited) keeps its protected columns byte for byte
// unless PROTECTED_ROW_RULES names that writer and status with a reason; every outcome is recorded from today's code in
// tests/fixtures/approved-protection-writers.expected.json.
// Regenerate the fixture (only when a reviewed behaviour change requires it):
//   UPDATE_APPROVED_PROTECTION_WRITERS_FIXTURE=1 npm run test:db
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import {
  auditLog,
  lot51StringSources,
  semanticTranslationMemory,
  translationSuggestions,
  translations,
  translationVersions,
} from '@/db/schema';
import {
  clearWorkspaceEvaluationScores,
  clearWorkspaceOptionEvaluationScore,
  completeProcessingAiSuggestion,
  createProcessingAiSuggestion,
  createTranslationSuggestion,
  deleteTranslationHistory,
  deleteTranslationSuggestion,
  failProcessingAiSuggestion,
  finalizeWorkspaceOptionEvaluations,
  recordWorkspaceOptionEvaluationScore,
  updateTranslationSuggestion,
} from '@/services/translation-suggestions.service';
import { autosaveWorkspaceString, deleteWorkspaceString, ensureWorkspaceTargetForRowId } from '@/services/workspace.service';
import type { CandidateScore } from '@/types';
import { registerTestDatabaseHooks } from './harness';
import { normalizeJobId, recordQueuedJobs } from './queue-recorder';
import { PROTECTED_STATUSES, SEED_EDITED_AT, SEED_EDITED_BY, seedTranslationStatuses } from './seed-translation-statuses';

registerTestDatabaseHooks();
// The runner sets SKIP_ENV_VALIDATION, so lib/env.ts hands back raw process.env without the schema default; without
// it `score >= undefined` is false and finalize could never recommend a candidate here, unlike on live.
process.env.AUTO_APPROVE_MIN_SCORE_PERCENT ??= '95';

const FIXTURE = 'tests/fixtures/approved-protection-writers.expected.json';
const UPDATE = process.env.UPDATE_APPROVED_PROTECTION_WRITERS_FIXTURE === '1';
const PROTECTED_COLUMNS = ['vietnameseText', 'status', 'lastEditedBy', 'lastEditedAt'] as const;
const EDITOR = 'editor@test';
const WORKER = 'ai-worker@test';

// Protected rows a writer changes on purpose, with the reason. `none`: the outcome is recorded but nothing is held.
type Rule = { keeps: 'none'; reason: string };
const PROTECTED_ROW_RULES: Record<string, Partial<Record<'approved' | 'human_edited', Rule>>> = {
  autosaveWorkspaceString: {
    approved: {
      keeps: 'none',
      reason: 'explicit human edit of that row: new text, status stays approved, last_edited_* name the editor; ' +
        'the old text stays in a version row (W1-12 writes one first when none holds it)',
    },
    human_edited: {
      keeps: 'none',
      reason: 'explicit human edit of that row: new text and last_edited_*, version row written; the old text stays in a ' +
        'version row (W1-12 writes one first when none holds it)',
    },
  },
};

// Recorded outcomes a later wave is expected to change; the fixture diff of that wave is the review item.
// deleteWorkspaceString left this list in W1-11: it now refuses approved and human_edited rows.
const TARGETS: Record<string, string> = {};

type Seeded = Awaited<ReturnType<typeof seedWriterRows>>;
type Row = Seeded['rows'][number];
type Writer = {
  /** Extra seed rows the writer needs; the protected-row snapshot is taken after it. */
  setup?: (seeded: Seeded) => Promise<void>;
  run: (seeded: Seeded) => Promise<unknown>;
};

/**
 * The W0-09a seeds plus one ready AI suggestion and one manual version row per seeded translation. Every row also gets
 * an evaluation time and confidence score, so a writer that resets or overwrites them shows in the fixture.
 */
async function seedWriterRows() {
  const seeded = await seedTranslationStatuses();
  await db.update(translations).set({ evaluatedAt: SEED_EDITED_AT, confidenceScore: 50 });
  const suggestions = await db
    .insert(translationSuggestions)
    .values(seeded.rows.map((row) => ({ translationId: row.id, suggestedText: `Gợi ý ${row.status}`, source: 'ai' as const })))
    .returning();
  const versions = await db
    .insert(translationVersions)
    .values(
      seeded.rows.map((row) => ({
        translationId: row.id,
        version: row.version,
        vietnameseText: row.vietnameseText,
        editedBy: SEED_EDITED_BY,
        createdAt: SEED_EDITED_AT,
      })),
    )
    .returning();
  return {
    ...seeded,
    suggestionOf: new Map(suggestions.map((suggestion) => [suggestion.translationId, suggestion])),
    versionOf: new Map(versions.map((version) => [version.translationId, version])),
    sources: [] as Array<typeof lot51StringSources.$inferSelect>,
  };
}

async function caught(call: () => Promise<unknown>): Promise<unknown> {
  try {
    return (await call()) ?? null;
  } catch (error) {
    return { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }
}

/** Runs the writer once per seeded row; the result is keyed by the row's status. */
function eachRow(write: (row: Row, seeded: Seeded) => Promise<unknown>) {
  return async (seeded: Seeded) => {
    const returns: Record<string, unknown> = {};
    for (const row of seeded.rows) returns[row.status] = await caught(() => write(row, seeded));
    return returns;
  };
}

const suggestionKey = (row: Row, seeded: Seeded) => `suggestion:${seeded.suggestionOf.get(row.id)!.id}`;

/** Scores each seeded suggestion as a safe candidate, so the clear and finalize writers have a score to act on. */
async function scoreSuggestions(seeded: Seeded) {
  for (const row of seeded.rows) {
    const suggestion = seeded.suggestionOf.get(row.id)!;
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
    await db.update(translations).set({ candidateScores: [candidate] }).where(eq(translations.id, row.id));
  }
}

/** One processing AI suggestion per row, owned by WORKER (what createProcessingAiSuggestion leaves for the worker). */
async function seedProcessingSuggestions(seeded: Seeded) {
  const rows = await db
    .insert(translationSuggestions)
    .values(seeded.rows.map((row) => ({
      translationId: row.id,
      suggestedText: 'AI generation in progress...',
      source: 'ai' as const,
      status: 'processing' as const,
      createdBy: WORKER,
    })))
    .returning();
  for (const suggestion of rows) seeded.suggestionOf.set(suggestion.translationId, suggestion);
}

/** One English source row per seeded translation, same instance id and pack: the workspace "source:" row ids. */
async function seedSources(seeded: Seeded, instanceIds: string[]) {
  const sources = await db
    .insert(lot51StringSources)
    .values(instanceIds.map((instanceId, index) => ({
      instanceId,
      instanceIdShort: instanceId.slice(-8),
      value: `Source text ${index + 1}`,
      pack: 'BASE_GAME',
      lang: 'English',
      contentHash: `content-hash-${index + 1}`,
      sourceHash: `source-hash-${index + 1}`,
    })))
    .returning();
  seeded.sources.push(...sources);
}

const WRITERS: Record<string, Writer> = {
  'ensureWorkspaceTargetForRowId update': {
    setup: (seeded) => seedSources(seeded, seeded.rows.map((row) => row.instanceId)),
    run: eachRow((row, seeded) => {
      const source = seeded.sources[seeded.rows.indexOf(row)];
      return ensureWorkspaceTargetForRowId(`source:${source.id}`, { fileId: seeded.file.id, editedBy: EDITOR });
    }),
  },
  'ensureWorkspaceTargetForRowId insert': {
    setup: (seeded) => seedSources(seeded, ['0x00000000000fffff']),
    run: (seeded) =>
      caught(() => ensureWorkspaceTargetForRowId(`source:${seeded.sources[0].id}`, { fileId: seeded.file.id, editedBy: EDITOR })),
  },
  autosaveWorkspaceString: { run: eachRow((row) => autosaveWorkspaceString(row.id, `Bản lưu ${row.status}`, EDITOR)) },
  deleteWorkspaceString: { run: eachRow((row) => deleteWorkspaceString(row.id, EDITOR)) },
  deleteTranslationHistory: {
    run: eachRow((row, seeded) => deleteTranslationHistory({ historyId: seeded.versionOf.get(row.id)!.id, deletedBy: EDITOR })),
  },
  recordWorkspaceOptionEvaluationScore: {
    run: eachRow((row, seeded) =>
      recordWorkspaceOptionEvaluationScore({
        translationId: row.id,
        optionKey: suggestionKey(row, seeded),
        suggestedText: seeded.suggestionOf.get(row.id)!.suggestedText,
        score: 8,
        reasoning: 'recorded score',
        evaluatedAt: SEED_EDITED_AT.toISOString(),
        evaluatedBy: EDITOR,
      })),
  },
  clearWorkspaceOptionEvaluationScore: {
    setup: scoreSuggestions,
    run: eachRow((row, seeded) =>
      clearWorkspaceOptionEvaluationScore({ translationId: row.id, optionKey: suggestionKey(row, seeded), clearedBy: EDITOR })),
  },
  clearWorkspaceEvaluationScores: {
    setup: scoreSuggestions,
    run: eachRow((row) => clearWorkspaceEvaluationScores({ translationId: row.id, clearedBy: EDITOR })),
  },
  finalizeWorkspaceOptionEvaluations: {
    // Without autoApprove; the auto-approve paths are W0-09b's matrix.
    setup: scoreSuggestions,
    run: eachRow((row) => finalizeWorkspaceOptionEvaluations({ translationId: row.id, evaluatedBy: EDITOR })),
  },
  'createTranslationSuggestion ai': {
    run: eachRow((row) =>
      createTranslationSuggestion({ translationId: row.id, suggestedText: `AI mới ${row.status}`, source: 'ai', createdBy: WORKER })),
  },
  'createTranslationSuggestion human': {
    run: eachRow((row) =>
      createTranslationSuggestion({ translationId: row.id, suggestedText: `Nháp ${row.status}`, source: 'human', createdBy: EDITOR })),
  },
  'createTranslationSuggestion human redraft': {
    // The editor's earlier draft on each row: a human create with new text takes the update branch, not the insert.
    setup: async (seeded) => {
      await db.insert(translationSuggestions).values(seeded.rows.map((row) => ({
        translationId: row.id,
        suggestedText: `Nháp cũ ${row.status}`,
        source: 'human' as const,
        createdBy: EDITOR,
      })));
    },
    run: eachRow((row) =>
      createTranslationSuggestion({ translationId: row.id, suggestedText: `Nháp mới ${row.status}`, source: 'human', createdBy: EDITOR })),
  },
  createProcessingAiSuggestion: { run: eachRow((row) => createProcessingAiSuggestion({ translationId: row.id, createdBy: WORKER })) },
  'createProcessingAiSuggestion reuse placeholder': {
    // A failed placeholder of the same worker on each row: the create reuses it instead of inserting.
    setup: async (seeded) => {
      await db.insert(translationSuggestions).values(seeded.rows.map((row) => ({
        translationId: row.id,
        suggestedText: 'AI generation in progress...',
        source: 'ai' as const,
        status: 'failed' as const,
        errorMessage: 'earlier failure',
        createdBy: WORKER,
      })));
    },
    run: eachRow((row) => createProcessingAiSuggestion({ translationId: row.id, createdBy: WORKER })),
  },
  completeProcessingAiSuggestion: {
    setup: seedProcessingSuggestions,
    run: eachRow((row, seeded) =>
      completeProcessingAiSuggestion({
        suggestionId: seeded.suggestionOf.get(row.id)!.id,
        suggestedText: `AI xong ${row.status}`,
        evaluationReason: 'completed in test',
        completedBy: WORKER,
      })),
  },
  failProcessingAiSuggestion: {
    setup: seedProcessingSuggestions,
    run: eachRow((row, seeded) =>
      failProcessingAiSuggestion({ suggestionId: seeded.suggestionOf.get(row.id)!.id, reason: 'failed in test', failedBy: WORKER })),
  },
  updateTranslationSuggestion: {
    run: eachRow((row, seeded) =>
      updateTranslationSuggestion({ suggestionId: seeded.suggestionOf.get(row.id)!.id, suggestedText: `Sửa ${row.status}`, updatedBy: EDITOR })),
  },
  deleteTranslationSuggestion: {
    run: eachRow((row, seeded) => deleteTranslationSuggestion({ suggestionId: seeded.suggestionOf.get(row.id)!.id, deletedBy: EDITOR })),
  },
};

const ISO_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g;
const SEEDED_TIME = SEED_EDITED_AT.toISOString();

// Stable form for the fixture: the seeded time stays, any other time (also inside a text) becomes '<now>', timestamped
// job ids lose the timestamp, seeded ids get names.
function normalize(value: unknown, ids: Map<string, string>): unknown {
  if (value instanceof Date) value = value.toISOString();
  if (typeof value === 'string') {
    if (ids.has(value)) return ids.get(value);
    const text = value.replace(ISO_TIME, (time) => (time === SEEDED_TIME ? time : '<now>'));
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
    semanticTranslationMemory: await db.select().from(semanticTranslationMemory).orderBy(asc(semanticTranslationMemory.id)),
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
assert.equal(FIXTURE, 'tests/fixtures/approved-protection-writers.expected.json');
const fixture = UPDATE ? undefined : JSON.parse(readFileSync('tests/fixtures/approved-protection-writers.expected.json', 'utf8'));
const expected: Record<string, unknown> = fixture?.writers ?? {};
const recorded: Record<string, unknown> = {};

after(() => {
  if (!UPDATE) return;
  // A filtered run would drop the writers that did not run from the fixture.
  const missing = Object.keys(WRITERS).filter((name) => !(name in recorded));
  if (missing.length) throw new Error(`fixture not written, writers not run: ${missing.join(', ')}`);
  const writers = Object.fromEntries(Object.keys(WRITERS).map((name) => [name, recorded[name]]));
  writeFileSync(FIXTURE, `${JSON.stringify({ wave: 'W0-09c', protectedRowRules: PROTECTED_ROW_RULES, targets: TARGETS, writers }, null, 2)}\n`);
});

test('the protected-row rules and targets match the recorded fixture', { skip: UPDATE }, () => {
  assert.deepEqual(fixture?.protectedRowRules, PROTECTED_ROW_RULES);
  assert.deepEqual(fixture?.targets, TARGETS);
  assert.deepEqual(Object.keys(fixture?.writers ?? {}).sort(), Object.keys(WRITERS).sort());
});

for (const [name, writer] of Object.entries(WRITERS)) {
  test(`${name}: protected rows keep their bytes unless a rule names them, and the outcome matches the matrix`, async () => {
    const seeded = await seedWriterRows();
    await writer.setup?.(seeded);
    const ids = new Map([[seeded.project.id, '<project>'], [seeded.file.id, '<file>']]);
    // The seed sequence runs across tests, so instance ids and English texts depend on test order.
    for (const row of seeded.rows) {
      ids.set(row.instanceId, `<instance-${row.status}>`);
      ids.set(row.englishText, `<english-${row.status}>`);
    }
    for (const [index, source] of seeded.sources.entries()) {
      ids.set(source.id, `<source-${index + 1}>`);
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
      semanticTranslationMemory: tables.semanticTranslationMemory,
      auditLog: tables.auditLog,
      queuedJobs: await recordQueuedJobs(),
    };
    // Through JSON, as the fixture is: the option DTOs carry undefined keys that the file cannot hold.
    recorded[name] = JSON.parse(JSON.stringify(normalize(outcome, ids)));

    for (const row of beforeRows.filter((seed) => PROTECTED_STATUSES.includes(seed.status))) {
      const rule = PROTECTED_ROW_RULES[name]?.[row.status as 'approved' | 'human_edited'];
      const now = afterById.get(row.id);
      if (rule) {
        // A rule must still be needed: once a fix stops the change, the rule goes and the full check applies again.
        const changed = changedColumns(row, now);
        assert.ok(
          changed === 'deleted' || PROTECTED_COLUMNS.some((column) => changed.includes(column)),
          `rule for ${name}/${row.status} no longer needed, remove it`,
        );
        continue;
      }
      assert.ok(now, `${name} removed the ${row.status} row`);
      for (const column of PROTECTED_COLUMNS) {
        assert.deepEqual(now[column], row[column], `${name} changed ${column} of the ${row.status} row`);
      }
    }
    if (!UPDATE) assert.deepEqual(recorded[name], expected[name]);
  });
}

// W1-12: the matrix seeds hold each text in a version row, so this case covers the rows that have none.
test('autosaveWorkspaceString keeps a protected text no version row holds before overwriting it', async () => {
  const { rows } = await seedTranslationStatuses();
  const [pending, approved, humanEdited] = ['pending', 'approved', 'human_edited'].map(
    (status) => rows.find((row) => row.status === status)!,
  );
  // The human_edited row's own version slot holds an older text, so its current text goes to the next slot.
  await db.insert(translationVersions).values({
    translationId: humanEdited.id,
    version: humanEdited.version,
    vietnameseText: 'Bản cũ hơn',
    editedBy: SEED_EDITED_BY,
  });

  for (const row of [pending, approved, humanEdited]) await autosaveWorkspaceString(row.id, `Bản lưu ${row.status}`, EDITOR);
  // The approved row's text is now held by a version row, so a second autosave keeps nothing extra.
  const second = await autosaveWorkspaceString(approved.id, 'Bản lưu lần hai', EDITOR);

  const versionsOf = async (row: Row) =>
    (await db.select().from(translationVersions).where(eq(translationVersions.translationId, row.id)).orderBy(asc(translationVersions.version)))
      .map((version) => [version.version, version.vietnameseText, version.editSource, version.editedBy]);
  assert.deepEqual(await versionsOf(approved), [
    [1, 'Bản dịch approved', 'pre_autosave', SEED_EDITED_BY],
    [2, 'Bản lưu approved', 'autosave', EDITOR],
    [3, 'Bản lưu lần hai', 'autosave', EDITOR],
  ]);
  assert.equal(second.version, 3);
  assert.deepEqual(await versionsOf(humanEdited), [
    [1, 'Bản cũ hơn', 'manual', SEED_EDITED_BY],
    [2, 'Bản dịch human_edited', 'pre_autosave', SEED_EDITED_BY],
    [3, 'Bản lưu human_edited', 'autosave', EDITOR],
  ]);
  const [humanEditedNow] = await db.select().from(translations).where(eq(translations.id, humanEdited.id));
  assert.equal(humanEditedNow.version, 3);
  // Unprotected text is not kept, as before.
  assert.deepEqual(await versionsOf(pending), [[2, 'Bản lưu pending', 'autosave', EDITOR]]);

  // A same-text autosave of an unkept text writes one row: the autosave row already holds that text.
  const sameText = (await seedTranslationStatuses()).rows.find((row) => row.status === 'approved')!;
  await autosaveWorkspaceString(sameText.id, sameText.vietnameseText!, EDITOR);
  assert.deepEqual(await versionsOf(sameText), [[2, 'Bản dịch approved', 'autosave', EDITOR]]);
});
