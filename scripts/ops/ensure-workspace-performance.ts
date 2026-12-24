import '../../lib/env-loader-config';
import { printDbTarget } from '../../lib/env-loader';
import { parseFlags } from './_lib/cli';

import postgres from 'postgres';

const INDEX_STATEMENTS = [
  {
    name: 'idx_lot51_string_sources_value_trgm',
    sql: 'create index concurrently if not exists idx_lot51_string_sources_value_trgm on lot51_string_sources using gin (value gin_trgm_ops)',
  },
  {
    name: 'idx_lot51_string_sources_instance_id_trgm',
    sql: 'create index concurrently if not exists idx_lot51_string_sources_instance_id_trgm on lot51_string_sources using gin (instance_id gin_trgm_ops)',
  },
  {
    name: 'idx_translations_string_key_trgm',
    sql: 'create index concurrently if not exists idx_translations_string_key_trgm on translations using gin (string_key gin_trgm_ops)',
  },
  {
    name: 'idx_translations_english_text_trgm',
    sql: 'create index concurrently if not exists idx_translations_english_text_trgm on translations using gin (english_text gin_trgm_ops)',
  },
  {
    name: 'idx_translations_vietnamese_text_trgm',
    sql: 'create index concurrently if not exists idx_translations_vietnamese_text_trgm on translations using gin (vietnamese_text gin_trgm_ops)',
  },
  {
    name: 'idx_translations_ai_suggestion_trgm',
    sql: 'create index concurrently if not exists idx_translations_ai_suggestion_trgm on translations using gin (ai_suggestion gin_trgm_ops)',
  },
] as const;

const ANALYZE_TABLES = [
  'lot51_string_sources',
  'translations',
  'translation_suggestions',
  'project_files',
] as const;

async function main() {
  parseFlags(process.argv.slice(2), []);
  printDbTarget();
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required.');
  }

  const sql = postgres(process.env.DATABASE_URL, { max: 1 });
  try {
    await sql.unsafe('create extension if not exists pg_trgm');

    for (const index of INDEX_STATEMENTS) {
      const startedAt = Date.now();
      await sql.unsafe(index.sql);
      console.log(`ensured ${index.name} in ${Date.now() - startedAt}ms`);
    }

    for (const table of ANALYZE_TABLES) {
      const startedAt = Date.now();
      await sql.unsafe(`analyze ${table}`);
      console.log(`analyzed ${table} in ${Date.now() - startedAt}ms`);
    }

    const stats = await sql`
      select relname, n_live_tup, n_dead_tup, last_analyze
      from pg_stat_user_tables
      where relname in ${sql(ANALYZE_TABLES)}
      order by relname
    `;
    console.table(stats);
  } finally {
    await sql.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
