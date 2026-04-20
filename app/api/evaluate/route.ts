import { NextResponse } from 'next/server';
import { evaluationQueue } from '@/lib/queue';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const RequestSchema = z.object({
  instanceId: z.string().min(1, 'InstanceID is required'),
});

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const parsed = RequestSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid request', details: parsed.error.format() },
        { status: 400 }
      );
    }

    const { instanceId } = parsed.data;

    // Add the evaluation task to the BullMQ background queue
    const job = await evaluationQueue.add('evaluate', { instanceId });

    // Respond immediately, avoiding HTTP timeouts during long LLM inference
    return NextResponse.json(
      {
        success: true,
        message: 'Evaluation job successfully queued.',
        jobId: job.id,
      },
      { status: 202 } // 202 Accepted
    );

  } catch (error) {
    console.error('[Evaluate API Error]:', error);
    
    return NextResponse.json(
      { error: 'An unexpected error occurred while queuing the evaluation.' },
      { status: 500 }
    );
  }
}
