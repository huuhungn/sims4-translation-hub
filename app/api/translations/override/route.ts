import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { overrideTranslation } from '@/services/translation.service';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const OverrideSchema = z.object({
  translationId: z.number().int().positive(),
  status: z.enum(['approved', 'rejected', 'needs_review', 'human_edited']),
  vietnameseText: z.string().trim().optional(),
});

function withDeprecation(response: NextResponse): NextResponse {
  response.headers.set('Deprecation', 'true');
  response.headers.set('Sunset', '2026-12-31');
  response.headers.set('Link', '</api/workspace/strings>; rel="successor-version"');
  return response;
}

export async function POST(request: NextRequest) {
  try {
    const parsed = OverrideSchema.parse(await request.json());
    const editorId = request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';

    await overrideTranslation(
      parsed.translationId,
      parsed.status,
      editorId,
      parsed.vietnameseText
    );

    return withDeprecation(
      NextResponse.json({
        success: true,
        deprecated: true,
        message: 'Translation overridden successfully.',
      })
    );
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return withDeprecation(
      NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status })
    );
  }
}
