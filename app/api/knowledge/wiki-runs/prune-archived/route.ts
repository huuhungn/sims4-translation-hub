import { z } from 'zod';
import { fail, ok, parseJson } from '@/app/api/_lib/api-response';
import { pruneArchivedWikiRuns } from '@/services/wiki-run-archive.service';

export const dynamic = 'force-dynamic';

const pruneSchema = z.object({
  dryRun: z.boolean().optional().default(true),
  confirm: z.string().optional(),
  olderThanDays: z.number().int().min(1).max(3650).optional().default(30),
  keepRecentDeltas: z.number().int().min(1).max(50).optional().default(5),
});

export async function POST(request: Request) {
  try {
    const body = await parseJson(request, pruneSchema);
    const dryRun = body.dryRun !== false;
    if (!dryRun && body.confirm !== 'PRUNE_ARCHIVED_WIKI_RUNS') {
      return ok({
        dryRun: true,
        refused: true,
        message: 'Prune requires confirm: "PRUNE_ARCHIVED_WIKI_RUNS".',
      });
    }

    return ok(await pruneArchivedWikiRuns({
      dryRun,
      olderThanDays: body.olderThanDays,
      keepRecentDeltas: body.keepRecentDeltas,
    }));
  } catch (error) {
    return fail(error);
  }
}
