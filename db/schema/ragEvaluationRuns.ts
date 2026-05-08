import {
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const ragEvaluationRuns = pgTable(
  'rag_evaluation_runs',
  {
    id: serial('id').primaryKey(),
    retrievalVersion: text('retrieval_version').notNull(),
    modelName: text('model_name'),
    embeddingModel: text('embedding_model'),
    requestedLimit: integer('requested_limit').notNull().default(0),
    evaluatedCases: integer('evaluated_cases').notNull().default(0),
    seededCases: integer('seeded_cases').notNull().default(0),
    persistedTraces: integer('persisted_traces').notNull().default(0),
    metrics: jsonb('metrics').$type<Record<string, unknown>>().notNull().default({}),
    samples: jsonb('samples').$type<Record<string, unknown>[]>().notNull().default([]),
    warnings: jsonb('warnings').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_rag_evaluation_runs_version').on(table.retrievalVersion),
    index('idx_rag_evaluation_runs_created_at').on(table.createdAt),
  ]
);

export type RagEvaluationRun = typeof ragEvaluationRuns.$inferSelect;
export type NewRagEvaluationRun = typeof ragEvaluationRuns.$inferInsert;
