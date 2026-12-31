import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok, parseJson } from '@/app/api/_lib/api-response';
import { resolveRequestActor } from '@/lib/request-actor';
import { seedRecommendedSimsGlossary } from '@/services/glossary.service';

export const dynamic = 'force-dynamic';

const seedSchema = z.object({
  projectId: z.string().uuid().optional(),
  dryRun: z.boolean().optional(),
});

export async function POST(request: NextRequest) {
  try {
    const body = await parseJson(request, seedSchema);
    const editorId = await resolveRequestActor(request);
    const result = await seedRecommendedSimsGlossary(
      body.projectId,
      body.dryRun ? editorId : 'recommended-glossary-seed',
      { dryRun: body.dryRun }
    );
    return ok(result, { status: body.dryRun ? 200 : 201 });
  } catch (error) {
    return fail(error);
  }
}
