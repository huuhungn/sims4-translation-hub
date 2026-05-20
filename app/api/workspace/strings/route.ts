import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  countWorkspaceStrings,
  listWorkspaceStrings,
  type WorkspaceAiScoreFilter,
  type WorkspaceContentFilter,
} from '@/services/workspace.service';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const WORKSPACE_STATUS_FILTERS = [
  'pending',
  'ai_translated',
  'human_edited',
  'approved',
  'rejected',
  'needs_review',
  'not_translated',
  'draft',
  'ai_suggested',
] as const;

const WORKSPACE_SOURCE_STATE_FILTERS = [
  'active',
  'missing',
  'changed',
  'new',
  'target_new',
  'target_changed',
  'target_candidate_added',
  'target_unchanged',
] as const;

const searchSchema = z.object({
  projectId: z.string().uuid().optional(),
  fileId: z.string().uuid().optional(),
  packs: z.string().trim().optional(),
  status: z.enum(WORKSPACE_STATUS_FILTERS).optional(),
  sourceState: z.enum(WORKSPACE_SOURCE_STATE_FILTERS).optional(),
  aiScore: z.enum(['all', 'evaluated', 'pending', 'high_confidence', 'low_confidence']).optional(),
  content: z.enum(['all', 'empty', 'has_content']).optional(),
  search: z.string().trim().max(300).optional(),
  cursor: z.string().trim().min(1).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
  pageSize: z.coerce.number().int().min(1).max(1000).optional(),
  deferCounts: z.enum(['1', 'true']).optional(),
  countsOnly: z.enum(['1', 'true']).optional(),
});

export async function GET(request: NextRequest) {
  try {
    const parsed = searchSchema.parse({
      projectId: request.nextUrl.searchParams.get('projectId') || undefined,
      fileId: request.nextUrl.searchParams.get('fileId') || undefined,
      packs: request.nextUrl.searchParams.get('packs') ?? undefined,
      status: request.nextUrl.searchParams.get('status') || undefined,
      sourceState: request.nextUrl.searchParams.get('sourceState') || undefined,
      aiScore: request.nextUrl.searchParams.get('aiScore') || undefined,
      content: request.nextUrl.searchParams.get('content') || undefined,
      search: request.nextUrl.searchParams.get('search') || undefined,
      cursor: request.nextUrl.searchParams.get('cursor') || undefined,
      page: request.nextUrl.searchParams.get('page') || undefined,
      limit: request.nextUrl.searchParams.get('limit') || undefined,
      pageSize: request.nextUrl.searchParams.get('pageSize') || undefined,
      deferCounts: request.nextUrl.searchParams.get('deferCounts') || undefined,
      countsOnly: request.nextUrl.searchParams.get('countsOnly') || undefined,
    });

    const queryInput = {
      projectId: parsed.projectId,
      fileId: parsed.fileId,
      packs: parsed.packs !== undefined
        ? parsed.packs.split(',').map((pack) => pack.trim()).filter(Boolean)
        : undefined,
      status: parsed.status,
      sourceState: parsed.sourceState,
      aiScore: parsed.aiScore as WorkspaceAiScoreFilter | undefined,
      content: parsed.content as WorkspaceContentFilter | undefined,
      editorId: request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local',
      search: parsed.search,
      limit: parsed.limit ?? parsed.pageSize,
    };

    if (parsed.countsOnly !== undefined) {
      const counts = await countWorkspaceStrings(queryInput);
      return NextResponse.json({ success: true, ...counts, countsOnly: true });
    }

    const result = await listWorkspaceStrings({
      ...queryInput,
      cursor: parsed.cursor,
      page: parsed.page,
      deferCounts: parsed.deferCounts !== undefined,
    });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
