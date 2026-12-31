import { NextRequest } from 'next/server';
import { z } from 'zod';
import { ok, fail } from '@/app/api/_lib/api-response';
import { resolveRequestActor } from '@/lib/request-actor';
import { resolveWorkspaceFocus } from '@/services/workspace.service';

export const dynamic = 'force-dynamic';

const focusSchema = z.object({
  focusTranslationId: z.coerce.number().int().positive().optional(),
  translationId: z.coerce.number().int().positive().optional(),
  focusInstanceId: z.string().trim().min(1).optional(),
  instanceId: z.string().trim().min(1).optional(),
  focusPack: z.string().trim().min(1).optional(),
  focusSourceScopeKind: z.enum(['pack', 'mod_file']).optional(),
  focusSourceScopeKey: z.string().trim().min(1).optional(),
  projectId: z.string().uuid().optional(),
  fileId: z.string().uuid().optional(),
});

export async function GET(request: NextRequest) {
  try {
    const parsed = focusSchema.parse({
      focusTranslationId: request.nextUrl.searchParams.get('focusTranslationId') || undefined,
      translationId: request.nextUrl.searchParams.get('translationId') || undefined,
      focusInstanceId: request.nextUrl.searchParams.get('focusInstanceId') || undefined,
      instanceId: request.nextUrl.searchParams.get('instanceId') || undefined,
      focusPack: request.nextUrl.searchParams.get('focusPack') || undefined,
      focusSourceScopeKind: request.nextUrl.searchParams.get('focusSourceScopeKind') || undefined,
      focusSourceScopeKey: request.nextUrl.searchParams.get('focusSourceScopeKey') || undefined,
      projectId: request.nextUrl.searchParams.get('projectId') || undefined,
      fileId: request.nextUrl.searchParams.get('fileId') || undefined,
    });

    const result = await resolveWorkspaceFocus({
      translationId: parsed.focusTranslationId ?? parsed.translationId,
      instanceId: parsed.focusInstanceId ?? parsed.instanceId,
      pack: parsed.focusPack,
      sourceScopeKind: parsed.focusSourceScopeKind,
      sourceScopeKey: parsed.focusSourceScopeKey,
      projectId: parsed.projectId,
      fileId: parsed.fileId,
      editorId: await resolveRequestActor(request),
    });

    return ok(result);
  } catch (error) {
    return fail(error);
  }
}
