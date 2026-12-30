// Actor characterization (W8-13a): who the workspace, translation, memory, glossary and project routes record for a
// write. Each case calls the route handlers on seeded rows and records the answers, the rows they leave and the queued
// jobs in tests/fixtures/request-actor-routes.expected.json. Every request sends a forged `x-editor-id`: the fixture must
// name the signed-in admin, or `mcp:<label>` for Basic auth (lib/request-actor.ts), never the bare header.
// Regenerate the fixture (only when a reviewed behaviour change requires it):
//   UPDATE_REQUEST_ACTOR_FIXTURE=1 npm run test:db
import { REPLAY_MODEL } from './eval-replay-env';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { after, test } from 'node:test';
import { asc, eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { db } from '@/db';
import {
  auditLog,
  glossary,
  lot51StringSources,
  semanticTranslationMemory,
  translationLintDismissals,
  translationSuggestions,
  translations,
  translationVersions,
} from '@/db/schema';
import { POST as createGlossaryTerm } from '@/app/api/glossary/route';
import { DELETE as bulkDeleteMemory } from '@/app/api/memory/bulk/route';
import { PUT as updateProject } from '@/app/api/projects/[projectId]/route';
import { POST as saveTranslation } from '@/app/api/translations/route';
import { POST as batchTranslate } from '@/app/api/workspace/batch-translate/route';
import { POST as evaluate } from '@/app/api/workspace/evaluate/route';
import { POST as evaluateSingle } from '@/app/api/workspace/evaluate-single/route';
import { DELETE as clearScores } from '@/app/api/workspace/evaluation-scores/route';
import { POST as bulkClearScores } from '@/app/api/workspace/evaluation-scores/bulk-clear/route';
import { POST as startFullTranslate } from '@/app/api/workspace/full-translate/route';
import { POST as stopFullTranslate } from '@/app/api/workspace/full-translate/stop/route';
import { DELETE as deleteMemory } from '@/app/api/workspace/memory/[id]/route';
import { DELETE as deleteString, GET as getString, PATCH as autosaveString } from '@/app/api/workspace/strings/[id]/route';
import { POST as approveString } from '@/app/api/workspace/strings/[id]/approve/route';
import { POST as generateSuggestion } from '@/app/api/workspace/strings/[id]/generate-ai-suggestion/route';
import { POST as dismissLint } from '@/app/api/workspace/strings/[id]/lint-dismissals/route';
import { POST as createSuggestion } from '@/app/api/workspace/strings/[id]/suggestions/route';
import { POST as unapproveString } from '@/app/api/workspace/strings/[id]/unapprove/route';
import { POST as bulkApprove } from '@/app/api/workspace/strings/bulk-approve/route';
import { POST as revertBulkApprove } from '@/app/api/workspace/strings/bulk-approve/revert/route';
import { POST as confirmBulkDelete } from '@/app/api/workspace/strings/bulk-delete/confirmation/route';
import { POST as bulkDelete } from '@/app/api/workspace/strings/bulk-delete/route';
import { POST as bulkUnapprove } from '@/app/api/workspace/strings/bulk-unapprove/route';
import { DELETE as deleteSuggestion, PATCH as updateSuggestion } from '@/app/api/workspace/suggestions/[id]/route';
import { EMBEDDING_VECTOR_DIMENSIONS } from '@/lib/embedding-config';
import { clearStopRequest, readStopRequest, statePath, writeRunState } from '@/services/full-translate/run-state';
import type { CandidateScore } from '@/types';
import { signedInHeaders } from '../_lib/signed-in';
import { registerTestDatabaseHooks } from './harness';
import { normalizeJobId, recordQueuedJobs } from './queue-recorder';
import { seedProject, spend } from './seed';
import { PROTECTED_STATUSES, SEED_EDITED_AT, seedTranslationStatuses } from './seed-translation-statuses';

registerTestDatabaseHooks();

// The live app runs with NODE_ENV=production; error bodies differ in any other mode.
(process.env as Record<string, string>).NODE_ENV = 'production';

const FIXTURE = 'tests/fixtures/request-actor-routes.expected.json';
const UPDATE = process.env.UPDATE_REQUEST_ACTOR_FIXTURE === '1';
const FORGED = 'forged@test';

type Row = typeof translations.$inferSelect;
type Handler<P> = (request: NextRequest, context: { params: Promise<P> }) => Promise<Response>;

async function call<P>(handler: Handler<P>, body?: unknown, params?: P, auth?: { authorization: string }) {
  const request = new NextRequest('http://localhost/api/test', {
    method: 'POST', // the handlers do not read it; a GET request could not carry a body
    headers: { 'content-type': 'application/json', 'x-editor-id': FORGED, ...(auth ?? (await signedInHeaders())) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const response = await handler(request, { params: Promise.resolve(params as P) });
  return { status: response.status, body: await response.json() };
}

/** Calls on every seeded row, answers by status. */
async function perStatus(run: (row: Row) => Promise<unknown>) {
  const { rows } = await seedTranslationStatuses();
  const answers: Record<string, unknown> = {};
  for (const row of rows) answers[row.status] = await run(row);
  return answers;
}

const byId = <P extends { id: string }>(handler: Handler<P>, body?: unknown) =>
  (row: { id: number }) => call(handler, body, { id: String(row.id) } as P);

/** A human suggestion with a score on its row. */
async function addSuggestion(row: Row, overrides: Partial<typeof translationSuggestions.$inferInsert> = {}) {
  spend(1);
  const [suggestion] = await db
    .insert(translationSuggestions)
    .values({ translationId: row.id, suggestedText: `Gợi ý ${row.status}`, source: 'human', ...overrides })
    .returning();
  const [current] = await db.select({ scores: translations.candidateScores }).from(translations).where(eq(translations.id, row.id));
  const scores: CandidateScore[] = [...(current.scores ?? []), {
    id: `SUG-${suggestion.id}`, text: suggestion.suggestedText, score: 8, scorePercent: 80, absoluteScore: 80, reasoning: 'seeded score', rank: 1,
    languageStatus: 'vietnamese', formatStatus: 'pass', riskFlags: [],
  }];
  await db.update(translations).set({ candidateScores: scores }).where(eq(translations.id, row.id));
  return suggestion;
}

async function addMemory(rows: Row[], sourceScopeKey: string) {
  spend(rows.length);
  return db
    .insert(semanticTranslationMemory)
    .values(rows.map(({ id, instanceId, englishText, vietnameseText, projectId }) => ({
      translationId: id, instanceId, englishText, vietnameseText, projectId, sourceScopeKey, embeddingModel: 'stub-embed', sourceHash: `hash-${id}`,
    })))
    .returning();
}

const stubModelFetch = (async (input: string | URL | Request) => {
  const { pathname } = new URL(input instanceof Request ? input.url : String(input));
  if (pathname === '/api/tags') return Response.json({ models: [{ name: REPLAY_MODEL }] });
  if (pathname !== '/api/chat') throw new Error('stub: service is down');
  const rubric = Object.fromEntries(['meaningAccuracy', 'vietnameseNaturalness', 'terminologyConsistency', 'simsTone', 'formatIntegrity', 'contextFit'].map((key) => [key, 70]));
  return Response.json({ message: { content: JSON.stringify({ score: 70, rubric, reasoning: 'Stubbed score' }) } });
}) as typeof fetch;

/** What the full-translate preflight asks for: both models installed, the chat model loaded, an embedding. */
const readyModelFetch = (async (input: string | URL | Request) => {
  const { pathname } = new URL(input instanceof Request ? input.url : String(input));
  if (pathname === '/api/tags' || pathname === '/api/ps') {
    return Response.json({ models: [{ name: REPLAY_MODEL }, { name: process.env.OLLAMA_EMBED_MODEL }] });
  }
  if (pathname === '/api/embed') return Response.json({ embeddings: [Array(EMBEDDING_VECTOR_DIMENSIONS).fill(0.1)] });
  return stubModelFetch(input);
}) as typeof fetch;

const CASES: Record<string, () => Promise<unknown>> = {
  'PATCH /api/workspace/strings/[id]': () => perStatus(byId(autosaveString, { vietnameseText: 'Bản tự lưu' })),
  'DELETE /api/workspace/strings/[id]': () => perStatus(byId(deleteString)),
  'POST /api/translations': async () => {
    const { project, file } = await seedTranslationStatuses(['approved']);
    spend(1);
    const [source] = await db
      .insert(lot51StringSources)
      .values({
        instanceId: '0x00000000AB12CD34', instanceIdShort: 'AB12CD34', value: 'Source without a row', pack: 'BASE_GAME', lang: 'English',
        contentHash: 'hash-actor', sourceHash: 'source-actor',
      })
      .returning();
    const save = (translatedText: string) =>
      call(saveTranslation, { sourceId: source.id, translatedText, projectId: project.id, fileId: file.id });
    return { 'new row': await save('Bản lưu một'), 'existing row': await save('Bản lưu hai') };
  },
  'POST /api/workspace/strings/[id]/approve': () => perStatus(byId(approveString)),
  'POST /api/workspace/strings/[id]/unapprove': () => perStatus(byId(unapproveString)),
  'POST /api/workspace/strings/bulk-approve, then its revert': async () => {
    const { rows } = await seedTranslationStatuses();
    const approve = await call(bulkApprove, { ids: rows.map((row) => row.id) });
    const entries = (await db.select().from(translations).orderBy(asc(translations.id)))
      .map((row, index) => ({ id: row.id, previousStatus: rows[index].status, approvedVersion: row.version }))
      .filter((entry) => entry.previousStatus !== 'approved');
    return { approve, revert: await call(revertBulkApprove, { entries }) };
  },
  'POST /api/workspace/strings/bulk-unapprove': async () => {
    const { rows } = await seedTranslationStatuses();
    return call(bulkUnapprove, { ids: rows.map((row) => row.id) });
  },
  'POST /api/workspace/strings/bulk-delete by id': async () => {
    const { rows } = await seedTranslationStatuses();
    return {
      all: await call(bulkDelete, { ids: rows.map((row) => row.id) }),
      unprotected: await call(bulkDelete, { ids: rows.filter((row) => !PROTECTED_STATUSES.includes(row.status)).map((row) => row.id) }),
    };
  },
  'POST /api/workspace/strings/bulk-delete by filter': async () => {
    const { file } = await seedTranslationStatuses();
    const scope = { scope: 'all', filters: { fileId: file.id } };
    const confirmation = await call(confirmBulkDelete, scope);
    const { confirmationToken } = confirmation.body.data;
    return {
      'no token': await call(bulkDelete, scope),
      confirmation,
      'token of another scope': await call(bulkDelete, { ...scope, includeApproved: true, confirmationToken }),
      confirmed: await call(bulkDelete, { ...scope, confirmationToken }),
    };
  },
  'POST /api/workspace/strings/[id]/suggestions, then GET the string': () => perStatus(async (row) => ({
    create: await byId(createSuggestion, { suggestedText: 'Bản nháp của tôi', source: 'human' })(row),
    // The human draft of a row is the one of the calling actor.
    humanDraftText: (await byId(getString)(row)).body.data.humanDraftText,
  })),
  'POST /api/workspace/strings/[id]/suggestions with Basic auth, then with a session': async () => {
    const { rows: [row] } = await seedTranslationStatuses(['pending']);
    const params = { id: String(row.id) };
    const authorization = `Basic ${btoa(`admin:${process.env.ADMIN_PASSWORD}`)}`;
    return {
      mcp: await call(createSuggestion, { suggestedText: 'Bản nháp MCP', source: 'human' }, params, { authorization }),
      session: await call(createSuggestion, { suggestedText: 'Bản nháp của tôi', source: 'human' }, params),
    };
  },
  'POST /api/workspace/strings/[id]/generate-ai-suggestion': () => perStatus(byId(generateSuggestion)),
  'POST /api/workspace/strings/[id]/lint-dismissals': async () => {
    const { rows: [row] } = await seedTranslationStatuses(['approved']);
    // Fixed texts: the stored hash covers both.
    const englishText = 'Two spaces';
    const targetText = 'Hai  dấu cách';
    await db.update(translations).set({ englishText, vietnameseText: targetText }).where(eq(translations.id, row.id));
    return byId(dismissLint, { code: 'double_space', sourceText: englishText, targetText })(row);
  },
  'PATCH /api/workspace/suggestions/[id]': () => perStatus(async (row) =>
    byId(updateSuggestion, { suggestedText: 'Gợi ý đã sửa' })(await addSuggestion(row))),
  'DELETE /api/workspace/suggestions/[id]': () => perStatus(async (row) => byId(deleteSuggestion)(await addSuggestion(row))),
  'DELETE /api/workspace/evaluation-scores': () => perStatus(async (row) => {
    const suggestion = await addSuggestion(row);
    await addSuggestion(row, { suggestedText: 'Gợi ý khác', source: 'ai' });
    return {
      'one option': await call(clearScores, { translationId: row.id, optionKey: `suggestion:${suggestion.id}` }),
      'all options': await call(clearScores, { translationId: row.id }),
    };
  }),
  'POST /api/workspace/evaluation-scores/bulk-clear': async () => {
    const { rows } = await seedTranslationStatuses();
    for (const row of rows) await addSuggestion(row);
    return call(bulkClearScores, { translationIds: rows.map((row) => row.id) });
  },
  'POST /api/workspace/evaluate': async () => {
    const { rows, file } = await seedTranslationStatuses();
    for (const row of rows) await addSuggestion(row);
    const options = { chunkSize: 10, evaluationMode: 'quality' };
    return {
      ids: await call(evaluate, { ...options, translationIds: rows.map((row) => row.id) }),
      filter: await call(evaluate, { ...options, selection: { mode: 'filter', filters: { fileId: file.id } } }),
    };
  },
  // The model answers from a stub; only the stored score is kept, the rest of the answer describes the dead services.
  'POST /api/workspace/evaluate-single': async () => {
    const { rows: [row] } = await seedTranslationStatuses(['approved']);
    const suggestion = await addSuggestion(row);
    const { fetch } = globalThis;
    globalThis.fetch = stubModelFetch;
    try {
      const { status, body } = await call(evaluateSingle, {
        projectId: row.projectId, englishText: row.englishText, vietnameseText: suggestion.suggestedText, translationId: row.id, suggestionId: suggestion.id,
      });
      return { status, scorePercent: body.data?.suggestion?.scorePercent };
    } finally {
      globalThis.fetch = fetch;
    }
  },
  'POST /api/workspace/batch-translate by filter': async () => {
    const { file } = await seedTranslationStatuses(['pending']);
    return call(batchTranslate, { chunkSize: 10, selection: { mode: 'filter', filters: { fileId: file.id } } });
  },
  'POST /api/workspace/full-translate/stop, then /api/workspace/full-translate': async () => {
    const runId = 'request-actor-routes-test';
    const { fetch } = globalThis;
    globalThis.fetch = readyModelFetch;
    try {
      await writeRunState({ runId });
      const stopped = (await call(stopFullTranslate, { runId })).body.data.stopRequest;
      const resume = { runId, clearStop: true };
      const { status: withoutActor } = await call(startFullTranslate, resume, undefined, { authorization: '' });
      const kept = await readStopRequest(runId);
      const { status: signedIn } = await call(startFullTranslate, resume);
      return { stopped, withoutActor, kept, signedIn, cleared: await readStopRequest(runId) };
    } finally {
      globalThis.fetch = fetch;
      await clearStopRequest(runId);
      await rm(statePath(runId), { force: true });
    }
  },
  'DELETE /api/workspace/memory/[id] and /api/memory/bulk': async () => {
    const { rows } = await seedTranslationStatuses();
    const [one, two] = await addMemory(rows.slice(0, 2), 'BASE_GAME');
    await addMemory(rows.slice(2, 3), 'E2E_ACTOR');
    await addMemory(rows.slice(3), 'BASE_GAME');
    return {
      one: await byId(deleteMemory)(one),
      ids: await call(bulkDeleteMemory, { memoryIds: [two.id] }),
      'test scope': await call(bulkDeleteMemory, { testScopePrefix: 'E2E_', confirmation: 'DELETE_E2E_MEMORY' }),
    };
  },
  'POST /api/glossary': () => call(createGlossaryTerm, { englishTerm: 'Llama', vietnameseTerm: 'Lạc đà' }),
  'PUT /api/projects/[projectId]': async () => {
    const project = await seedProject({ kind: 'mod' });
    return call(updateProject, { name: 'Renamed', key: 'renamed' }, { projectId: project.id });
  },
};

// Stable form for the fixture: the seeded time stays, any other time becomes '<now>'; generated ids and the
// sequence-dependent seed values lose their number (rows are told apart by their own id).
const STABLE: Array<[RegExp, string]> = [
  [/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>'],
  [/(workspace-bulk-ai-[a-z_-]+)-[0-9a-z]{8,9}-[0-9a-z]{1,6}$/, '$1-*'],
  [/0x0{10}[0-9a-f]{6}/g, '<instance>'],
  [/^\d{13}(\.\d+)-[\w-]{43}\.[\w-]{43}$/, '<expiry>$1.<signature>'],
  [/(English text|Test project|Test file|test-project-|test-file-) ?\d+/g, '$1 <n>'],
];
function normalize(value: unknown): unknown {
  if (value instanceof Date) value = value.toISOString();
  if (typeof value === 'string') {
    const text = value.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, (time) => (time === SEED_EDITED_AT.toISOString() ? time : '<now>'));
    return normalizeJobId(STABLE.reduce((result, [pattern, name]) => result.replace(pattern, name), text));
  }
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalize(item)]));
  return value;
}

// The read keeps a path literal for the text-assert ratchet; this keeps it on the same file as the write.
assert.equal(FIXTURE, 'tests/fixtures/request-actor-routes.expected.json');
const expected: Record<string, unknown> = UPDATE
  ? {}
  : JSON.parse(readFileSync('tests/fixtures/request-actor-routes.expected.json', 'utf8')).cases;
const recorded: Record<string, unknown> = {};

after(() => {
  if (!UPDATE) return;
  const missing = Object.keys(CASES).filter((name) => !(name in recorded));
  if (missing.length) throw new Error(`fixture not written, cases not run: ${missing.join(', ')}`);
  writeFileSync(FIXTURE, `${JSON.stringify({ wave: 'W8-13a', cases: recorded }, null, 2)}\n`);
});

test('the fixture covers exactly these cases', { skip: UPDATE }, () => {
  assert.deepEqual(Object.keys(expected).sort(), Object.keys(CASES).sort());
});

for (const [name, run] of Object.entries(CASES)) {
  test(`${name}: answers, rows and jobs match the fixture`, async () => {
    const answers = await run();
    const rows = {
      translations: (await db.select().from(translations).orderBy(asc(translations.id)))
        .map(({ id, status, version, vietnameseText, lastEditedBy, lastEditedAt, candidateScores }) =>
          ({ id, status, version, vietnameseText, lastEditedBy, lastEditedAt, scored: candidateScores?.map((score) => score.id) })),
      translationVersions: await db.select().from(translationVersions).orderBy(asc(translationVersions.id)),
      translationSuggestions: await db.select().from(translationSuggestions).orderBy(asc(translationSuggestions.id)),
      semanticTranslationMemory: (await db.select().from(semanticTranslationMemory).orderBy(asc(semanticTranslationMemory.id))).map((row) => row.id),
      translationLintDismissals: await db.select().from(translationLintDismissals),
      glossary: (await db.select().from(glossary)).map(({ englishTerm, createdBy }) => ({ englishTerm, createdBy })),
      auditLog: await db.select().from(auditLog).orderBy(asc(auditLog.id)),
      queuedJobs: await recordQueuedJobs(),
    };
    // Through JSON, as the fixture is.
    recorded[name] = JSON.parse(JSON.stringify(normalize({ answers, ...rows })));
    if (!UPDATE) assert.deepEqual(recorded[name], expected[name]);
  });
}
