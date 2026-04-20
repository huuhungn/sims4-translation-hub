import { NextResponse } from 'next/server';
import { db } from '@/db';
import { translations } from '@/db/schema';
import { saveTranslationContext } from '@/services/context.service';
import { evaluationQueue } from '@/lib/queue';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const body = await req.json();
    if (!Array.isArray(body)) {
      return NextResponse.json({ success: false, error: 'Payload must be a JSON array.' }, { status: 400 });
    }

    let ingestedCount = 0;
    const queuedInstanceIds = new Set<string>();

    for (const item of body) {
      if (!item.instanceId || !item.englishText || !item.options || !Array.isArray(item.options)) {
        continue; // Skip invalid items
      }

      // 1. Generate Context Embeddings
      await saveTranslationContext(item.instanceId, item.englishText);

      // 2. Insert rows into translations table
      const rowsToInsert = item.options.map((opt: any, index: number) => ({
        instanceId: item.instanceId,
        englishText: item.englishText,
        vietnameseText: String(opt),
        originalRow: index,
        status: 'pending' as const,
      }));

      if (rowsToInsert.length > 0) {
        await db.insert(translations).values(rowsToInsert);
        ingestedCount += rowsToInsert.length;
        queuedInstanceIds.add(item.instanceId);
      }
    }

    // 3. Add to evaluationQueue
    for (const instanceId of queuedInstanceIds) {
      await evaluationQueue.add('evaluate', { instanceId }, { jobId: `eval-${instanceId}-${Date.now()}` });
    }

    return NextResponse.json({ 
      success: true, 
      message: `Ingested ${ingestedCount} translations across ${queuedInstanceIds.size} instances.` 
    });

  } catch (error) {
    console.error('Ingestion Error:', error);
    return NextResponse.json({ success: false, error: 'Internal Server Error' }, { status: 500 });
  }
}
