import { db } from '@/db';
import {
  translations,
  lot51StringSources,
  projectSourceStrings,
  projectFiles,
} from '@/db/schema';
import { and, eq, gt, ilike, inArray, isNotNull, isNull, ne, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { containsPattern } from '@/lib/like-pattern';
import type { ResolvedWorkspaceScope, TranslationStatus } from '@/types';
import type { WorkspaceDisplayStatus } from '@/contracts/workspace';
import { DEFAULT_LOCALE_NAME, getLocaleQueryValues, WORKSPACE_TARGET_LOCALE } from '@/lib/sims-reference';
import { buildReviewSignalWhere, type WorkspaceContentFilter } from '@/services/workspace-review-signal-sql';
import type { WorkspaceSort } from '@/services/workspace-visibility';

export type WorkspaceAiScoreFilter = 'all' | 'evaluated' | 'pending' | 'high_confidence' | 'low_confidence';

export interface WorkspaceListOptions {
  projectId?: string;
  fileId?: string;
  packs?: string[];
  status?: WorkspaceStatusFilter;
  sourceState?: WorkspaceSourceStateFilter;
  aiScore?: WorkspaceAiScoreFilter;
  content?: WorkspaceContentFilter;
  /** 'visibility' lists the strings players see most first; its cursor is the row offset. Default keeps the stored order. */
  sort?: WorkspaceSort;
  editorId?: string;
  search?: string;
  cursor?: string;
  page?: number;
  limit?: number;
  pageSize?: number;
  deferCounts?: boolean;
}

interface WorkspaceFilterScope {
  resolvedScope: ResolvedWorkspaceScope;
  status?: WorkspaceStatusFilter;
  sourceState?: WorkspaceSourceStateFilter;
  aiScore?: WorkspaceAiScoreFilter;
  content?: WorkspaceContentFilter;
  search?: string;
}

export type WorkspaceStatusFilter = TranslationStatus | WorkspaceDisplayStatus;
export type WorkspaceSourceStateFilter =
  | 'active'
  | 'missing'
  | 'changed'
  | 'new'
  | 'target_new'
  | 'target_changed'
  | 'target_candidate_added'
  | 'target_unchanged';

export function buildWorkspaceScopeWhere(scope: ResolvedWorkspaceScope) {
  return and(
    eq(translations.projectId, scope.projectId),
    eq(translations.fileId, scope.fileId),
    eq(translations.sourceScopeKind, scope.sourceScopeKind),
    eq(translations.sourceScopeKey, scope.sourceScopeKey)
  );
}

function anySuggestionExistsSql() {
  return sql`exists (
    select 1
    from "translation_suggestions" ts
    where ts."translation_id" = ${translations.id}
      and coalesce(ts."status", 'ready') = 'ready'
  )`;
}

function manualSuggestionExistsSql() {
  return sql`exists (
    select 1
    from "translation_suggestions" ts
    where ts."translation_id" = ${translations.id}
      and ts."source" = 'human'
      and coalesce(ts."status", 'ready') = 'ready'
      and ts."created_by" not like 'vietnamese-simple-import:%'
      and ts."created_by" not like 'dictionary-import:%'
  )`;
}

function aiProcessingExistsSql() {
  return sql`exists (
    select 1
    from "translation_suggestions" ts
    where ts."translation_id" = ${translations.id}
      and ts."source" = 'ai'
      and ts."status" = 'processing'
  )`;
}

function buildDisplayStatusSql() {
  const hasTargetText = sql`coalesce(${translations.vietnameseText}, '') <> ''`;
  const hasAiSuggestion = sql`coalesce(${translations.aiSuggestion}, '') <> ''`;

  return sql<WorkspaceDisplayStatus>`case
    when ${translations.id} is null then 'not_translated'
    when coalesce(${translations.vietnameseText}, '') = ''
      and coalesce(${translations.aiSuggestion}, '') = ''
      and not (${anySuggestionExistsSql()}) then 'not_translated'
    when ${translations.status} = 'approved' and ${hasTargetText} then 'approved'
    when ${translations.status} = 'needs_review' and ${hasTargetText} then 'needs_review'
    when ${translations.status} = 'human_edited' and ${hasTargetText} then 'draft'
    when ${manualSuggestionExistsSql()} then 'draft'
    when ${translations.status} = 'rejected' and ${hasTargetText} then 'rejected'
    when ${translations.status} = 'ai_translated' or ${hasAiSuggestion} then 'ai_suggested'
    else 'not_translated'
  end`;
}

function normalizeDisplayStatusFilter(status: WorkspaceStatusFilter): WorkspaceDisplayStatus {
  if (status === 'pending') return 'not_translated';
  if (status === 'human_edited') return 'draft';
  if (status === 'ai_translated') return 'ai_suggested';
  return status;
}

function buildDisplayStatusWhere(status: WorkspaceStatusFilter) {
  return sql`${buildDisplayStatusSql()} = ${normalizeDisplayStatusFilter(status)}`;
}

function buildDictionarySourceChangedWhere(scope: ResolvedWorkspaceScope) {
  return sql`(
    ${lot51StringSources.lastImportState} = 'changed'
    or exists (
      select 1
      from "translations" changed_translation
      where changed_translation."source_id" = ${lot51StringSources.id}
        and changed_translation."project_id" = ${scope.projectId}
        and changed_translation."file_id" = ${projectFiles.id}
        and changed_translation."target_locale" = ${WORKSPACE_TARGET_LOCALE}
        and changed_translation."source_scope_kind" = 'pack'
        and changed_translation."source_scope_key" = ${lot51StringSources.pack}
        and changed_translation."source_content_hash_at_last_edit" is not null
        and changed_translation."source_content_hash_at_last_edit" <> ${lot51StringSources.contentHash}
    )
  )`;
}

function buildDictionarySourceStateWhere(sourceState: WorkspaceSourceStateFilter, scope: ResolvedWorkspaceScope) {
  if (sourceState === 'changed') {
    return buildDictionarySourceChangedWhere(scope);
  }

  if (sourceState === 'new') {
    return eq(lot51StringSources.lastImportState, 'new');
  }

  if (sourceState.startsWith('target_')) {
    return eq(translations.lastTargetImportState, sourceState.replace(/^target_/, ''));
  }

  return eq(lot51StringSources.sourceLifecycle, sourceState);
}

function buildWorkspaceSourceStateWhere(sourceState: WorkspaceSourceStateFilter) {
  if (sourceState === 'changed') {
    return sql`(
      coalesce(${lot51StringSources.lastImportState}, ${projectSourceStrings.lastImportState}) = 'changed'
      or (
        ${translations.sourceContentHashAtLastEdit} is not null
        and coalesce(${lot51StringSources.contentHash}, ${projectSourceStrings.contentHash}) is not null
        and ${translations.sourceContentHashAtLastEdit} <> coalesce(${lot51StringSources.contentHash}, ${projectSourceStrings.contentHash})
      )
    )`;
  }

  if (sourceState === 'new') {
    return sql`coalesce(${lot51StringSources.lastImportState}, ${projectSourceStrings.lastImportState}) = 'new'`;
  }

  if (sourceState.startsWith('target_')) {
    return eq(translations.lastTargetImportState, sourceState.replace(/^target_/, ''));
  }

  return sql`coalesce(${lot51StringSources.sourceLifecycle}, ${projectSourceStrings.sourceLifecycle}, 'active') = ${sourceState}`;
}

export function buildAiScoreWhere(aiScore: WorkspaceAiScoreFilter) {
  const hasScore = sql`(
    ${translations.confidenceScore} is not null
    or exists (
      select 1
      from jsonb_array_elements(coalesce(${translations.candidateScores}, '[]'::jsonb)) as score_item(value)
      where coalesce(score_item.value ->> 'scoreStatus', 'scored') <> 'not_scored'
    )
  )`;
  const scorePercent = sql<number | null>`coalesce(
    (
      select max(
        case
          when score_item.value ? 'absoluteScore'
            then nullif(score_item.value ->> 'absoluteScore', '')::numeric
          when score_item.value ? 'scorePercent'
            then nullif(score_item.value ->> 'scorePercent', '')::numeric
          when score_item.value ? 'score'
            then nullif(score_item.value ->> 'score', '')::numeric * 10
          else null
        end
      )
      from jsonb_array_elements(coalesce(${translations.candidateScores}, '[]'::jsonb)) as score_item(value)
      where coalesce(score_item.value ->> 'scoreStatus', 'scored') <> 'not_scored'
    ),
    ${translations.confidenceScore} * 10
  )`;

  if (aiScore === 'evaluated') {
    return hasScore;
  }
  if (aiScore === 'pending') {
    return or(isNull(translations.id), sql`not (${hasScore})`);
  }
  if (aiScore === 'high_confidence') {
    return and(hasScore, sql`${scorePercent} >= 85`);
  }
  if (aiScore === 'low_confidence') {
    return and(hasScore, sql`${scorePercent} < 85`);
  }
  return undefined;
}

function buildContentWhere(content: WorkspaceContentFilter, sourceText: SQL) {
  if (content === 'long_target' || content === 'same_as_source') {
    return buildReviewSignalWhere(content, sourceText);
  }
  if (content === 'empty') {
    return or(isNull(translations.id), isNull(translations.vietnameseText), eq(translations.vietnameseText, ''));
  }
  if (content === 'has_content') {
    return and(isNotNull(translations.vietnameseText), ne(translations.vietnameseText, ''));
  }
  return undefined;
}

const WORKSPACE_INSTANCE_SEARCH_RE = /^(?:0x)?[0-9a-f]{8,16}$/i;

function parseWorkspaceInstanceSearch(search: string): { full: string; short: string } | null {
  const trimmed = search.trim();
  if (!WORKSPACE_INSTANCE_SEARCH_RE.test(trimmed)) {
    return null;
  }

  const body = trimmed.replace(/^0x/i, '').toUpperCase();
  return {
    full: `0x${body}`,
    short: body.length > 8 ? body.slice(-8) : body,
  };
}

function compactSqlClauses(clauses: Array<SQL | undefined>): SQL[] {
  return clauses.filter((clause): clause is SQL => clause !== undefined);
}

function buildWorkspaceTranslationSearchWhere(search: string): SQL | undefined {
  const instanceSearch = parseWorkspaceInstanceSearch(search);
  if (instanceSearch) {
    const clauses = compactSqlClauses([
      eq(translations.instanceId, instanceSearch.full),
    ]);
    return clauses.length > 0 ? or(...clauses) : undefined;
  }

  const wildcard = containsPattern(search);
  return or(
    ilike(translations.instanceId, wildcard),
    ilike(translations.stringKey, wildcard),
    ilike(translations.englishText, wildcard),
    ilike(translations.vietnameseText, wildcard),
    ilike(translations.aiSuggestion, wildcard),
    sql`${translations.candidates}::text ilike ${wildcard}`
  );
}

export function buildWorkspaceApprovedSearchWhere(search: string): SQL | undefined {
  const instanceSearch = parseWorkspaceInstanceSearch(search);
  if (instanceSearch) {
    const clauses = compactSqlClauses([
      eq(translations.instanceId, instanceSearch.full),
      eq(lot51StringSources.instanceId, instanceSearch.full),
      eq(lot51StringSources.instanceIdShort, instanceSearch.short),
    ]);
    return clauses.length > 0 ? or(...clauses) : undefined;
  }

  const wildcard = containsPattern(search);
  return or(
    ilike(translations.instanceId, wildcard),
    ilike(translations.stringKey, wildcard),
    ilike(translations.englishText, wildcard),
    ilike(translations.vietnameseText, wildcard),
    ilike(translations.aiSuggestion, wildcard),
    sql`${translations.candidates}::text ilike ${wildcard}`,
    ilike(lot51StringSources.value, wildcard)
  );
}

function buildVanillaSourceSearchWhere(search: string): SQL | undefined {
  const instanceSearch = parseWorkspaceInstanceSearch(search);
  if (instanceSearch) {
    const clauses = compactSqlClauses([
      eq(lot51StringSources.instanceId, instanceSearch.full),
      eq(lot51StringSources.instanceIdShort, instanceSearch.short),
    ]);
    return clauses.length > 0 ? or(...clauses) : undefined;
  }

  const wildcard = containsPattern(search);
  return or(
    ilike(lot51StringSources.instanceId, wildcard),
    ilike(lot51StringSources.instanceIdShort, wildcard),
    ilike(lot51StringSources.value, wildcard),
    ilike(translations.stringKey, wildcard),
    ilike(translations.englishText, wildcard),
    ilike(translations.vietnameseText, wildcard),
    ilike(translations.aiSuggestion, wildcard),
    sql`${translations.candidates}::text ilike ${wildcard}`
  );
}

export function buildWorkspaceWhereClause(scope: WorkspaceFilterScope) {
  const whereClauses = [];
  whereClauses.push(buildWorkspaceScopeWhere(scope.resolvedScope));

  if (scope.status) {
    const statusWhere = buildDisplayStatusWhere(scope.status);
    if (statusWhere) {
      whereClauses.push(statusWhere);
    }
  }

  if (scope.sourceState) {
    whereClauses.push(buildWorkspaceSourceStateWhere(scope.sourceState));
  }

  if (scope.aiScore) {
    const aiWhere = buildAiScoreWhere(scope.aiScore);
    if (aiWhere) whereClauses.push(aiWhere);
  }

  if (scope.content) {
    // Same source text the row and its badge show. Every query that passes a content filter here left-joins
    // lot51StringSources on translations.sourceId (list, counts, bulk ids); bulk delete passes no content filter.
    const contentWhere = buildContentWhere(
      scope.content,
      sql`coalesce(${lot51StringSources.value}, ${translations.englishText})`
    );
    if (contentWhere) whereClauses.push(contentWhere);
  }

  const trimmedSearch = scope.search?.trim();
  if (trimmedSearch) {
    const searchWhere = buildWorkspaceTranslationSearchWhere(trimmedSearch);
    if (searchWhere) whereClauses.push(searchWhere);
  }

  if (whereClauses.length === 0) return undefined;
  if (whereClauses.length === 1) return whereClauses[0];
  return and(...whereClauses);
}

/**
 * The spellings of the English locale that the source table really holds, normally one. With one, the filter is a plain
 * equality and a page reads the (lang, pack, instance_id) index in order; with the whole alias list Postgres reads and
 * sorts every English row for each page.
 */
export async function getPresentSourceLangs(executor: Pick<typeof db, 'execute'> = db): Promise<string[]> {
  const candidates = sql.join(getLocaleQueryValues(DEFAULT_LOCALE_NAME).map((lang) => sql`(${lang}::text)`), sql`, `);
  const rows = await executor.execute<{ lang: string }>(sql`
    select candidate.lang from (values ${candidates}) as candidate(lang)
    where exists (select 1 from ${lot51StringSources} where ${lot51StringSources.lang} = candidate.lang)
  `);
  const langs = rows.map((row) => row.lang);
  return langs.length > 0 ? langs : [DEFAULT_LOCALE_NAME];
}

/** Above this many hits the full condition fills a page sooner than a list of ids does. */
const SEARCH_ID_LIMIT = 10_000;

/**
 * The source ids a text search can match, or null when only the full search condition can tell. That condition ORs columns
 * of two joined tables, so on its own Postgres reads the whole dictionary (3.4 million rows) for it; here each table is
 * asked alone, through its trigram indexes. The ids only narrow what is read and the full condition still decides, so
 * every column it names has to be covered here. `candidates` has no such index: reading `translations` once is cheap.
 */
export async function findSearchSourceIds(
  search: string | undefined,
  executor: Pick<typeof db, 'execute'> = db,
  limit = SEARCH_ID_LIMIT
): Promise<string[] | null> {
  const text = search?.trim().normalize('NFC') ?? '';
  // pg_trgm needs three letters or digits in a row. A search of hex digits alone may match `instance_id_short`, which has
  // no trigram index.
  if (!/[\p{L}\p{N}]{3}/u.test(text) || /^[0-9a-fx]+$/i.test(text)) return null;

  const wildcard = containsPattern(text);
  const cap = sql.raw(String(limit + 1));
  // Cheapest first: a common word fills the cap from the source table, and `translations` is not read at all.
  const rows = await executor.execute<{ id: string | null }>(sql`
    (select s."id" from ${lot51StringSources} s where s."value" ilike ${wildcard} limit ${cap})
    union all
    (select s."id" from ${lot51StringSources} s where s."instance_id" ilike ${wildcard} limit ${cap})
    union all
    (select t."source_id" from ${translations} t
      where t."string_key" ilike ${wildcard} or t."english_text" ilike ${wildcard}
        or t."vietnamese_text" ilike ${wildcard} or t."ai_suggestion" ilike ${wildcard} limit ${cap})
    union all
    (select t."source_id" from ${translations} t
      where t."instance_id" ilike ${wildcard} or t."candidates"::text ilike ${wildcard} limit ${cap})
    limit ${cap}
  `);
  if (rows.length > limit) return null;
  return [...new Set(rows.flatMap((row) => row.id ?? []))];
}

/** One array parameter instead of thousands of placeholders. */
export function sourceIdIn(column: SQLWrapper, ids: string[]): SQL {
  return sql`${column} = any(${`{${ids.join(',')}}`}::uuid[])`;
}

export function buildVanillaSourceWhereClause(
  scope: WorkspaceFilterScope & { packs?: string[]; sourceLangs: string[]; searchSourceIds?: string[] | null }
) {
  const [onlyLang, ...otherLangs] = scope.sourceLangs;
  const whereClauses = [
    otherLangs.length === 0 ? eq(lot51StringSources.lang, onlyLang) : inArray(lot51StringSources.lang, scope.sourceLangs),
  ];
  const packs = [...new Set((scope.packs ?? []).map((pack) => pack.trim()).filter(Boolean))];

  if (scope.packs && packs.length === 0) {
    whereClauses.push(sql`false`);
  } else if (packs.length > 0) {
    whereClauses.push(inArray(lot51StringSources.pack, packs));
  }

  if (scope.status) {
    const statusWhere = buildDisplayStatusWhere(scope.status);
    if (statusWhere) {
      whereClauses.push(statusWhere);
    }
  }

  if (scope.sourceState) {
    whereClauses.push(buildDictionarySourceStateWhere(scope.sourceState, scope.resolvedScope));
  }

  if (scope.aiScore) {
    const aiWhere = buildAiScoreWhere(scope.aiScore);
    if (aiWhere) whereClauses.push(aiWhere);
  }

  if (scope.content) {
    const contentWhere = buildContentWhere(
      scope.content,
      sql`coalesce(${lot51StringSources.value}, ${translations.englishText})`
    );
    if (contentWhere) whereClauses.push(contentWhere);
  }

  const trimmedSearch = scope.search?.trim();
  if (trimmedSearch) {
    const searchWhere = buildVanillaSourceSearchWhere(trimmedSearch);
    if (searchWhere) whereClauses.push(searchWhere);
    if (scope.searchSourceIds) whereClauses.push(sourceIdIn(lot51StringSources.id, scope.searchSourceIds));
  }

  return and(...whereClauses);
}

export function buildVanillaSourceFileJoin(scope: ResolvedWorkspaceScope) {
  return and(
    eq(projectFiles.projectId, scope.projectId),
    eq(projectFiles.sourceScopeKind, 'pack'),
    eq(projectFiles.sourceScopeKey, lot51StringSources.pack)
  );
}

export function buildVanillaTargetJoinForSource(scope: ResolvedWorkspaceScope) {
  return and(
    eq(translations.sourceId, lot51StringSources.id),
    eq(translations.projectId, scope.projectId),
    eq(translations.fileId, projectFiles.id),
    eq(translations.targetLocale, WORKSPACE_TARGET_LOCALE),
    eq(translations.sourceScopeKind, 'pack'),
    eq(translations.sourceScopeKey, lot51StringSources.pack)
  );
}

export function vanillaCountNeedsTargetJoin(options: WorkspaceListOptions): boolean {
  return Boolean(
    options.status ||
      (options.sourceState && options.sourceState.startsWith('target_')) ||
      (options.aiScore && options.aiScore !== 'all') ||
      (options.content && options.content !== 'all') ||
      options.search?.trim()
  );
}

export function vanillaCountHasVisibleFilter(options: WorkspaceListOptions): boolean {
  return Boolean(
    options.status ||
      options.sourceState ||
      (options.aiScore && options.aiScore !== 'all') ||
      (options.content && options.content !== 'all') ||
      options.search?.trim()
  );
}

type WorkspaceSourceCursor = {
  pack: string;
  instanceId: string;
  sourceId: string;
};

export function encodeWorkspaceSourceCursor(row: WorkspaceSourceCursor): string {
  return Buffer.from(JSON.stringify(row), 'utf8').toString('base64url');
}

export function decodeWorkspaceSourceCursor(cursor?: string | null): WorkspaceSourceCursor | null {
  if (!cursor) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Partial<WorkspaceSourceCursor>;
    if (!parsed.pack || !parsed.instanceId || !parsed.sourceId) {
      return null;
    }

    return {
      pack: parsed.pack,
      instanceId: parsed.instanceId,
      sourceId: parsed.sourceId,
    };
  } catch {
    return null;
  }
}

export function buildWorkspaceSourceCursorWhere(cursor: WorkspaceSourceCursor | null) {
  if (!cursor) {
    return undefined;
  }

  return or(
    gt(lot51StringSources.pack, cursor.pack),
    and(eq(lot51StringSources.pack, cursor.pack), gt(lot51StringSources.instanceId, cursor.instanceId)),
    and(
      eq(lot51StringSources.pack, cursor.pack),
      eq(lot51StringSources.instanceId, cursor.instanceId),
      gt(lot51StringSources.id, cursor.sourceId)
    )
  );
}

export function buildSuggestionSelects(editorId = 'admin@sims4.local') {
  return {
    displayStatus: buildDisplayStatusSql(),
    suggestionCount: sql<number>`coalesce((
      select count(*)::int
      from "translation_suggestions" ts
      where ts."translation_id" = ${translations.id}
        and coalesce(ts."status", 'ready') = 'ready'
    ), 0)`,
    aiProcessing: sql<boolean>`${aiProcessingExistsSql()}`,
    aiProcessingSuggestionId: sql<number | null>`(
      select ts."id"
      from "translation_suggestions" ts
      where ts."translation_id" = ${translations.id}
        and ts."source" = 'ai'
        and ts."status" = 'processing'
      order by ts."updated_at" desc, ts."id" desc
      limit 1
    )`,
    humanDraftSuggestionId: sql<number | null>`(
      select ts."id"
      from "translation_suggestions" ts
      where ts."translation_id" = ${translations.id}
        and ts."source" = 'human'
        and coalesce(ts."status", 'ready') = 'ready'
        and ts."created_by" = ${editorId}
      order by ts."updated_at" desc, ts."id" desc
      limit 1
    )`,
    humanDraftText: sql<string | null>`(
      select ts."suggested_text"
      from "translation_suggestions" ts
      where ts."translation_id" = ${translations.id}
        and ts."source" = 'human'
        and coalesce(ts."status", 'ready') = 'ready'
        and ts."created_by" = ${editorId}
      order by ts."updated_at" desc, ts."id" desc
      limit 1
    )`,
  };
}
