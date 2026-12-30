import { NextResponse } from 'next/server';
import { z } from 'zod';
import { formatErrorResponse, ValidationError } from '@/lib/errors';
import { countIngestCandidates } from '@/services/ingest-lookup.service';

export const dynamic = 'force-dynamic';

const lookupBodySchema = z.object({
  items: z.array(
    z.object({
      instanceId: z.string().trim().min(1),
      dlcTag: z.string().trim().optional(),
    })
  ).min(1).max(10000),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = lookupBodySchema.safeParse(body);

    if (!parsed.success) {
      throw new ValidationError('Payload must include a non-empty instanceIds string array.');
    }

    const candidateCounts = await countIngestCandidates(parsed.data.items);

    return NextResponse.json({
      success: true,
      data: {
        candidateCounts,
      },
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
