import { fail, ok } from '@/app/api/_lib/api-response';
import { deleteAllSimsPacks } from '@/services/pack-sync.service';

export const dynamic = 'force-dynamic';

export async function DELETE() {
  try {
    const result = await deleteAllSimsPacks();
    return ok(result);
  } catch (error) {
    return fail(error);
  }
}
