import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { TRANSLATION_STATUSES, type TranslationStatus } from '@/types';
import { formatErrorResponse } from '@/lib/errors';
import { listWorkspaceStrings, getWorkspaceStringById } from '@/services/workspace.service';

export const dynamic = 'force-dynamic';

const searchSchema = z.object({
  status: z.enum(TRANSLATION_STATUSES).optional(),
});

function withDeprecation(response: NextResponse): NextResponse {
  response.headers.set('Deprecation', 'true');
  response.headers.set('Sunset', '2026-12-31');
  response.headers.set('Link', '</api/workspace/strings>; rel="successor-version"');
  return response;
}

const DEFAULT_STATUSES: TranslationStatus[] = ['ai_translated', 'needs_review', 'approved'];

export async function GET(request: NextRequest) {
  try {
    const parsed = searchSchema.parse({
      status: request.nextUrl.searchParams.get('status') || undefined,
    });

    const statuses = parsed.status ? [parsed.status] : DEFAULT_STATUSES;
    const groups = await Promise.all(
      statuses.map((status) => listWorkspaceStrings({ status, page: 1, pageSize: 50 }))
    );

    const rows = groups.flatMap((group) => group.data);
    const uniqueRows = Array.from(new Map(rows.map((row) => [row.id, row])).values());
    const details = await Promise.all(uniqueRows.map((row) => getWorkspaceStringById(row.id)));

    const data = details.map((item) => ({
      id: item.id,
      instanceId: item.instanceId,
      englishText: item.englishText,
      vietnameseText: item.vietnameseText,
      status: item.status,
      confidenceScore: item.confidenceScore,
      evaluationReason: item.evaluationReason,
      otherOptions: [],
      contexts: item.vectorContext.map((context) => ({
        contextText: context.vietnameseText
          ? `${context.englishText} -> ${context.vietnameseText}`
          : context.englishText,
      })),
    }));

    return withDeprecation(NextResponse.json({ success: true, deprecated: true, data }));
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return withDeprecation(
      NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status })
    );
  }
}
