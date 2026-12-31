// Refine from judge feedback (W11-05b3): the route, the real AI generation worker and a stubbed `/api/chat`. The
// `translations` row and its versions stay byte for byte, whatever the status of the row.
import { REPLAY_MODEL } from './eval-replay-env';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { and, eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { POST } from '@/app/api/workspace/strings/[id]/refine-suggestion/route';
import { db } from '@/db';
import { auditLog, translationSuggestions, translationVersions } from '@/db/schema';
import {
  createProcessingAiSuggestion,
  listWorkspaceOptions,
  recordWorkspaceOptionEvaluationScore,
  updateTranslationSuggestion,
} from '@/services/translation-suggestions.service';
import type { MqmError, TranslationStatus } from '@/types';
import { workspaceAiGenerationWorker } from '@/workers/workspace-ai-generation.worker';
import { signedInHeaders } from '../_lib/signed-in';
import { nextJobEnd, readRow, withStubbedChat } from './ai-generation-job';
import { registerTestDatabaseHooks } from './harness';
import { SEEDED_STATUSES, seedTranslationStatuses } from './seed-translation-statuses';

// Before the harness closes the shared Redis connection; forced for the reason given in batch-translate-worker.db.test.ts.
after(() => workspaceAiGenerationWorker.close(true));
registerTestDatabaseHooks();

const ORIGINAL = 'Bản dịch "dở"';
const REFINED = 'Bản dịch đã sửa';
const ERRORS: MqmError[] = [{ category: 'accuracy', severity: 'critical', span: '"dở"' }];

/** One row per status, each with a version and a suggestion whose score has the error list `errors`. */
async function seedScored(statuses: readonly TranslationStatus[], errors: MqmError[] | null = ERRORS) {
  const { rows } = await seedTranslationStatuses(statuses);
  return Promise.all(rows.map(async ({ id, status, englishText, vietnameseText }) => {
    await db.insert(translationVersions).values({
      translationId: id, version: 1, vietnameseText: vietnameseText!, editedBy: 'seed-editor', editSource: 'manual',
    });
    const [suggestion] = await db.insert(translationSuggestions)
      .values({ translationId: id, suggestedText: ORIGINAL, source: 'ai' }).returning();
    await recordWorkspaceOptionEvaluationScore({
      translationId: id, optionKey: `suggestion:${suggestion.id}`, suggestedText: ORIGINAL, score: 6, reasoning: 'weak',
      mqmErrors: errors ?? undefined, evaluatedBy: 'test',
    });
    return { id, status, englishText, suggestionId: suggestion.id };
  }));
}

async function post(rowId: number | string, suggestionId: number) {
  const response = await POST(
    new NextRequest('http://127.0.0.1/api/workspace/strings/x/refine-suggestion', {
      method: 'POST', headers: { ...(await signedInHeaders()), 'content-type': 'application/json' }, body: JSON.stringify({ suggestionId }),
    }),
    { params: Promise.resolve({ id: String(rowId) }) }
  );
  return { status: response.status, body: (await response.json()) as { data?: { suggestion: { id: number } }; error?: { code: string } } };
}

/** Posts the refine and waits for its job. */
async function refine(rowId: number, suggestionId: number, reply: string | null) {
  let error: string | null = null;
  let newId = 0;
  const prompts = await withStubbedChat(reply, async () => {
    const ended = nextJobEnd();
    const { status, body } = await post(`target:${rowId}`, suggestionId);
    assert.equal(status, 202, JSON.stringify(body));
    newId = body.data!.suggestion.id;
    error = await ended;
  });
  return { error, prompts, newId };
}

test('the options of a row carry the error list of a scored suggestion, whatever its status', async () => {
  for (const { id, status, suggestionId } of await seedScored(SEEDED_STATUSES)) {
    const option = (await listWorkspaceOptions(id)).find((candidate) => candidate.id === suggestionId);
    assert.deepEqual(option?.mqmErrors, ERRORS, status);
  }
});

test('a refine adds exactly one suggestion and never writes the row or its versions', async () => {
  for (const { id, status, englishText, suggestionId } of await seedScored(SEEDED_STATUSES)) {
    const before = await readRow(id);
    assert.equal(before.versions.length, 1);
    const { error, prompts, newId } = await refine(id, suggestionId, REFINED);
    assert.equal(error, null, status);
    assert.equal(prompts.length, 1, status);
    for (const value of [englishText, ORIGINAL]) assert.ok(prompts[0].includes(JSON.stringify(value)), status);
    const errorsLine = prompts[0].split('\n').find((line) => line.startsWith('[{'));
    assert.deepEqual(JSON.parse(errorsLine ?? ''), ERRORS, status);

    const saved = await readRow(id);
    assert.deepEqual([saved.row, saved.versions], [before.row, before.versions], status);
    assert.deepEqual(saved.suggestions.slice(0, 1), before.suggestions, status);
    assert.deepEqual(
      saved.suggestions.slice(1).map((s) => [s.id, s.suggestedText, s.source, s.status]),
      [[newId, REFINED, 'ai', 'ready']],
      status
    );
    const option = (await listWorkspaceOptions(id)).find((candidate) => candidate.rawId === newId && candidate.kind === 'suggestion');
    assert.equal(option?.scorePercent, null, 'the new option waits for the evaluate action');

    const [audit] = await db.select().from(auditLog)
      .where(and(eq(auditLog.action, 'translation.ai_generation_completed'), eq(auditLog.entityId, newId)));
    assert.deepEqual(audit.details, {
      translationId: id,
      refinedFromSuggestionId: suggestionId,
      evaluationReason: `Refined from suggestion #${suggestionId} with the judge's error list. Draft model: ${REPLAY_MODEL} (default).`,
    });
  }
});

test('a refine is refused without an error list, for a history option, another row and a running generation', async () => {
  const [noList] = await seedScored(['approved'], null);
  const [emptyList] = await seedScored(['approved'], []);
  const [scored] = await seedScored(['approved']);
  const refused = async (rowId: number | string, suggestionId: number) => {
    const { status, body } = await post(rowId, suggestionId);
    return [status, body.error?.code];
  };
  assert.deepEqual(await refused(noList.id, noList.suggestionId), [400, 'VALIDATION_ERROR']);
  assert.deepEqual(await refused(emptyList.id, emptyList.suggestionId), [400, 'VALIDATION_ERROR']);
  assert.deepEqual(await refused(scored.id, -1), [400, 'VALIDATION_ERROR']);
  assert.deepEqual(await refused('source:00000000-0000-0000-0000-000000000000', scored.suggestionId), [400, 'VALIDATION_ERROR']);
  assert.deepEqual(await refused(scored.id, emptyList.suggestionId), [404, 'NOT_FOUND']);
  for (const { id } of [noList, emptyList, scored]) assert.equal((await readRow(id)).suggestions.length, 1);

  // The error list belongs to the text the judge read, so an edit hides it until the next evaluation.
  const [edited] = await seedScored(['approved']);
  await updateTranslationSuggestion({ suggestionId: edited.suggestionId, suggestedText: 'Bản dịch đã sửa tay', updatedBy: 'test' });
  assert.equal((await listWorkspaceOptions(edited.id)).find((o) => o.id === edited.suggestionId)?.mqmErrors, undefined);
  assert.deepEqual(await refused(edited.id, edited.suggestionId), [400, 'VALIDATION_ERROR']);

  await createProcessingAiSuggestion({ translationId: scored.id, createdBy: 'ai-worker@test' });
  assert.deepEqual(await refused(scored.id, scored.suggestionId), [409, 'AI_GENERATION_RUNNING']);
});

test('a refine that returns the same text, or the same text in another case, fails with that reason', async () => {
  const [{ id, suggestionId }] = await seedScored(['approved']);
  for (const [reply, reason] of [[ORIGINAL, /returned the same text/], ['Bản Dịch "Dở"', /only letter case or spacing: Bản Dịch "Dở"/]] as const) {
    const { error } = await refine(id, suggestionId, reply);
    assert.match(error ?? '', reason);
    assert.deepEqual((await readRow(id)).suggestions.map((s) => s.status), ['ready', 'failed']);
  }
});

test('a refine that breaks the game syntax fails its suggestion only, and a second click runs again', async () => {
  const [{ id, suggestionId }] = await seedScored(['approved']);
  const before = await readRow(id);
  const failed = await refine(id, suggestionId, 'Bản dịch {0.SimFirstName}');
  assert.match(failed.error ?? '', /changed protected Sims 4 syntax/);
  const afterFailure = await readRow(id);
  assert.deepEqual([afterFailure.row, afterFailure.versions], [before.row, before.versions]);
  assert.deepEqual(afterFailure.suggestions.map((s) => s.status), ['ready', 'failed']);

  const second = await refine(id, suggestionId, REFINED);
  assert.deepEqual([second.error, second.newId], [null, failed.newId]);
  assert.deepEqual((await readRow(id)).suggestions.map((s) => [s.suggestedText, s.status]), [[ORIGINAL, 'ready'], [REFINED, 'ready']]);
});
