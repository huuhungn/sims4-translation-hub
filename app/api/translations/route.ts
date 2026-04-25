import { NextRequest } from 'next/server';
import { z } from 'zod';
import { ok, fail, parseJson } from '@/lib/api-response';
import { autosaveWorkspaceString } from '@/services/workspace.service';

export const dynamic = 'force-dynamic';

const saveTranslationSchema = z.object({
  sourceId: z.string().uuid(),
  translatedText: z.string().trim().min(1, 'translatedText is required.'),
  targetLocale: z.literal('Vietnamese').default('Vietnamese'),
  projectId: z.string().uuid().optional(),
  fileId: z.string().uuid().optional(),
});

function getEditorId(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}

export async function POST(request: NextRequest) {
  try {
    const body = await parseJson(request, saveTranslationSchema);
    const result = await autosaveWorkspaceString(
      `source:${body.sourceId}`,
      body.translatedText,
      getEditorId(request),
      {
        projectId: body.projectId,
        fileId: body.fileId,
      }
    );

    return ok({
      ...result,
      sourceId: body.sourceId,
      targetLocale: body.targetLocale,
      translatedText: body.translatedText,
      vietnameseText: body.translatedText,
    });
  } catch (error) {
    return fail(error);
  }
}
