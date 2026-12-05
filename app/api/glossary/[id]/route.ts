import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  deleteGlossaryEntry,
  getGlossaryEntryById,
  updateGlossaryEntry,
} from '@/services/glossary.service';
import { formatErrorResponse } from '@/lib/errors';
import { glossaryMatchingFieldsSchema, glossaryStatusSchema } from '@/lib/glossary-status';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.coerce.number().int().positive(),
});

const glossaryUpdateSchema = z.object({
  projectId: z.string().uuid().optional(),
  englishTerm: z.string().trim().min(1).optional(),
  vietnameseTerm: z.string().trim().min(1).optional(),
  rulesContext: z.string().trim().nullable().optional(),
  isLocked: z.boolean().optional(),
  status: glossaryStatusSchema.optional(),
  excludedReason: z.string().trim().max(500).nullable().optional(),
  ...glossaryMatchingFieldsSchema,
});

function normalizeBody(input: z.infer<typeof glossaryUpdateSchema>) {
  return {
    ...input,
    rulesContext:
      input.rulesContext === null
        ? ''
        : input.rulesContext,
  };
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const entry = await getGlossaryEntryById(params.id);
    return NextResponse.json({ success: true, data: entry });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const body = glossaryUpdateSchema.parse(await request.json());
    const updated = await updateGlossaryEntry(params.id, normalizeBody(body));
    return NextResponse.json({ success: true, data: updated });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    await deleteGlossaryEntry(params.id);
    return NextResponse.json({ success: true });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
