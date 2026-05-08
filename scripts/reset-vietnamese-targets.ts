import { sql } from 'drizzle-orm';
import { loadLocalEnvFile } from '../lib/load-local-env';

const CONFIRM_TOKEN = 'RESET_VIETNAMESE_TARGETS';

async function main() {
  const confirmArg = process.argv.find((arg) => arg.startsWith('--confirm='));
  const confirmValue = confirmArg?.slice('--confirm='.length);

  if (confirmValue !== CONFIRM_TOKEN) {
    console.error(
      [
        'Refusing to reset Vietnamese target data without explicit confirmation.',
        `Run: npx tsx scripts/reset-vietnamese-targets.ts --confirm=${CONFIRM_TOKEN}`,
        'This deletes target translations, suggestions, versions, and semantic memories only.',
        'It does not delete English dictionary/source rows.',
      ].join('\n')
    );
    process.exit(1);
  }

  loadLocalEnvFile();
  const { db } = await import('../db');

  const [result] = (await db.execute(sql`
    with target as (
      select id
      from "translations"
      where "target_locale" = 'Vietnamese'
    ),
    deleted_semantic_memory as (
      delete from "semantic_translation_memory"
      where "translation_id" in (select id from target)
      returning id
    ),
    deleted_suggestions as (
      delete from "translation_suggestions"
      where "translation_id" in (select id from target)
      returning id
    ),
    deleted_versions as (
      delete from "translation_versions"
      where "translation_id" in (select id from target)
      returning id
    ),
    deleted_translations as (
      delete from "translations"
      where id in (select id from target)
      returning id
    )
    select
      (select count(*)::int from deleted_semantic_memory) as semantic_memory_deleted,
      (select count(*)::int from deleted_suggestions) as suggestions_deleted,
      (select count(*)::int from deleted_versions) as versions_deleted,
      (select count(*)::int from deleted_translations) as translations_deleted;
  `)) as Array<{
    semantic_memory_deleted: number;
    suggestions_deleted: number;
    versions_deleted: number;
    translations_deleted: number;
  }>;

  console.log('[reset-vietnamese-targets] Completed.');
  console.table(result);
}

main().catch((error) => {
  console.error('[reset-vietnamese-targets] Failed.', error);
  process.exit(1);
});
