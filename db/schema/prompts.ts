import { pgTable, text, timestamp, varchar, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/**
 * Stores dynamic AI prompt templates for different models.
 * Allows tweaking evaluation and generative fallback prompts
 * without redeploying the code.
 */
export const promptTemplates = pgTable('prompt_templates', {
  id: uuid('id').defaultRandom().primaryKey(),
  
  // E.g., 'nous-hermes2:latest', 'gemma:7b'
  modelName: varchar('model_name', { length: 255 }).notNull().unique(),
  
  // Prompt for evaluating multiple Vietnamese translation candidates
  evaluationPrompt: text('evaluation_prompt').notNull(),
  
  // Prompt for generating a brand new translation from scratch
  fallbackPrompt: text('fallback_prompt').notNull(),
  
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at')
    .defaultNow()
    .notNull()
    .$onUpdateFn(() => sql`now()`),
});

export type PromptTemplateRow = typeof promptTemplates.$inferSelect;
export type NewPromptTemplate = typeof promptTemplates.$inferInsert;
