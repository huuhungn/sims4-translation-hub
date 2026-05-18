import { fail, ok } from '@/lib/api-response';
import { archiveSupersededWikiRuns } from '@/services/wiki-run-archive.service';

export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    return ok(await archiveSupersededWikiRuns({ dryRun: false }));
  } catch (error) {
    return fail(error);
  }
}
