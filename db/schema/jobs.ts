import {
  pgTable,
  serial,
  text,
  integer,
  timestamp,
  jsonb,
  pgEnum,
  index,
} from 'drizzle-orm/pg-core';
import type { EvaluationResult } from '@/types';

/**
 * Evaluation job lifecycle status.
 * Jobs flow: queued → processing → completed | failed
 * Failed jobs are retried up to 3 times before staying in 'failed'.
 */
export const evaluationJobStatusEnum = pgEnum('evaluation_job_status', [
  'queued',
  'processing',
  'completed',
  'failed',
]);

/**
 * Evaluation job tracking table. Each row represents a single
 * AI evaluation task managed by the BullMQ queue.
 *
 * Persisting jobs in PostgreSQL (in addition to Redis) provides:
 * - Durable history after Redis eviction
 * - Dashboard queryability for the HITL review UI
 * - Audit trail for which translations were evaluated and when
 */
export const evaluationJobs = pgTable(
  'evaluation_jobs',
  {
    id: serial('id').primaryKey(),

    /** The InstanceID being evaluated */
    instanceId: text('instance_id').notNull(),

    /** Groups multiple jobs triggered in a single batch run */
    batchId: text('batch_id'),

    /** Current processing state */
    status: evaluationJobStatusEnum('status').default('queued').notNull(),

    /** Structured evaluation result (populated on completion) */
    result: jsonb('result').$type<EvaluationResult>(),

    /** Error message if the job failed */
    error: text('error'),

    /** Number of processing attempts (for retry tracking) */
    attempts: integer('attempts').default(0).notNull(),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_jobs_batch_id').on(table.batchId),
    index('idx_jobs_status').on(table.status),
    index('idx_jobs_instance_id').on(table.instanceId),
  ]
);

export type EvaluationJob = typeof evaluationJobs.$inferSelect;
export type NewEvaluationJob = typeof evaluationJobs.$inferInsert;
