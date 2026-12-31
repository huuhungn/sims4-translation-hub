import { ok, fail } from '@/app/api/_lib/api-response';
import { getRagHealthReport } from '@/services/rag-health.service';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return ok(await getRagHealthReport());
  } catch (error) {
    return fail(error);
  }
}
