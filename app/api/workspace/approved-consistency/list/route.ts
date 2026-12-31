import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok, parseJson } from '@/app/api/_lib/api-response';
import {
  APPROVED_CONSISTENCY_DISMISSAL_ID_PATTERN,
  APPROVED_CONSISTENCY_MAX_DISMISSALS,
} from '@/lib/approved-consistency';
import { listApprovedConsistencyGroups, listApprovedReusedGroups } from '@/services/approved-consistency.service';

export const dynamic = 'force-dynamic';

const listSchema = z.object({
  dismissed: z
    .array(z.string().regex(APPROVED_CONSISTENCY_DISMISSAL_ID_PATTERN))
    .max(APPROVED_CONSISTENCY_MAX_DISMISSALS),
  check: z.enum(['inconsistent', 'reused']).default('inconsistent'),
});

export async function POST(request: NextRequest) {
  try {
    const body = await parseJson(request, listSchema);
    const list = body.check === 'reused' ? listApprovedReusedGroups : listApprovedConsistencyGroups;
    return ok(await list(body.dismissed));
  } catch (error) {
    return fail(error);
  }
}
