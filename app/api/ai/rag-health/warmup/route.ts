import { fail, ok } from '@/app/api/_lib/api-response';
import { warmupRagOllamaModels } from '@/services/rag-health.service';

export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    return ok(await warmupRagOllamaModels());
  } catch (error) {
    return fail(error);
  }
}
