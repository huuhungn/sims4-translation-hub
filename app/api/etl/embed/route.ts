import { NextRequest } from 'next/server';
import { syncManager, type SyncEvent } from '@/lib/knowledge-sync.manager';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const action = req.nextUrl.searchParams.get('action');
  const batchSize = parseInt(req.nextUrl.searchParams.get('batchSize') || '50', 10);

  if (action === 'start') {
    // Fire and forget background process
    syncManager.start(batchSize).catch(console.error);
  } else if (action === 'stop') {
    syncManager.stop();
    return new Response(JSON.stringify({ status: 'stopping' }), { headers: { 'Content-Type': 'application/json' }});
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      const listener = (data: SyncEvent) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
        } catch {
          // Client disconnected
          unsubscribe();
        }
      };

      const unsubscribe = syncManager.subscribe(listener);

      // Return cleanup function when stream cancels
      return () => {
        unsubscribe();
      };
    },
    cancel() {
      // The ReadableStream's cancel method is called when the client disconnects
      // The return function from start handles the unsubscribe
    }
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
    },
  });
}
