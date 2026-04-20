import { NextResponse } from 'next/server';
import { overrideTranslation } from '@/services/translation.service';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const OverrideSchema = z.object({
  translationId: z.number().int().positive(),
  status: z.enum(['approved', 'rejected', 'needs_review']),
  vietnameseText: z.string().optional(),
});

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const parsed = OverrideSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid payload', details: parsed.error.format() },
        { status: 400 }
      );
    }

    const { translationId, status, vietnameseText } = parsed.data;

    // Typically you'd get the actual user from auth session
    const adminUser = 'admin@sims4.local';

    await overrideTranslation(translationId, status as any, adminUser, vietnameseText);

    return NextResponse.json({ success: true, message: 'Translation overridden successfully.' });
  } catch (error: any) {
    console.error('[API /translations/override]', error);
    return NextResponse.json({ error: 'Failed to override translation', details: error.message }, { status: 500 });
  }
}
