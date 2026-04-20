import {
  pgTable,
  serial,
  text,
  integer,
  timestamp,
  jsonb,
  index,
} from 'drizzle-orm/pg-core';

/**
 * Audit log for tracking all significant actions within the system.
 * Provides accountability for both AI and human decisions, enabling
 * the HITL dashboard to display a complete action history.
 *
 * Example actions:
 * - "translation.approved"  (by: system, entity: translations/42)
 * - "translation.overridden" (by: admin, entity: translations/42)
 * - "evaluation.completed"   (by: system, entity: evaluation_jobs/7)
 * - "memory.created"         (by: admin, entity: translation_memory/3)
 */
export const auditLog = pgTable(
  'audit_log',
  {
    id: serial('id').primaryKey(),

    /** Action identifier (e.g., "translation.approved") */
    action: text('action').notNull(),

    /** The table/entity type affected */
    entityType: text('entity_type').notNull(),

    /** Primary key of the affected row */
    entityId: integer('entity_id'),

    /** Flexible details about the action (old/new values, context) */
    details: jsonb('details').$type<Record<string, unknown>>(),

    /** Who performed the action: "system", "worker", or admin username */
    performedBy: text('performed_by').notNull().default('system'),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_audit_entity').on(table.entityType, table.entityId),
    index('idx_audit_action').on(table.action),
    index('idx_audit_created_at').on(table.createdAt),
  ]
);

export type AuditLogEntry = typeof auditLog.$inferSelect;
export type NewAuditLogEntry = typeof auditLog.$inferInsert;
