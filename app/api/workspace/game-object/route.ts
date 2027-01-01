import { NextRequest } from 'next/server';
import { fail, ok } from '@/app/api/_lib/api-response';
import { getGameObjectStrings } from '@/services/game-string-context.service';

export const dynamic = 'force-dynamic';

/** The strings of one game object, named by its tuning class and name; an empty list for an unknown object. */
export async function GET(request: NextRequest) {
  try {
    const params = request.nextUrl.searchParams;
    return ok(await getGameObjectStrings(params.get('class') ?? '', params.get('name') ?? ''));
  } catch (error) {
    return fail(error);
  }
}
