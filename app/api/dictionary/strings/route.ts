import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { formatErrorResponse } from '@/lib/errors';
import { deleteDictionaryStrings } from '@/services/dictionary-strings.service';

export const dynamic = 'force-dynamic';

const deleteRowSchema = z.object({
  instanceId: z.string().trim().min(1),
  dlcTag: z.string().trim().min(1),
  locale: z.string().trim().optional(),
});

const deleteSchema = z.union([
  z.object({
    deleteAll: z.literal(true),
  }),
  z.object({
    deleteAll: z.literal(false).optional(),
    rows: z.array(deleteRowSchema).min(1),
  }),
]);

export async function DELETE(request: NextRequest) {
  try {
    const parsed = deleteSchema.parse(await request.json());

    return NextResponse.json({ success: true, data: await deleteDictionaryStrings(parsed) });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
