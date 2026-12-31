import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok } from '@/app/api/_lib/api-response';
import { optionalBooleanQuerySchema } from '@/lib/query-params';
import { getGlossaryImpactAudit } from '@/services/glossary-impact-audit.service';

export const dynamic = 'force-dynamic';

const querySchema = z.object({
  sampleLimit: z.coerce.number().int().min(1).max(200).optional(),
  terms: z.string().trim().optional(),
  status: z.string().trim().optional(),
  includeEvidence: optionalBooleanQuerySchema,
});

function parseCsv(value: string | undefined): string[] | undefined {
  const values = value?.split(',').map((part) => part.trim()).filter(Boolean) ?? [];
  return values.length > 0 ? values : undefined;
}

export async function GET(request: NextRequest) {
  try {
    const parsed = querySchema.parse({
      sampleLimit: request.nextUrl.searchParams.get('sampleLimit') ?? undefined,
      terms: request.nextUrl.searchParams.get('terms') ?? undefined,
      status: request.nextUrl.searchParams.get('status') ?? undefined,
      includeEvidence: request.nextUrl.searchParams.get('includeEvidence') ?? undefined,
    });
    const result = await getGlossaryImpactAudit({
      sampleLimit: parsed.sampleLimit,
      terms: parseCsv(parsed.terms),
      statuses: parseCsv(parsed.status),
      includeEvidence: parsed.includeEvidence,
    });
    return ok(result);
  } catch (error) {
    return fail(error);
  }
}
