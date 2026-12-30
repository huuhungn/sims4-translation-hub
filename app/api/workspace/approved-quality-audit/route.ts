import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { buildApprovedQualityAudit } from '@/services/ops/approved-quality-audit';
import { AppError, formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(5000).optional(),
  maxFindings: z.coerce.number().int().min(1).max(1000).optional(),
  includePasses: z.enum(['1', 'true']).optional(),
});

// One scan at a time in this process: a second one would only slow down the first and every other request.
let scanRunning = false;

export async function GET(request: NextRequest) {
  try {
    const parsed = querySchema.parse({
      limit: request.nextUrl.searchParams.get('limit') || undefined,
      maxFindings: request.nextUrl.searchParams.get('maxFindings') || undefined,
      includePasses: request.nextUrl.searchParams.get('includePasses') || undefined,
    });
    if (scanRunning) {
      throw new AppError(
        'An approved-quality scan is already running. Wait for it to finish, then try again.',
        409,
        'APPROVED_QUALITY_SCAN_RUNNING'
      );
    }
    scanRunning = true;
    try {
      const audit = await buildApprovedQualityAudit({
        limit: parsed.limit ?? null,
        includePasses: parsed.includePasses !== undefined,
        maxFindings: parsed.maxFindings,
        signal: request.signal,
      });
      return NextResponse.json({ success: true, data: audit });
    } finally {
      scanRunning = false;
    }
  } catch (error) {
    // The client closed the request: the scan stopped and nobody reads this answer.
    if (request.signal.aborted && error === request.signal.reason) return new NextResponse(null, { status: 499 });
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
