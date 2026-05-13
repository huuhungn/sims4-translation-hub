import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok } from '@/lib/api-response';
import { getWorkspaceAiGenerationQueue } from '@/lib/queue';
import { getWorkspaceAiSuggestionJobId } from '@/lib/workspace-queue-utils';
import {
  createProcessingAiSuggestion,
  failProcessingAiSuggestion,
} from '@/services/translation-suggestions.service';
import { ensureWorkspaceTargetForRowId } from '@/services/workspace.service';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.string().min(1),
});

const generateAiSuggestionSchema = z.object({
  mode: z.enum(['queued', 'stream']).optional(),
});

function getEditorId(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const body = generateAiSuggestionSchema.parse(await request.json().catch(() => ({})));
    const mode = body.mode ?? 'queued';
    const editorId = getEditorId(request);
    const translationId = await ensureWorkspaceTargetForRowId(params.id, {
      projectId: request.nextUrl.searchParams.get('projectId') || undefined,
      fileId: request.nextUrl.searchParams.get('fileId') || undefined,
      editedBy: editorId,
    });
    const result = await createProcessingAiSuggestion({
      translationId,
      createdBy: editorId,
    });
    const queueEditorId = result.suggestion.createdBy || editorId;

    if (mode === 'stream') {
      const streamUrl = `/api/workspace/stream-suggestion?translationId=${encodeURIComponent(
        String(translationId)
      )}&suggestionId=${encodeURIComponent(String(result.suggestion.id))}`;

      return ok(
        {
          ...result,
          queued: false,
          stream: true,
          streamUrl,
          translationId,
        },
        { status: 202 }
      );
    }

    try {
      const queue = getWorkspaceAiGenerationQueue();
      await queue.add(
        'generate-ai-suggestion',
        {
          translationId,
          suggestionId: result.suggestion.id,
          editorId: queueEditorId,
        },
        {
          jobId: getWorkspaceAiSuggestionJobId(result.suggestion.id),
        }
      );
    } catch (queueError) {
      await failProcessingAiSuggestion({
        suggestionId: result.suggestion.id,
        reason: queueError instanceof Error ? queueError.message : 'Failed to enqueue AI suggestion.',
        failedBy: queueEditorId,
      }).catch(() => undefined);
      throw queueError;
    }

    return ok(
      {
        ...result,
        queued: true,
        translationId,
      },
      { status: 202 }
    );
  } catch (error) {
    console.error('[API /workspace/strings/[id]/generate-ai-suggestion POST]', error);
    return fail(error);
  }
}
