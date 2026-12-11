import { eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { gameStringContexts } from '@/db/schema';
import { normalizeGameStringKey, type GameStringContextInput } from '@/lib/game-string-context';

export async function getGameStringContext(instanceId: string): Promise<GameStringContextInput | null> {
  const key = normalizeGameStringKey(instanceId);
  if (!key) return null;
  const [row] = await db
    .select({
      contexts: gameStringContexts.contexts,
      genderSlots: gameStringContexts.genderSlots,
      genderLocales: gameStringContexts.genderLocales,
    })
    .from(gameStringContexts)
    .where(eq(gameStringContexts.stringKey, key))
    .limit(1);
  return row ?? null;
}

/** Game build the string contexts were read from, e.g. "1.130.60.1030"; null before the first load. */
export async function getLoadedGameVersion(): Promise<string | null> {
  const [row] = await db
    .select({ version: sql<string | null>`max(${gameStringContexts.gameVersion})` })
    .from(gameStringContexts);
  return row?.version ?? null;
}
