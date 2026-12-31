import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok, parseJson } from '@/app/api/_lib/api-response';
import { resolveRequestActor } from '@/lib/request-actor';
import { applyApprovedConsistencyVariant, listApprovedConsistencyGroups } from '@/services/approved-consistency.service';

export const dynamic = 'force-dynamic';

const applySchema = z.object({
  key: z.string().min(1),
  vietnameseText: z.string().min(1),
});

export async function GET() {
  try {
    const { groups } = await listApprovedConsistencyGroups();
    return ok({ groups });
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await parseJson(request, applySchema);
    return ok(await applyApprovedConsistencyVariant({ ...body, editedBy: await resolveRequestActor(request) }));
  } catch (error) {
    return fail(error);
  }
}
