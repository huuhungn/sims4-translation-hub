import { db } from '@/db';
import { simsUnmappedDlcs } from '@/db/schema';
import { ok, fail } from '@/lib/api-response';
import { desc } from 'drizzle-orm';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const rows = await db
      .select()
      .from(simsUnmappedDlcs)
      .orderBy(desc(simsUnmappedDlcs.releaseDate), desc(simsUnmappedDlcs.lastSeenAt));
    return ok(rows);
  } catch (error) {
    return fail(error);
  }
}
