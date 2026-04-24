import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { updateTranslationContextRule, deleteTranslationContextRule } from '@/services/dlc-context.service';
import { DLC_RULE_TYPES } from '@/types';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.coerce.number().int().positive(),
});

const patchRuleSchema = z.object({
  ruleType: z.enum(DLC_RULE_TYPES).optional(),
  pattern: z.string().trim().min(1).optional(),
  dlcTag: z.string().trim().optional().nullable(),
  categoryTag: z.string().trim().optional().nullable(),
  priority: z.coerce.number().int().min(0).max(10_000).optional(),
  sourceLabel: z.string().trim().optional().nullable(),
  notes: z.string().trim().optional().nullable(),
  isActive: z.boolean().optional(),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const body = patchRuleSchema.parse(await request.json());
    const result = await updateTranslationContextRule(params.id, body);
    return NextResponse.json({ success: true, data: result });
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
    const result = await deleteTranslationContextRule(params.id);
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
