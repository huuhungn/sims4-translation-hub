import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok, parseJson } from '@/lib/api-response';
import { applyApprovedConsistencyVariant, listApprovedConsistencyGroups } from '@/services/approved-consistency.service';

export const dynamic = 'force-dynamic';

const applySchema = z.object({
  key: z.string().min(1),
  vietnameseText: z.string().min(1),
});

function getEditorId(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}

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
    return ok(await applyApprovedConsistencyVariant({ ...body, editedBy: getEditorId(request) }));
  } catch (error) {
    return fail(error);
  }
}
