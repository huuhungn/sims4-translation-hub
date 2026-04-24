import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  createTranslationContextRule,
  listDlcCatalogEntries,
  listTranslationContextRules,
} from '@/services/dlc-context.service';
import { DLC_RULE_TYPES } from '@/types';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const createRuleSchema = z.object({
  ruleType: z.enum(DLC_RULE_TYPES),
  pattern: z.string().trim().min(1),
  dlcTag: z.string().trim().optional().nullable(),
  categoryTag: z.string().trim().optional().nullable(),
  priority: z.coerce.number().int().min(0).max(10_000).optional(),
  sourceLabel: z.string().trim().optional().nullable(),
  notes: z.string().trim().optional().nullable(),
  isActive: z.boolean().optional(),
});

export async function GET() {
  let rules: Awaited<ReturnType<typeof listTranslationContextRules>> = [];
  let catalog: Awaited<ReturnType<typeof listDlcCatalogEntries>> = [];

  try {
    rules = await listTranslationContextRules();
  } catch (error) {
    console.error('[DLC Rules API] Failed to load translation context rules.', error);
  }

  try {
    catalog = await listDlcCatalogEntries();
  } catch (error) {
    console.error('[DLC Rules API] Failed to load DLC catalog entries.', error);
  }

  return NextResponse.json({ success: true, data: { rules, catalog } });
}

export async function POST(request: NextRequest) {
  try {
    const body = createRuleSchema.parse(await request.json());
    const result = await createTranslationContextRule(body);
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
