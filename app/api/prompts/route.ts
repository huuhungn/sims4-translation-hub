import { NextResponse } from 'next/server';
import { z } from 'zod';
import { formatErrorResponse } from '@/lib/errors';
import { listPromptTemplates, savePromptTemplate } from '@/services/prompt.service';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return NextResponse.json({ success: true, data: await listPromptTemplates() });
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

    await savePromptTemplate(parsed.data);

    return NextResponse.json({ success: true, message: 'Prompt saved successfully.' });
  } catch (error) {
    console.error('[API /prompts POST]', error);
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
