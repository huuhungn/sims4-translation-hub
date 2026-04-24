import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { formatErrorResponse } from '@/lib/errors';
import { generateFallbackTranslation } from '@/services/generation.service';
import { listTranslationsForBatchTranslation } from '@/services/translation.service';
import { createTranslationSuggestion } from '@/services/translation-suggestions.service';
import { ensureWorkspaceTargetForRowId } from '@/services/workspace.service';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.string().min(1),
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
    const translationId = await ensureWorkspaceTargetForRowId(params.id, {
      projectId: request.nextUrl.searchParams.get('projectId') || undefined,
      fileId: request.nextUrl.searchParams.get('fileId') || undefined,
      editedBy: getEditorId(request),
    });
    const [translation] = await listTranslationsForBatchTranslation([translationId]);

    if (!translation) {
      return NextResponse.json(
        {
          success: false,
          error: {
            message: `Translation ${translationId} was not found.`,
          },
        },
        { status: 404 }
      );
    }

    const suggestedText = await generateFallbackTranslation({
      id: translation.id,
      instanceId: translation.instanceId,
      projectId: translation.projectId,
      fileId: translation.fileId,
      dlcTag: translation.dlcTag,
      categoryTag: translation.categoryTag,
      englishText: translation.englishText,
      vietnameseText: translation.vietnameseText,
      aiSuggestion: translation.aiSuggestion,
      status: translation.status,
      candidates: [],
      candidateScores: null,
    });

    const result = await createTranslationSuggestion({
      translationId: translation.id,
      suggestedText,
      source: 'ai',
      createdBy: getEditorId(request),
      evaluationReason: 'Single-row AI suggestion generated.',
    });

    return NextResponse.json({
      success: true,
      data: result,
    });
  } catch (error) {
    console.error('[API /workspace/strings/[id]/generate-ai-suggestion POST]', error);
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
