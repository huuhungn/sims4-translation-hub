import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { buildApprovedQualityAudit } from '@/scripts/ops/approved-quality-sweep';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(5000).optional(),
  maxFindings: z.coerce.number().int().min(1).max(1000).optional(),
  includePasses: z.enum(['1', 'true']).optional(),
});

export async function GET(request: NextRequest) {
  try {
    const parsed = querySchema.parse({
      limit: request.nextUrl.searchParams.get('limit') || undefined,
      maxFindings: request.nextUrl.searchParams.get('maxFindings') || undefined,
      includePasses: request.nextUrl.searchParams.get('includePasses') || undefined,
    });
    const audit = await buildApprovedQualityAudit({
      limit: parsed.limit ?? null,
      includePasses: parsed.includePasses !== undefined,
      maxFindings: parsed.maxFindings,
    });

    return NextResponse.json({ success: true, data: audit });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
