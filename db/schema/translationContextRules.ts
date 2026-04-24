import {
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import type { DlcRuleType } from '@/types';

export type TranslationContextRuleProvenance = 'manual' | 'xml_import';

export const translationContextRules = pgTable(
  'translation_context_rules',
  {
    id: serial('id').primaryKey(),
    ruleType: text('rule_type').$type<DlcRuleType>().notNull(),
    pattern: text('pattern').notNull(),
    dlcTag: text('dlc_tag'),
    categoryTag: text('category_tag'),
    priority: integer('priority').notNull().default(100),
    provenance: text('provenance').$type<TranslationContextRuleProvenance>().notNull().default('manual'),
    sourceLabel: text('source_label'),
    notes: text('notes'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => sql`now()`),
  },
  (table) => [
    index('idx_translation_context_rules_type_priority').on(table.ruleType, table.priority),
    index('idx_translation_context_rules_active').on(table.isActive),
    index('idx_translation_context_rules_dlc_tag').on(table.dlcTag),
  ]
);

export type TranslationContextRule = typeof translationContextRules.$inferSelect;
export type NewTranslationContextRule = typeof translationContextRules.$inferInsert;
