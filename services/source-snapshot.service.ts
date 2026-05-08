import { sql } from 'drizzle-orm';
import { lot51StringSources, projectSourceStrings, translations } from '@/db/schema';

export function currentSourceTextAtReviewSql() {
  return sql<string | null>`coalesce(
    (
      select ${lot51StringSources.value}
      from ${lot51StringSources}
      where ${lot51StringSources.id} = ${translations.sourceId}
      limit 1
    ),
    (
      select ${projectSourceStrings.text}
      from ${projectSourceStrings}
      where ${projectSourceStrings.fileId} = ${translations.fileId}
        and ${projectSourceStrings.instanceId} = ${translations.instanceId}
        and ${projectSourceStrings.sourceScopeKind} = ${translations.sourceScopeKind}
        and ${projectSourceStrings.sourceScopeKey} = ${translations.sourceScopeKey}
      order by case when ${projectSourceStrings.sourceLocale} in ('English', 'en', 'en-US') then 0 else 1 end,
        ${projectSourceStrings.updatedAt} desc
      limit 1
    ),
    ${translations.englishText}
  )`;
}

export function currentSourceHashAtReviewSql() {
  return sql<string | null>`coalesce(
    (
      select ${lot51StringSources.contentHash}
      from ${lot51StringSources}
      where ${lot51StringSources.id} = ${translations.sourceId}
      limit 1
    ),
    (
      select ${projectSourceStrings.contentHash}
      from ${projectSourceStrings}
      where ${projectSourceStrings.fileId} = ${translations.fileId}
        and ${projectSourceStrings.instanceId} = ${translations.instanceId}
        and ${projectSourceStrings.sourceScopeKind} = ${translations.sourceScopeKind}
        and ${projectSourceStrings.sourceScopeKey} = ${translations.sourceScopeKey}
      order by case when ${projectSourceStrings.sourceLocale} in ('English', 'en', 'en-US') then 0 else 1 end,
        ${projectSourceStrings.updatedAt} desc
      limit 1
    ),
    ${translations.sourceContentHashAtLastEdit}
  )`;
}

export function currentSourceReviewSnapshotSql() {
  return {
    sourceTextAtLastReview: currentSourceTextAtReviewSql(),
    sourceContentHashAtLastEdit: currentSourceHashAtReviewSql(),
  };
}
