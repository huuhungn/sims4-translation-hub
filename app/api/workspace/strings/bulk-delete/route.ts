import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { TRANSLATION_STATUSES } from '@/types';
import {
  bulkDeleteTranslations,
  bulkDeleteWorkspaceStringsByFilter,
} from '@/services/workspace.service';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const idDeleteSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(1000),
});

const scopeDeleteSchema = z.object({
  scope: z.literal('all'),
  filters: z
    .object({
      fileId: z.string().uuid().optional(),
      status: z.enum(TRANSLATION_STATUSES).optional(),
      search: z.string().trim().max(300).optional(),
    })
    .optional()
    .default({}),
  // Approved and human_edited rows are kept unless this is true; the workspace page never sends it.
  includeApproved: z.boolean().optional(),
});

const bulkDeleteSchema = z.union([idDeleteSchema, scopeDeleteSchema]);

function getEditorId(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}

export async function POST(request: NextRequest) {
  const startedAt = Date.now();

  try {
    const body = bulkDeleteSchema.parse(await request.json());
    const editorId = getEditorId(request);

    if ('scope' in body) {
      const result = await bulkDeleteWorkspaceStringsByFilter({
          editedBy: editorId,
          fileId: body.filters.fileId,
          status: body.filters.status,
          search: body.filters.search,
          includeApproved: body.includeApproved,
        });

      return NextResponse.json({
        success: true,
        data: {
          deletedIds: [],
          deletedCount: result.deletedCount,
          skippedProtected: result.skippedProtected,
        },
      });
    }

    const result = await bulkDeleteTranslations(body.ids, editorId);

    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    console.error('Workspace bulk delete failed', {
      durationMs: Date.now() - startedAt,
      error,
    });
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
