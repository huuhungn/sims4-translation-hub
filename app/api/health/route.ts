import { NextResponse } from 'next/server';
import { getHealth } from '@/services/health.service';

export const dynamic = 'force-dynamic';

/** Public (see proxy.ts): it says only whether the hub, its database and Redis answer. */
export async function GET() {
  const { healthy, checks } = await getHealth();
  return NextResponse.json(
    { success: healthy, data: { status: healthy ? 'ok' : 'degraded', checks } },
    { status: healthy ? 200 : 503, headers: { 'cache-control': 'no-store' } }
  );
}
