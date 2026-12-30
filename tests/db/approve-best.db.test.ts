// Approve-best characterization (W3-11): bulkApproveHighestScoredTranslations (POST
// /api/workspace/strings/bulk-approve-best) writes translations, translation_versions and translation_suggestions only
// through approveTranslationSuggestion and autoApproveWorkspaceOption (services/suggestions/scores.service.ts), so the
// direct-writer scan cannot see it. Each case calls the route handler once on seeded rows and records today's outcome
// (response, rows) in tests/fixtures/approve-best.expected.json: approved rows are skipped, human_edited rows too unless
// the request sets forceApprove (W8-11). autoApproveWorkspaceOption is reached here
// only on the history branch with the trusted_rag_evidence policy; its other callers (finalizeWorkspaceOptionEvaluations:
// a non-history option, the bootstrap policy) are pinned by tests/db/approved-protection-approval.db.test.ts.
// Regenerate the fixture (only when a reviewed behaviour change requires it):
//   UPDATE_APPROVE_BEST_FIXTURE=1 npm run test:db
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { asc, eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { db } from '@/db';
import { shouldDeferUnchangedPetBreedAutoApproval } from '@/lib/automation-approval-guards';
import { auditLog, translationSuggestions, translations, translationVersions } from '@/db/schema';
import { bulkApproveHighestScoredTranslations } from '@/services/suggestions/bulk-approve.service';
import { TRANSLATION_STATUSES, type CandidateScore } from '@/types';
import { POST as bulkApproveBest } from '../../app/api/workspace/strings/bulk-approve-best/route';
import { signedInHeaders } from '../_lib/signed-in';
import { registerTestDatabaseHooks } from './harness';
import { normalizeJobId, recordQueuedJobs } from './queue-recorder';
import { seedProject, seedProjectFile, seedTranslations } from './seed';
import { SEED_EDITED_AT, seedTranslationStatuses } from './seed-translation-statuses';

registerTestDatabaseHooks();

const FIXTURE = 'tests/fixtures/approve-best.expected.json';
const UPDATE = process.env.UPDATE_APPROVE_BEST_FIXTURE === '1';
const EDITOR = 'approve-best@test';
const HISTORY_AT = new Date('2026-02-03T04:05:06.000Z');

type Row = typeof translations.$inferSelect;
// Seeded rows by label (the case's own name for each row); `ids` is the request body, in order.
type Seeded = { rows: Record<string, Row>; ids: number[]; forceApprove?: true };

function score(id: string, text: string, overrides: Partial<CandidateScore> = {}): CandidateScore {
  return {
    id, text, score: 10, scorePercent: 100, absoluteScore: 100, reasoning: 'seeded score', rank: 1,
    languageStatus: 'vietnamese', formatStatus: 'pass', riskFlags: [], autoApproveEligible: true, ...overrides,
  };
}

const setScores = (row: Row, scores: CandidateScore[] | null) =>
  db.update(translations).set({ candidateScores: scores }).where(eq(translations.id, row.id));

async function addSuggestion(row: Row, text: string) {
  const [suggestion] = await db
    .insert(translationSuggestions)
    .values({ translationId: row.id, suggestedText: text, source: 'ai' })
    .returning();
  return suggestion;
}

// One row per translation status, labelled by status.
async function statusRows(): Promise<Record<string, Row>> {
  const { rows } = await seedTranslationStatuses(TRANSLATION_STATUSES);
  return Object.fromEntries(rows.map((row) => [row.status, row]));
}

// Rank 1 points at a ready suggestion: the approveTranslationSuggestion path.
async function suggestionPerStatus(): Promise<Seeded> {
  const rows = await statusRows();
  for (const [label, row] of Object.entries(rows)) {
    const suggestion = await addSuggestion(row, `Gợi ý ${label}`);
    await setScores(row, [score(`SUG-${suggestion.id}`, suggestion.suggestedText)]);
  }
  return { rows, ids: Object.values(rows).map((row) => row.id) };
}

// Rank 1 points at a history option (a version row): the autoApproveWorkspaceOption path, which materializes it as a
// `tm` suggestion and approves that.
async function historyPerStatus(): Promise<Seeded> {
  const rows = await statusRows();
  for (const [label, row] of Object.entries(rows)) {
    const [version] = await db
      .insert(translationVersions)
      .values({ translationId: row.id, version: row.version, vietnameseText: `Lịch sử ${label}`, editedBy: 'history-editor', createdAt: HISTORY_AT })
      .returning();
    await setScores(row, [score(`HIST-${version.id}`, version.vietnameseText)]);
  }
  return { rows, ids: Object.values(rows).map((row) => row.id) };
}

// The requested row is pending, so the pre-check passes; the approval would write the approved owner row, and the status
// check in the UPDATE stops it, as it does for a row that is approved after the pre-check.
async function suggestionOfApprovedRow(): Promise<Seeded> {
  const { rows: [requested, approved] } = await seedTranslationStatuses(['pending', 'approved']);
  const borrowed = await addSuggestion(approved, 'Gợi ý của dòng đã duyệt');
  await setScores(requested, [score(`SUG-${borrowed.id}`, borrowed.suggestedText)]);
  return { rows: { requested, approved }, ids: [requested.id] };
}

const CASES: Record<string, () => Promise<Seeded>> = {
  'suggestion per status': suggestionPerStatus,
  'history per status': historyPerStatus,
  'suggestion per status, forceApprove': async () => ({ ...(await suggestionPerStatus()), forceApprove: true }),
  'history per status, forceApprove': async () => ({ ...(await historyPerStatus()), forceApprove: true }),
  'suggestion of an approved row': suggestionOfApprovedRow,
  'suggestion of an approved row, forceApprove': async () => ({ ...(await suggestionOfApprovedRow()), forceApprove: true }),
  // Every skip branch, one pending row each, plus request ids that never reach a row. 'suggestion of another row' is
  // not a skip: its rank 1 names a ready suggestion of 'suggestion owner' (not requested), and today that approves the
  // owner row while approvedIds reports the requested id.
  'skip cases': async () => {
    const project = await seedProject();
    const file = await seedProjectFile(project.id);
    const labels = ['no scores', 'rank 1 not eligible', 'pet breed deferral', 'unparsable option id', 'history option not listed', 'suggestion missing', 'suggestion of another row', 'suggestion owner'];
    const seeded = await seedTranslations(labels.map((label) => ({
      projectId: file.projectId, fileId: file.id, status: 'pending' as const, vietnameseText: `Bản dịch ${label}`,
      ...(label === 'pet breed deferral' ? { englishText: 'Golden Retriever' } : {}),
    })));
    const rows = Object.fromEntries(labels.map((label, index) => [label, seeded[index]]));
    // Only rank 1 counts: an eligible rank 2 is never approved.
    const notEligible = await addSuggestion(rows['rank 1 not eligible'], 'Gợi ý không đủ điều kiện');
    const eligibleRank2 = await addSuggestion(rows['rank 1 not eligible'], 'Gợi ý hạng 2');
    await setScores(rows['rank 1 not eligible'], [
      score(`SUG-${notEligible.id}`, notEligible.suggestedText, { autoApproveEligible: false }),
      score(`SUG-${eligibleRank2.id}`, eligibleRank2.suggestedText, { rank: 2, scorePercent: 90, absoluteScore: 90 }),
    ]);
    // The unchanged English label wins rank 1, but a scored Chó/Mèo alternative exists: approval is deferred.
    const unchanged = await addSuggestion(rows['pet breed deferral'], 'Golden Retriever');
    const petScores = [
      score(`SUG-${unchanged.id}`, 'Golden Retriever'),
      score('SUG-999001', 'Chó Golden Retriever', { rank: 2, scorePercent: 90, absoluteScore: 90, autoApproveEligible: false }),
    ];
    // The row is skipped by the deferral itself, not by a later branch.
    assert.equal(shouldDeferUnchangedPetBreedAutoApproval({ sourceText: 'Golden Retriever', bestCandidate: petScores[0], candidateScores: petScores }), true);
    await setScores(rows['pet breed deferral'], petScores);
    await setScores(rows['unparsable option id'], [score('option-1', 'Gợi ý mã lạ')]);
    await setScores(rows['history option not listed'], [score('HIST-999002', 'Lịch sử không có')]);
    await setScores(rows['suggestion missing'], [score('SUG-999003', 'Gợi ý đã xóa')]);
    const borrowed = await addSuggestion(rows['suggestion owner'], 'Gợi ý của dòng khác');
    await setScores(rows['suggestion of another row'], [score(`SUG-${borrowed.id}`, borrowed.suggestedText)]);
    const ids = labels.filter((label) => label !== 'suggestion owner').map((label) => rows[label].id);
    return { rows, ids: [...ids, ids[0], 999004] };
  },
  // The route refuses a non-positive id before the service runs.
  'invalid id refused': async () => ({ rows: {}, ids: [0] }),
};

const ISO_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g;
const FIXED_TIMES = new Set([SEED_EDITED_AT.toISOString(), HISTORY_AT.toISOString()]);

// Stable form for the fixture: seeded times stay, any other time becomes '<now>', timestamped job ids lose the
// timestamp, sequence-dependent seed values (ids, instance ids, English texts) get names.
function normalize(value: unknown, names: Map<string, string>): unknown {
  if (value instanceof Date) value = value.toISOString();
  if (typeof value === 'string') {
    if (names.has(value)) return names.get(value);
    const text = value.replace(ISO_TIME, (time) => (FIXED_TIMES.has(time) ? time : '<now>'));
    return text.startsWith('semantic-') ? normalizeJobId(text) : text;
  }
  if (Array.isArray(value)) return value.map((item) => normalize(item, names));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalize(item, names)]));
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

// The read keeps a path literal for the text-assert ratchet; this keeps it on the same file as the write.
assert.equal(FIXTURE, 'tests/fixtures/approve-best.expected.json');
const fixture = UPDATE ? undefined : JSON.parse(readFileSync('tests/fixtures/approve-best.expected.json', 'utf8'));
const recorded: Record<string, unknown> = {};

after(() => {
  if (!UPDATE) return;
  const missing = Object.keys(CASES).filter((name) => !(name in recorded));
  if (missing.length) throw new Error(`fixture not written, cases not run: ${missing.join(', ')}`);
  writeFileSync(FIXTURE, `${JSON.stringify({ wave: 'W3-11', cases: recorded }, null, 2)}\n`);
});

test('bulkApproveHighestScoredTranslations drops ids that are not positive integers before any read', async () => {
  // The route schema refuses these first; the service filter is reached only by a direct caller.
  assert.deepEqual(await bulkApproveHighestScoredTranslations([0, -1, 1.5, Number.NaN], EDITOR), {
    requestedCount: 0, approvedCount: 0, skippedCount: 0, approvedIds: [], updated: [],
  });
});

test('the fixture covers exactly these cases', { skip: UPDATE }, () => {
  assert.deepEqual(Object.keys(fixture?.cases ?? {}).sort(), Object.keys(CASES).sort());
});

for (const [name, seed] of Object.entries(CASES)) {
  test(`POST /api/workspace/strings/bulk-approve-best (bulkApproveHighestScoredTranslations), ${name}: outcome matches the fixture`, async () => {
    const { rows, ids, forceApprove } = await seed();
    const names = new Map<string, string>();
    for (const [label, row] of Object.entries(rows)) {
      names.set(row.instanceId, `<instance ${label}>`);
      if (row.englishText.startsWith('English text ')) names.set(row.englishText, `<english ${label}>`);
      if (row.projectId) names.set(row.projectId, '<project>');
      if (row.fileId) names.set(row.fileId, '<file>');
    }
    const before = (await readTables()).translations;

    const response = await bulkApproveBest(new NextRequest('http://localhost/api/workspace/strings/bulk-approve-best', {
      method: 'POST', headers: { ...(await signedInHeaders()), 'x-editor-id': EDITOR }, body: JSON.stringify({ ids, forceApprove }),
    }));
    const returns = { status: response.status, body: await response.json() };

    const tables = await readTables();
    const label = new Map(Object.entries(rows).map(([key, row]) => [row.id, key]));
    const outcome = {
      request: ids,
      returns,
      // Per row: the columns the call changed, with their new values.
      translations: Object.fromEntries(before.map((row) => {
        const now = tables.translations.find((item) => item.id === row.id)!;
        const changed = (Object.keys(now) as Array<keyof Row>).filter((key) => JSON.stringify(row[key]) !== JSON.stringify(now[key]));
        return [label.get(row.id) ?? String(row.id), Object.fromEntries(changed.sort().map((key) => [key, now[key]]))];
      })),
      translationVersions: tables.translationVersions,
      translationSuggestions: tables.translationSuggestions,
      auditLog: tables.auditLog,
      queuedJobs: await recordQueuedJobs(),
    };
    // Today's guarantee: the approved row is skipped outright. Checked before recording, so UPDATE mode never writes a
    // fixture that breaks it (after() refuses when a case is missing).
    const approved = rows.approved;
    if (approved) assert.deepEqual(tables.translations.find((row) => row.id === approved.id), before.find((row) => row.id === approved.id));
    recorded[name] = normalize(outcome, names);
    if (!UPDATE) assert.deepEqual(recorded[name], fixture.cases[name]);
  });
}
