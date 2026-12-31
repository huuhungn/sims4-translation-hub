import { fail, ok } from '@/app/api/_lib/api-response';
import { deleteUnmappedDlc } from '@/services/unmapped-dlc.service';

export const dynamic = 'force-dynamic';

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id: idParam } = await context.params;
    const id = parseInt(idParam, 10);
    if (isNaN(id)) throw new Error('Invalid ID');

    return ok(await deleteUnmappedDlc(id));
  } catch (error) {
    return fail(error);
  }
}
