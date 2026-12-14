import assert from 'node:assert/strict';

process.env.SKIP_ENV_VALIDATION = '1';

async function main() {
  const { glossaryImpactRowsQuery } = await import('../services/glossary-impact-audit.service');

  // Impact counts use the source export checks (#77, #90), not the english_text kept from the last edit.
  for (const [label, query] of [
    ['term prefilter', glossaryImpactRowsQuery(['kitchen', 'sink'], null)],
    ['status filter', glossaryImpactRowsQuery(['kitchen'], ['approved'])],
  ] as const) {
    const querySql = query.toSQL().sql;
    assert.ok(querySql.includes('"lot51_string_sources"'), `${label} reads the Lot51 source text`);
    assert.ok(querySql.includes('"project_source_strings"'), `${label} reads the project source text`);
    assert.ok(querySql.includes('= "translations"."file_id"'), `${label} source lookup binds to the outer row`);
  }

  // The term prefilter matches the same source text it later classifies, once per term.
  const prefilterSql = glossaryImpactRowsQuery(['kitchen', 'sink'], null).toSQL();
  const whereSql = prefilterSql.sql.slice(prefilterSql.sql.indexOf(' where '));
  assert.equal(whereSql.split(' ilike ').length - 1, 2, 'one ilike per prefilter term');
  assert.ok(whereSql.includes('"lot51_string_sources"'), 'prefilter matches the source text');
  assert.equal(whereSql.includes('"translations"."english_text" ilike'), false, 'prefilter no longer matches english_text alone');
  assert.deepEqual(prefilterSql.params.slice(-2), ['%kitchen%', '%sink%']);

  console.log('glossary impact source tests passed.');
}

void main();
