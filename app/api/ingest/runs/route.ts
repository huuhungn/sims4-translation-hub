import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { fail } from '@/app/api/_lib/api-response';
import { listSourceImportRuns } from '@/services/source-import-runs.service';

export const dynamic = 'force-dynamic';

const limitSchema = z.coerce.number().int().min(1).max(100).default(20);

function parseSourceKinds(request: NextRequest): string[] {
  return [
    ...new Set(
      request.nextUrl.searchParams
        .getAll('sourceKind')
        .flatMap((value) => value.split(','))
        .map((value) => value.trim())
        .filter(Boolean)
    ),
  ];
}

export async function GET(request: NextRequest) {
  try {
    const limit = limitSchema.parse(request.nextUrl.searchParams.get('limit') ?? undefined);
    const sourceKinds = parseSourceKinds(request);
    const runs = await listSourceImportRuns(sourceKinds, limit);

    return NextResponse.json({ success: true, data: { runs } });
  } catch (error) {
    return fail(error);
  }
}
