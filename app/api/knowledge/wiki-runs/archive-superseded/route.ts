import { fail, ok } from '@/app/api/_lib/api-response';
import { archiveSupersededWikiRuns } from '@/services/wiki-run-archive.service';

export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    return ok(await archiveSupersededWikiRuns({ dryRun: false }));
  } catch (error) {
    return fail(error);
  }
}
