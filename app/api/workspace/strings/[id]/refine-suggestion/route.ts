import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok, parseJson } from '@/app/api/_lib/api-response';
import { AppError, NotFoundError, ValidationError } from '@/lib/errors';
import { getWorkspaceAiGenerationQueue } from '@/lib/queue';
import { resolveRequestActor } from '@/lib/request-actor';
import { getWorkspaceAiSuggestionJobId } from '@/lib/workspace-queue-utils';
import {
  createProcessingAiSuggestion,
  failProcessingAiSuggestion,
  listWorkspaceOptions,
} from '@/services/translation-suggestions.service';
import { parseWorkspaceRowId } from '@/services/workspace/row-id';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.string().min(1),
});

// History options have negative ids and are refused here.
const bodySchema = z.object({
  suggestionId: z.number().int().positive(),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const { suggestionId } = await parseJson(request, bodySchema);
    const editorId = await resolveRequestActor(request);
    const row = parseWorkspaceRowId(params.id);
    if (row.kind !== 'target') throw new ValidationError('This row has no translation yet, so there is no scored suggestion to refine.');

    const translationId = row.id;
    const options = await listWorkspaceOptions(translationId);
    const original = options.find((option) => option.kind === 'suggestion' && option.rawId === suggestionId);
    if (!original) throw new NotFoundError('Translation suggestion', suggestionId);
    if (original.status !== 'ready' || !original.mqmErrors?.length) {
      throw new ValidationError('The score of this suggestion has no error list. Evaluate it first.');
    }
    // createProcessingAiSuggestion would hand back the running suggestion, and the refine would be lost without a word.
    if (options.some((option) => option.source === 'ai' && option.status === 'processing')) {
      throw new AppError('An AI suggestion for this row is still being generated.', 409, 'AI_GENERATION_RUNNING');
    }

    const result = await createProcessingAiSuggestion({ translationId, createdBy: editorId });
    const queueEditorId = result.suggestion.createdBy || editorId;

    try {
      const queue = getWorkspaceAiGenerationQueue();
      const jobId = getWorkspaceAiSuggestionJobId(result.suggestion.id);
      // A failed suggestion is reused with its id, and BullMQ ignores a new job while it keeps the old one of that id.
      const oldJob = await queue.getJob(jobId);
      if (oldJob && (await oldJob.getState()) === 'failed') await oldJob.remove();
      await queue.add(
        'refine-ai-suggestion',
        {
          translationId,
          suggestionId: result.suggestion.id,
          editorId: queueEditorId,
          refine: { suggestionId, text: original.suggestedText, errors: original.mqmErrors },
        },
        { jobId }
      );
    } catch (queueError) {
      await failProcessingAiSuggestion({
        suggestionId: result.suggestion.id,
        reason: queueError instanceof Error ? queueError.message : 'Failed to enqueue the refine.',
        failedBy: queueEditorId,
      }).catch(() => undefined);
      throw queueError;
    }

    return ok({ ...result, queued: true, translationId }, { status: 202 });
  } catch (error) {
    return fail(error);
  }
}
