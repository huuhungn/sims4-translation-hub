import { NextResponse } from 'next/server';
import { db } from '@/db';
import { translations, translationContexts } from '@/db/schema';
import { eq, inArray, sql, asc } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const statusFilter = searchParams.get('status');

    // Default: fetch items that AI marked as needs_review or ai_generated, 
    // or pending items that haven't been evaluated. 
    // For hitl, we usually review 'ai_generated' and 'needs_review' and perhaps 'approved' just to check.
    const statusesToFetch = statusFilter 
      ? [statusFilter as any] 
      : ['ai_generated', 'needs_review', 'approved'];

    // 1. Fetch grouped translations
    const reviewItems = await db
      .select({
        id: translations.id,
        instanceId: translations.instanceId,
        englishText: translations.englishText,
        vietnameseText: translations.vietnameseText,
        status: translations.status,
        confidenceScore: translations.confidenceScore,
        evaluationReason: translations.evaluationReason,
      })
      .from(translations)
      .where(inArray(translations.status, statusesToFetch))
      .orderBy(asc(translations.updatedAt))
      .limit(50);

    if (reviewItems.length === 0) {
      return NextResponse.json({ data: [] });
    }

    // 2. We also want to fetch the other rejected options for the same instanceIds
    const instanceIds = Array.from(new Set(reviewItems.map(i => i.instanceId)));
    
    const allOptions = await db
      .select({
        id: translations.id,
        instanceId: translations.instanceId,
        vietnameseText: translations.vietnameseText,
        status: translations.status,
      })
      .from(translations)
      .where(inArray(translations.instanceId, instanceIds));

    // 3. We also fetch contexts for these English texts (using a simplified lookup to translationContexts by text exact match for now, or via vector search if needed. For simplicity in HITL, we can fetch exact matches if they exist).
    // In our schema, `translation_context` has `englishText`.
    const englishTexts = Array.from(new Set(reviewItems.map(i => i.englishText)));
    const contexts = await db
      .select({
        englishText: translationContexts.englishText,
        contextText: translationContexts.englishText, // In reality, we might have more context columns. We'll just return it as is.
      })
      .from(translationContexts)
      .where(inArray(translationContexts.englishText, englishTexts));

    // 4. Assemble the payload
    const data = reviewItems.map(item => {
      return {
        ...item,
        otherOptions: allOptions.filter(o => o.instanceId === item.instanceId && o.id !== item.id),
        contexts: contexts.filter(c => c.englishText === item.englishText),
      };
    });

    return NextResponse.json({ success: true, data });
  } catch (error: any) {
    console.error('[API /translations/review]', error);
    return NextResponse.json({ error: 'Internal Server Error', details: error.message }, { status: 500 });
  }
}
