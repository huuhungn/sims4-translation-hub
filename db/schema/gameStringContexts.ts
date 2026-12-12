import { integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

export interface GameStringUse {
  pack: string;
  /**
   * tuning = combined XML tuning, simdata = binary tuning tables, catalog = Build/Buy object name or description,
   * or (field "catalog_text") text of a Build/Buy or CAS catalog entry whose class names the entry kind
   */
  kind: 'tuning' | 'simdata' | 'catalog';
  class: string;
  type: string;
  name: string;
  /** Last field names on the path to the string key, e.g. "buff_name" or "notification/text" */
  field: string;
}

/**
 * Where the game itself uses each string key, read from the installed game's own packages
 * (scripts/etl/extract_tuning_context.py), plus gender slots that other locales branch on.
 * Replaced as a whole by scripts/etl/load-string-contexts.ts after each game update.
 */
export const gameStringContexts = pgTable('game_string_contexts', {
  /** "0x" + 8 upper-case hex digits, the same form as translations.instance_id */
  stringKey: text('string_key').primaryKey(),
  contexts: jsonb('contexts').$type<GameStringUse[]>().notNull().default([]),
  /** Sim slots (the n of {Mn.}/{Fn.}) that other locales split by gender while English does not */
  genderSlots: integer('gender_slots').array().notNull().default([]),
  genderLocales: text('gender_locales').array().notNull().default([]),
  gameVersion: text('game_version').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export type GameStringContext = typeof gameStringContexts.$inferSelect;
export type NewGameStringContext = typeof gameStringContexts.$inferInsert;
