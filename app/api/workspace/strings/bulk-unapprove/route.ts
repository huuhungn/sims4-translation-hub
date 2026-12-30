import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { bulkUnapproveTranslations } from '@/services/workspace.service';
import { formatErrorResponse } from '@/lib/errors';
import { resolveRequestActor } from '@/lib/request-actor';

export const dynamic = 'force-dynamic';

const bulkUnapproveSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(1000),
});

export async function POST(request: NextRequest) {
  try {
    const body = bulkUnapproveSchema.parse(await request.json());
    const result = await bulkUnapproveTranslations(body.ids, await resolveRequestActor(request));
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
