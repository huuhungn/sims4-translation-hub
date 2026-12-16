import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { PROTECTED_STATUS_SQL_LIST } from '@/domain/translation-status';

// The SQL forms of the protected-status check. They sit outside domain/ because domain/ may not import drizzle.

export function protectedStatusSql(column: SQLWrapper): SQL {
  return sql`${column} in ${sql.raw(PROTECTED_STATUS_SQL_LIST)}`;
}

export function unprotectedStatusSql(column: SQLWrapper): SQL {
  return sql`${column} not in ${sql.raw(PROTECTED_STATUS_SQL_LIST)}`;
}
