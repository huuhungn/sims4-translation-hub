import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok, parseJson } from '@/lib/api-response';
import { listApprovedConsistencyGroups } from '@/services/approved-consistency.service';

export const dynamic = 'force-dynamic';

const MAX_DISMISSED_ENTRIES = 5000;

const listSchema = z.object({
  dismissed: z
    .record(z.string().max(2000), z.string().max(20000))
    .refine((value) => Object.keys(value).length <= MAX_DISMISSED_ENTRIES, `At most ${MAX_DISMISSED_ENTRIES} dismissed groups.`),
});

export async function POST(request: NextRequest) {
  try {
    const body = await parseJson(request, listSchema);
    return ok(await listApprovedConsistencyGroups(body.dismissed));
  } catch (error) {
    return fail(error);
  }
}
