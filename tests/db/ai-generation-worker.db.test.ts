// Workspace AI generation worker (`@/workers/workspace-ai-generation.worker`), characterized before W11-05b2 adds the
// refine branch: what one job writes for a row of each status, and what a failed job leaves.
import { REPLAY_MODEL } from './eval-replay-env';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createProcessingAiSuggestion } from '@/services/translation-suggestions.service';
import { workspaceAiGenerationWorker } from '@/workers/workspace-ai-generation.worker';
import { readRow, runGenerationJob, withStubbedChat } from './ai-generation-job';
import { registerTestDatabaseHooks } from './harness';
import { PROTECTED_STATUSES, seedTranslationStatuses } from './seed-translation-statuses';

// Before the harness closes the shared Redis connection; forced for the reason given in batch-translate-worker.db.test.ts.
after(() => workspaceAiGenerationWorker.close(true));
registerTestDatabaseHooks();

const WORKER = 'ai-worker@test';
const TEXT = 'Bản dịch mới';

async function generate(translationId: number, reply: string | null) {
  const before = await readRow(translationId);
  const { suggestion } = await createProcessingAiSuggestion({ translationId, createdBy: WORKER });
  let error: string | null = null;
  const prompts = await withStubbedChat(reply, async () => {
    error = await runGenerationJob({ translationId, suggestionId: suggestion.id, editorId: WORKER });
  });
  return { before, after: await readRow(translationId), error, prompts };
}

test('a job completes its suggestion and never changes the text or a protected status', async () => {
  const { rows } = await seedTranslationStatuses();
  for (const { id, status, englishText } of rows) {
    const { before, after: saved, error, prompts } = await generate(id, TEXT);
    assert.equal(error, null, status);
    assert.equal(prompts.length, 1, status);
    assert.ok(prompts[0].includes(englishText), status);
    assert.deepEqual(
      saved.suggestions.map(({ suggestedText, source, status: state, createdBy }) => ({ suggestedText, source, state, createdBy })),
      [{ suggestedText: TEXT, source: 'ai', state: 'ready', createdBy: WORKER }],
      status
    );
    const { aiSuggestedAt, updatedAt } = saved.row;
    assert.ok(aiSuggestedAt, status);
    assert.deepEqual(saved.row, {
      ...before.row,
      status: PROTECTED_STATUSES.includes(status) ? status : 'ai_translated',
      aiSuggestion: TEXT,
      evaluationReason: `Single-row AI suggestion generated. Draft model: ${REPLAY_MODEL} (default).`,
      aiSuggestedAt,
      updatedAt,
    }, status);
    assert.deepEqual(saved.versions, before.versions, status);
  }
});

test('a job whose last attempt fails marks only its suggestion', async () => {
  const { rows } = await seedTranslationStatuses();
  for (const { id, status } of rows) {
    const { before, after: saved, error } = await generate(id, null);
    assert.match(error ?? '', /service is down/, status);
    assert.deepEqual(saved.suggestions.map((s) => [s.status, s.errorMessage]), [['failed', error]], status);
    assert.deepEqual([saved.row, saved.versions], [before.row, before.versions], status);
  }
});
