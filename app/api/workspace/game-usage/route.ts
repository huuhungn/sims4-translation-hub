import { NextRequest } from 'next/server';
import { fail, ok } from '@/app/api/_lib/api-response';
import { getGameStringContext } from '@/services/game-string-context.service';

export const dynamic = 'force-dynamic';

/** Where the game uses one string key; null for a key the game does not know. */
export async function GET(request: NextRequest) {
  try {
    return ok(await getGameStringContext(request.nextUrl.searchParams.get('key') ?? ''));
  } catch (error) {
    return fail(error);
  }
}
