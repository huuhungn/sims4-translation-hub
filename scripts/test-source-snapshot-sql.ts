// The source snapshot subqueries must name the outer translations row explicitly in every query shape.
import assert from 'node:assert/strict';
import { eq } from 'drizzle-orm';
import { PgDialect, QueryBuilder } from 'drizzle-orm/pg-core';
import { translations } from '@/db/schema';
import { currentSourceHashAtReviewSql, currentSourceTextAtReviewSql } from '@/services/source-snapshot.service';

const selectSql = new QueryBuilder()
  .select({ text: currentSourceTextAtReviewSql(), hash: currentSourceHashAtReviewSql() })
  .from(translations)
  .toSQL().sql;

for (const column of ['source_id', 'file_id', 'instance_id', 'source_scope_kind', 'source_scope_key']) {
  assert.ok(selectSql.includes(`= "translations"."${column}"`), `select binds ${column} to the outer row`);
  assert.ok(!selectSql.includes(`= "${column}"`), `select has no unqualified ${column}`);
}

const dialect = new PgDialect();
const updateSql = dialect.sqlToQuery(
  dialect.buildUpdateQuery({
    table: translations,
    set: { sourceTextAtLastReview: currentSourceTextAtReviewSql() },
    where: eq(translations.id, 1),
    withList: undefined,
  } as unknown as Parameters<PgDialect['buildUpdateQuery']>[0])
).sql;
assert.ok(updateSql.includes('= "translations"."file_id"'), 'update binds file_id to the outer row');

console.log('source snapshot SQL: ok');
