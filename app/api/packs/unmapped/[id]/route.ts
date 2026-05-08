import { fail, ok } from '@/lib/api-response';
import { db } from '@/db';
import { eq } from 'drizzle-orm';
import { simsUnmappedDlcs } from '@/db/schema';
import { NotFoundError } from '@/lib/errors';

export const dynamic = 'force-dynamic';

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id: idParam } = await context.params;
    const id = parseInt(idParam, 10);
    if (isNaN(id)) throw new Error('Invalid ID');

    const [deleted] = await db
      .delete(simsUnmappedDlcs)
      .where(eq(simsUnmappedDlcs.id, id))
      .returning();

    if (!deleted) throw new NotFoundError('Unmapped DLC', id);

    return ok({ deletedId: deleted.id });
  } catch (error) {
    return fail(error);
  }
}
