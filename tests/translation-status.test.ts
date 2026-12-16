// W5-03: the protected-status module and its SQL helpers. The SQL cases render the old hand-written copies next to
// the helpers with drizzle's `.toSQL()`, so each replaced call site keeps its exact SQL text.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { translations } from '../db/schema';
import { isProtectedStatus, PROTECTED_STATUSES, PROTECTED_STATUS_SQL_LIST } from '../domain/translation-status';
import { protectedStatusSql, unprotectedStatusSql } from '../services/translation-status-sql';
import { TRANSLATION_STATUSES } from '../types';

const renderer = drizzle.mock();

test('PROTECTED_STATUSES is approved and human_edited, all real translation statuses', () => {
  assert.deepEqual([...PROTECTED_STATUSES], ['approved', 'human_edited']);
  for (const status of PROTECTED_STATUSES) assert.ok(TRANSLATION_STATUSES.includes(status), status);
});

test('isProtectedStatus is true only for the protected statuses', () => {
  for (const status of TRANSLATION_STATUSES) {
    assert.equal(isProtectedStatus(status), status === 'approved' || status === 'human_edited', status);
  }
  for (const value of [null, undefined, '', 'APPROVED', 'approved ', 'draft', 'not_translated']) {
    assert.equal(isProtectedStatus(value), false, String(value));
  }
});

test('PROTECTED_STATUS_SQL_LIST is the literal list the SQL copies used', () => {
  assert.equal(PROTECTED_STATUS_SQL_LIST, "('approved', 'human_edited')");
});

test('protectedStatusSql and unprotectedStatusSql render the old WHERE text with no parameters', () => {
  const pairs = [
    [sql`${translations.status} in ('approved', 'human_edited')`, protectedStatusSql(translations.status)],
    [sql`${translations.status} not in ('approved', 'human_edited')`, unprotectedStatusSql(translations.status)],
  ] as const;
  for (const [old, helper] of pairs) {
    const expected = renderer.select().from(translations).where(old).toSQL();
    const actual = renderer.select().from(translations).where(helper).toSQL();
    assert.deepEqual(actual, expected);
    assert.deepEqual(actual.params, []);
  }
  assert.match(
    renderer.select().from(translations).where(unprotectedStatusSql(translations.status)).toSQL().sql,
    / where "translations"\."status" not in \('approved', 'human_edited'\)$/
  );
});

test('the helpers keep the SQL text of the status CASE and the protected count filter', () => {
  const oldCase = sql`case
          when ${translations.status} in ('approved', 'human_edited')
            then ${translations.status}
          else 'ai_translated'
        end`;
  const newCase = sql`case
          when ${protectedStatusSql(translations.status)}
            then ${translations.status}
          else 'ai_translated'
        end`;
  const update = (status: typeof oldCase) =>
    renderer.update(translations).set({ status }).where(sql`${translations.id} = ${1}`).toSQL();
  assert.deepEqual(update(newCase), update(oldCase));

  // In a single-table select list drizzle writes a top-level column as "status" but a column inside a nested SQL
  // object as "translations"."status", so the count filter keeps the column at top level and inlines only the list.
  const oldCount = renderer
    .select({ protectedTotal: sql<number>`count(*) filter (where ${translations.status} in ('approved', 'human_edited'))` })
    .from(translations)
    .toSQL();
  const nestedCount = renderer
    .select({ protectedTotal: sql<number>`count(*) filter (where ${protectedStatusSql(translations.status)})` })
    .from(translations)
    .toSQL();
  assert.notDeepEqual(nestedCount, oldCount);
  const newCount = renderer
    .select({
      protectedTotal: sql<number>`count(*) filter (where ${translations.status} in ${sql.raw(PROTECTED_STATUS_SQL_LIST)})`,
    })
    .from(translations)
    .toSQL();
  assert.deepEqual(newCount, oldCount);
});
