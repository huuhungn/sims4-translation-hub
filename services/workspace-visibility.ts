// Kept apart from workspace.service.ts so it loads without the database or env (the CI test imports it).
// "Visibility" ranks how often a player meets a string, so reviewers can re-check the most seen strings first. It is a
// deterministic score from data the hub already stores: the pack, where the game uses the string key
// (game_string_contexts, read from the installed game), and the English text. Higher means more visible.
// scoreStringVisibility is the readable rule; buildVisibilityScoreSql is its SQL twin for ORDER BY, and both read
// VISIBILITY_WEIGHTS. npm run check:visibility-sql-parity runs the fixtures through real Postgres.
import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';

// Weights are code constants, so they go into the SQL text as literals instead of bound parameters.
const num = (n: number) => sql.raw(String(n));

export const WORKSPACE_SORTS = ['default', 'visibility'] as const;
export type WorkspaceSort = (typeof WORKSPACE_SORTS)[number];

/** The one place to tune the ranking. Each part is added to the score. */
export const VISIBILITY_WEIGHTS = {
  /**
   * First regex the pack key matches wins; any other key (a mod, even one named like EPIC_Mod) adds nothing. Official
   * pack keys are exactly the DLC tags: BASE_GAME and EP/GP/SP plus a number. Base game is seen by everyone.
   */
  packs: [
    { pattern: '^BASE_GAME$', weight: 40 },
    { pattern: '^EP[0-9]+$', weight: 25 },
    { pattern: '^GP[0-9]+$', weight: 15 },
    { pattern: '^SP[0-9]+$', weight: 5 },
  ],
  /**
   * What the game does with the string. One tier per string: the first whose test any game use passes. `field` is the
   * field the string sits in (case-insensitive regex), `not` excludes uses. The last tier has no test and takes any
   * use, so a string that is only ever a description ranks below one shown as a label or a message.
   */
  useTiers: [
    { weight: 60, field: 'name|title' }, // interaction, buff, trait and object names: pie menus, moodlets, catalogs
    { weight: 50, field: 'text|tooltip|reason', not: 'description' }, // notifications, dialogs, tooltips
    { weight: 40, not: 'description' }, // used by the game in some other way
    { weight: 30 }, // only used as a description
  ] as ReadonlyArray<{ weight: number; field?: string; not?: string }>,
  /** The game never uses the key (or it is not in the context data yet), e.g. strings of mods. */
  noGameUse: 15,
  /** One point per place the game uses the key, up to this many: shared strings are seen more often. */
  perUseCap: 6,
  /** Short text is a label or a name; the shortest class that fits adds its weight. */
  shortText: [
    { maxChars: 30, weight: 10 },
    { maxChars: 120, weight: 5 },
  ],
  /** Text like `Something_EP03_Foo_01` is an internal name the player never reads; subtracted, big enough to put them last. */
  internalNamePenalty: 100,
};

const INTERNAL_NAME = /^[A-Za-z0-9]+(_[A-Za-z0-9]+)+$/;

/**
 * The visibility sort pages by row offset, and its cursor is that offset as digits. Anything else, or a number too big
 * for a page of a real list (1e20 overflows Postgres OFFSET), is ignored and the page number decides the offset.
 */
export function parseVisibilityOffset(cursor: string | undefined): number | null {
  return cursor !== undefined && /^[0-9]{1,8}$/.test(cursor) ? Number(cursor) : null;
}

export interface VisibilityInput {
  /** Pack key such as BASE_GAME, EP03, GP05, SP12. */
  scope: string;
  text: string;
  /** Where the game uses the string key; null when the key is not in game_string_contexts. */
  uses: ReadonlyArray<{ field: string }> | null;
}

export function scoreStringVisibility({ scope, text, uses }: VisibilityInput): number {
  const w = VISIBILITY_WEIGHTS;
  let score = w.packs.find((pack) => new RegExp(pack.pattern).test(scope))?.weight ?? 0;
  if (!uses || uses.length === 0) {
    score += w.noGameUse;
  } else {
    const tier = w.useTiers.find((t) =>
      uses.some((use) => (!t.field || new RegExp(t.field, 'i').test(use.field)) && (!t.not || !new RegExp(t.not, 'i').test(use.field)))
    );
    score += (tier?.weight ?? 0) + Math.min(uses.length, w.perUseCap);
  }
  const length = [...text].length;
  score += w.shortText.find((short) => length <= short.maxChars)?.weight ?? 0;
  if (INTERNAL_NAME.test(text)) score -= w.internalNamePenalty;
  return score;
}

function jsonPathForTier(tier: { field?: string; not?: string }): string {
  const tests = [
    tier.field ? `@.field like_regex "${tier.field}" flag "i"` : null,
    tier.not ? `!(@.field like_regex "${tier.not}" flag "i")` : null,
  ].filter(Boolean);
  return `$[*] ? (${tests.join(' && ')})`;
}

/**
 * SQL twin of scoreStringVisibility for ORDER BY: `scope` and `text` are the row's pack key and English text, `contexts`
 * is game_string_contexts.contexts of the row's string key, so the query must LEFT JOIN that table (a join on its
 * primary key; Postgres drops it from queries that do not sort by this score).
 */
export function buildVisibilityScoreSql({ scope, text, contexts }: { scope: SQLWrapper; text: SQLWrapper; contexts: SQLWrapper }): SQL {
  const w = VISIBILITY_WEIGHTS;
  const packs = sql.join(
    w.packs.map((pack) => sql`when ${scope} ~ ${pack.pattern} then ${num(pack.weight)}`),
    sql` `
  );
  // The last tier takes any use, so it is the else branch.
  const tiers = sql.join(
    w.useTiers.slice(0, -1).map((tier) => sql`when jsonb_path_exists(${contexts}, ${jsonPathForTier(tier)}::jsonpath) then ${num(tier.weight)}`),
    sql` `
  );
  const lastTier = w.useTiers[w.useTiers.length - 1];
  const uses = sql`(case when coalesce(jsonb_array_length(${contexts}), 0) = 0 then ${num(w.noGameUse)}
    else (case ${tiers} else ${num(lastTier.weight)} end) + least(jsonb_array_length(${contexts}), ${num(w.perUseCap)}) end)`;
  const shorts = sql.join(
    w.shortText.map((short) => sql`when char_length(${text}) <= ${num(short.maxChars)} then ${num(short.weight)}`),
    sql` `
  );
  return sql`((case ${packs} else 0 end) + ${uses} + (case ${shorts} else 0 end)
    - (case when ${text} ~ ${INTERNAL_NAME.source} then ${num(w.internalNamePenalty)} else 0 end))`;
}
