import { NextResponse } from 'next/server';
import { db } from '@/db';
import { promptTemplates } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const prompts = await db.select().from(promptTemplates).orderBy(promptTemplates.modelName);
    return NextResponse.json({ success: true, data: prompts });
  } catch (error) {
    console.error('[API /prompts GET]', error);
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}

const PromptSchema = z.object({
  modelName: z.string().min(1),
  evaluationPrompt: z.string().min(10),
  fallbackPrompt: z.string().min(10),
});

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const parsed = PromptSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid payload', details: parsed.error.format() }, { status: 400 });
    }

    const { modelName, evaluationPrompt, fallbackPrompt } = parsed.data;

    // Upsert logic (insert or update if modelName exists)
    const existing = await db.select().from(promptTemplates).where(eq(promptTemplates.modelName, modelName)).limit(1);

    if (existing.length > 0) {
      await db.update(promptTemplates)
        .set({ evaluationPrompt, fallbackPrompt, updatedAt: new Date() })
        .where(eq(promptTemplates.modelName, modelName));
    } else {
      await db.insert(promptTemplates).values({ modelName, evaluationPrompt, fallbackPrompt });
    }

    return NextResponse.json({ success: true, message: 'Prompt saved successfully.' });
  } catch (error) {
    console.error('[API /prompts POST]', error);
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
