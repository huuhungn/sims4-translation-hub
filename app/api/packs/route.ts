import { z } from 'zod';
import { fail, ok } from '@/lib/api-response';
import { listSimsPacks, type PackSortDirection, type PackSortKey } from '@/services/pack-sync.service';
import { simsPackTypeEnum } from '@/db/schema';

export const dynamic = 'force-dynamic';

const querySchema = z.object({
  q: z.string().optional(),
  packType: z.enum(['all', ...simsPackTypeEnum.enumValues]).optional(),
  sort: z.enum(['releaseDate', 'name', 'packCode', 'packType']).optional(),
  direction: z.enum(['asc', 'desc']).optional(),
});

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const parsed = querySchema.parse({
      q: url.searchParams.get('q') ?? undefined,
      packType: url.searchParams.get('packType') ?? undefined,
      sort: url.searchParams.get('sort') ?? undefined,
      direction: url.searchParams.get('direction') ?? undefined,
    });

    const result = await listSimsPacks({
      q: parsed.q,
      packType: parsed.packType,
      sort: parsed.sort as PackSortKey | undefined,
      direction: parsed.direction as PackSortDirection | undefined,
    });

    return ok(result);
  } catch (error) {
    return fail(error);
  }
}
