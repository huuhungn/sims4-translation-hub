export const dynamic = 'force-dynamic';

export async function GET() {
  return new Response(
    JSON.stringify({
      success: false,
      error: 'Streaming AI suggestion generation is disabled. Use queued generation instead.',
    }),
    {
      status: 410,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      },
    }
  );
}
