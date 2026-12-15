import { NextRequest } from 'next/server';
import { z } from 'zod';
import { dismissLint, restoreLint } from '@/services/lint-dismissal.service';
import { getWorkspaceStringById } from '@/services/workspace.service';
import { fail, ok, parseJson } from '@/lib/api-response';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.coerce.number().int().positive(),
});

const bodySchema = z.object({
  code: z.string().min(1),
});

// Dismissing also carries the texts the reviewer was looking at.
const dismissBodySchema = bodySchema.extend({
  sourceText: z.string(),
  targetText: z.string(),
});

function getEditorId(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}

// The dismissal is made on the row's saved text, read here, never on text sent by the client.
async function loadRowText(id: number, editorId: string) {
  const detail = await getWorkspaceStringById(`target:${id}`, { editorId });
  return { translationId: id, sourceText: detail.sourceText ?? detail.englishText ?? '', targetText: detail.vietnameseText ?? '' };
}

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const params = paramsSchema.parse(await context.params);
    const body = await parseJson(request, dismissBodySchema);
    const editorId = getEditorId(request);
    const seen = { sourceText: body.sourceText, targetText: body.targetText };
    return ok({ lintDismissals: await dismissLint({ ...(await loadRowText(params.id, editorId)), code: body.code, editorId, seen }) });
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const params = paramsSchema.parse(await context.params);
    const body = await parseJson(request, bodySchema);
    return ok({ lintDismissals: await restoreLint({ ...(await loadRowText(params.id, getEditorId(request))), code: body.code }) });
  } catch (error) {
    return fail(error);
  }
}
