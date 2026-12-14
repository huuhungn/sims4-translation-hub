import { sql } from 'drizzle-orm';
import { lot51StringSources, projectSourceStrings, translations } from '@/db/schema';

// In a select list Drizzle writes columns without their table, so an outer "file_id" inside the subquery would bind to
// project_source_strings itself and match any row. Name the outer row's table explicitly.
const outer = (column: { name: string }) => sql`${sql.identifier('translations')}.${sql.identifier(column.name)}`;

export function currentSourceTextAtReviewSql() {
  return sql<string | null>`coalesce(
    (
      select ${lot51StringSources.value}
      from ${lot51StringSources}
      where ${lot51StringSources.id} = ${outer(translations.sourceId)}
      limit 1
    ),
    (
      select ${projectSourceStrings.text}
      from ${projectSourceStrings}
      where ${projectSourceStrings.fileId} = ${outer(translations.fileId)}
        and ${projectSourceStrings.instanceId} = ${outer(translations.instanceId)}
        and ${projectSourceStrings.sourceScopeKind} = ${outer(translations.sourceScopeKind)}
        and ${projectSourceStrings.sourceScopeKey} = ${outer(translations.sourceScopeKey)}
      order by case when ${projectSourceStrings.sourceLocale} in ('English', 'en', 'en-US') then 0 else 1 end,
        ${projectSourceStrings.updatedAt} desc
      limit 1
    ),
    ${outer(translations.englishText)}
  )`;
}

export function currentSourceHashAtReviewSql() {
  return sql<string | null>`coalesce(
    (
      select ${lot51StringSources.contentHash}
      from ${lot51StringSources}
      where ${lot51StringSources.id} = ${outer(translations.sourceId)}
      limit 1
    ),
    (
      select ${projectSourceStrings.contentHash}
      from ${projectSourceStrings}
      where ${projectSourceStrings.fileId} = ${outer(translations.fileId)}
        and ${projectSourceStrings.instanceId} = ${outer(translations.instanceId)}
        and ${projectSourceStrings.sourceScopeKind} = ${outer(translations.sourceScopeKind)}
        and ${projectSourceStrings.sourceScopeKey} = ${outer(translations.sourceScopeKey)}
      order by case when ${projectSourceStrings.sourceLocale} in ('English', 'en', 'en-US') then 0 else 1 end,
        ${projectSourceStrings.updatedAt} desc
      limit 1
    ),
    ${outer(translations.sourceContentHashAtLastEdit)}
  )`;
}

export function currentSourceReviewSnapshotSql() {
  return {
    sourceTextAtLastReview: currentSourceTextAtReviewSql(),
    sourceContentHashAtLastEdit: currentSourceHashAtReviewSql(),
  };
}
