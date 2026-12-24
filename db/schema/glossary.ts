import {
  pgTable,
  serial,
  uuid,
  text,
  boolean,
  timestamp,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { projects } from './projects';

export const glossary = pgTable(
  'glossary',
  {
    id: serial('id').primaryKey(),
    projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
    englishTerm: text('english_term').notNull(),
    vietnameseTerm: text('vietnamese_term').notNull(),
    rulesContext: text('rules_context'),
    isLocked: boolean('is_locked').notNull().default(true),
    status: text('status').$type<'accepted' | 'excluded'>().notNull().default('accepted'),
    excludedReason: text('excluded_reason'),
    acceptVariants: text('accept_variants').array().notNull().default(sql`'{}'::text[]`),
    sourceVariants: text('source_variants').array().notNull().default(sql`'{}'::text[]`),
    excludePattern: text('exclude_pattern'),
    caseSensitive: boolean('case_sensitive').notNull().default(false),
    ambiguous: boolean('ambiguous').notNull().default(false),
    createdBy: text('created_by').notNull().default('system'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_glossary_project_english').on(table.projectId, table.englishTerm),
    index('idx_glossary_project_id').on(table.projectId),
    index('idx_glossary_english_term').on(table.englishTerm),
    index('idx_glossary_vietnamese_term').on(table.vietnameseTerm),
    index('idx_glossary_english_term_trgm').using('gin', table.englishTerm.op('gin_trgm_ops')),
    index('idx_glossary_vietnamese_term_trgm').using('gin', table.vietnameseTerm.op('gin_trgm_ops')),
  ]
);

export type GlossaryEntry = typeof glossary.$inferSelect;
export type NewGlossaryEntry = typeof glossary.$inferInsert;
