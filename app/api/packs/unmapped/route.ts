import { ok, fail } from '@/app/api/_lib/api-response';
import { listUnmappedDlcs } from '@/services/unmapped-dlc.service';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return ok(await listUnmappedDlcs());
  } catch (error) {
    return fail(error);
  }
}
