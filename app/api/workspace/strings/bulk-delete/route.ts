import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  bulkDeleteTranslations,
  bulkDeleteWorkspaceStringsByFilter,
} from '@/services/workspace.service';
import { formatErrorResponse } from '@/lib/errors';
import { resolveRequestActor } from '@/lib/request-actor';
import { bulkDeleteScopeSchema } from './scope-schema';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const idDeleteSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(1000),
});

const scopeDeleteSchema = bulkDeleteScopeSchema.extend({
  // From POST ./confirmation. Without a valid one the delete answers 409 and removes nothing.
  confirmationToken: z.string().max(500).optional(),
});

const bulkDeleteSchema = z.union([idDeleteSchema, scopeDeleteSchema]);

export async function POST(request: NextRequest) {
  const startedAt = Date.now();

  try {
    const body = bulkDeleteSchema.parse(await request.json());
    const editorId = await resolveRequestActor(request);

    if ('scope' in body) {
      const result = await bulkDeleteWorkspaceStringsByFilter({
          editedBy: editorId,
          fileId: body.filters.fileId,
          status: body.filters.status,
          search: body.filters.search,
          includeApproved: body.includeApproved,
          confirmationToken: body.confirmationToken,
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
