import { eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { gameStringContexts } from '@/db/schema';
import { GAME_OBJECT_STRING_LIMIT, normalizeGameStringKey, type GameObjectString, type GameStringContextInput } from '@/lib/game-string-context';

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

/**
 * The strings of one game object (a moodlet, a trait, an interaction), a text used twice listed once.
 * shortcut: reads every context row (about 0.15 s), add a GIN index on contexts when this runs more than once per opened row.
 */
export async function getGameObjectStrings(className: string, name: string): Promise<GameObjectString[]> {
  if (!className || !name) return [];
  const rows = await db.execute<GameObjectString>(sql`
    select * from (
      select distinct on (s.string_key) t.id as "translationId", s.string_key as "stringKey", c.use->>'field' as field,
        t.english_text as "englishText", coalesce(t.vietnamese_text, '') as "vietnameseText"
      from game_string_contexts s
      cross join lateral jsonb_array_elements(s.contexts) with ordinality as c(use, n)
      join translations t on t.instance_id = s.string_key
      where s.contexts @> ${JSON.stringify([{ class: className, name }])}::jsonb
        and c.use->>'class' = ${className} and c.use->>'name' = ${name}
      order by s.string_key, t.dlc_tag is null, t.id, c.n
    ) strings
    order by field, "stringKey"
    limit ${GAME_OBJECT_STRING_LIMIT}`);
  return [...rows];
}

/** Game build the string contexts were read from, e.g. "1.130.60.1030"; null before the first load. */
export async function getLoadedGameVersion(): Promise<string | null> {
  const [row] = await db
    .select({ version: sql<string | null>`max(${gameStringContexts.gameVersion})` })
    .from(gameStringContexts);
  return row?.version ?? null;
}
