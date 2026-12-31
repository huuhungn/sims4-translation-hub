import { db } from '@/db';
import { translations, lot51StringSources, projectSourceStrings, projectFiles, gameStringContexts } from '@/db/schema';
import type { PgSelect } from 'drizzle-orm/pg-core';
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, ne, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { DatabaseError } from '@/lib/errors';
import type { ResolvedWorkspaceScope, WorkspaceEmptyReason } from '@/types';
import { WORKSPACE_TARGET_LOCALE } from '@/lib/sims-reference';
import type { WorkspaceContentFilter } from '@/services/workspace-review-signal-sql';
import { buildVisibilityScoreSql, parseVisibilityOffset } from '@/services/workspace-visibility';
import { resolveWorkspaceAssignment } from '@/services/workspace/assignment';
import {
  buildAiScoreWhere,
  buildSuggestionSelects,
  buildVanillaSourceFileJoin,
  buildVanillaSourceWhereClause,
  getPresentSourceLangs,
  buildVanillaTargetJoinForSource,
  buildWorkspaceApprovedSearchWhere,
  buildWorkspaceScopeWhere,
  buildWorkspaceSourceCursorWhere,
  buildWorkspaceWhereClause,
  decodeWorkspaceSourceCursor,
  encodeWorkspaceSourceCursor,
  findSearchSourceIds,
  sourceIdIn,
  vanillaCountHasVisibleFilter,
  vanillaCountNeedsTargetJoin,
  type WorkspaceAiScoreFilter,
  type WorkspaceListOptions,
  type WorkspaceSourceStateFilter,
  type WorkspaceStatusFilter,
} from '@/services/workspace/filters-sql';
import { toWorkspaceListItem, type WorkspaceListItem } from '@/services/workspace/list-item';
import { getPage, getPageSize } from '@/services/workspace/row-id';

/** A page without counts reads sources in list order and stops when it is full: with this many hits that is fast already. */
const PAGE_ONLY_SEARCH_ID_LIMIT = 2_000;

export interface WorkspaceBulkFilterInput {
  projectId?: string;
  fileId?: string;
  packs?: string[];
  status?: WorkspaceStatusFilter;
  sourceState?: WorkspaceSourceStateFilter;
  aiScore?: WorkspaceAiScoreFilter;
  content?: WorkspaceContentFilter;
  search?: string;
}

export interface WorkspaceBulkTranslationIdPage {
  resolvedScope: ResolvedWorkspaceScope;
  ids: number[];
  total: number;
  offset: number;
  limit: number;
  nextOffset: number | null;
}

export async function listWorkspaceStrings(options: WorkspaceListOptions = {}): Promise<{
  resolvedScope: ResolvedWorkspaceScope;
  data: WorkspaceListItem[];
  nextCursor: string | null;
  hasMore: boolean;
  page: number;
  pageSize: number;
  total: number;
  scopeTotal: number;
  filteredTotal: number;
  emptyReason: WorkspaceEmptyReason;
  totalPages: number;
  countsDeferred?: boolean;
}> {
  const page = getPage(options.page);
  const pageSize = getPageSize(options.limit ?? options.pageSize);
  const visibilitySort = options.sort === 'visibility';
  const offset = (visibilitySort ? parseVisibilityOffset(options.cursor) : null) ?? (page - 1) * pageSize;
  // Joined only for the visibility sort, so the default query stays as it was.
  const withVisibilityJoin = <T extends PgSelect>(query: T, key: SQLWrapper): T =>
    (visibilitySort ? query.leftJoin(gameStringContexts, eq(gameStringContexts.stringKey, key)) : query) as T;
  const visibilityOrder = (scope: SQLWrapper, text: SQLWrapper) =>
    visibilitySort ? [desc(buildVisibilityScoreSql({ scope, text, contexts: gameStringContexts.contexts }))] : [];

	  try {
	    const resolvedScope = await resolveWorkspaceAssignment({
	      projectId: options.projectId,
	      fileId: options.fileId,
	    });
    const suggestionSelects = buildSuggestionSelects(options.editorId);

    if (resolvedScope.workspaceKind === 'vanilla' && resolvedScope.sourceScopeKind === 'pack') {
      const deferCounts = options.deferCounts === true;
      const approvedTargetFirst =
        options.status === 'approved' &&
        !options.sourceState &&
        (!options.content || options.content === 'all' || options.content === 'has_content');
      const searchSourceIds = await findSearchSourceIds(
        options.search,
        db,
        deferCounts && !approvedTargetFirst ? PAGE_ONLY_SEARCH_ID_LIMIT : undefined
      );

      if (approvedTargetFirst) {
        const packs = [...new Set((options.packs ?? []).map((pack) => pack.trim()).filter(Boolean))];
        const whereClauses = [
          eq(translations.projectId, resolvedScope.projectId),
          eq(translations.targetLocale, WORKSPACE_TARGET_LOCALE),
          eq(translations.sourceScopeKind, 'pack'),
          eq(translations.status, 'approved'),
          isNotNull(translations.vietnameseText),
          ne(translations.vietnameseText, ''),
        ];

        if (options.packs && packs.length === 0) {
          whereClauses.push(sql`false`);
        } else if (packs.length > 0) {
          whereClauses.push(inArray(translations.sourceScopeKey, packs));
        }

        if (options.aiScore) {
          const aiWhere = buildAiScoreWhere(options.aiScore);
          if (aiWhere) whereClauses.push(aiWhere);
        }

        const trimmedSearch = options.search?.trim();
        if (trimmedSearch) {
          const searchWhere = buildWorkspaceApprovedSearchWhere(trimmedSearch);
          if (searchWhere) whereClauses.push(searchWhere);
          // A translation without a source has no id to find it by.
          const bySource = searchSourceIds && or(sourceIdIn(translations.sourceId, searchSourceIds), isNull(translations.sourceId));
          if (bySource) whereClauses.push(bySource);
        }

        const approvedWhere = and(...whereClauses);
        const rowsBase = db
          .select({
            id: translations.id,
            sourceId: translations.sourceId,
            dictionarySourceId: lot51StringSources.id,
            entryKey: translations.entryKey,
            entryPack: translations.entryPack,
            sourceInstanceId: lot51StringSources.instanceId,
            instanceId: translations.instanceId,
            sourcePack: lot51StringSources.pack,
            dlcTag: translations.dlcTag,
            sourceScopeKind: translations.sourceScopeKind,
            sourceScopeKey: translations.sourceScopeKey,
            sourceLabel: sql<string | null>`coalesce(${translations.sourceLabel}, ${projectFiles.title})`,
            stringKey: translations.stringKey,
            sourceText: sql<string>`coalesce(${lot51StringSources.value}, ${translations.englishText})`,
            sourceTextAtLastReview: translations.sourceTextAtLastReview,
            sourceLifecycle: sql<string>`coalesce(${lot51StringSources.sourceLifecycle}, 'active')`,
            sourceImportState: lot51StringSources.lastImportState,
            targetImportState: translations.lastTargetImportState,
            sourceMissingSince: lot51StringSources.missingSince,
            sourceContentChanged: sql<boolean>`case
              when ${translations.sourceContentHashAtLastEdit} is null then false
              when ${lot51StringSources.contentHash} is null then false
              else ${translations.sourceContentHashAtLastEdit} <> ${lot51StringSources.contentHash}
            end`,
            englishText: translations.englishText,
            vietnameseText: translations.vietnameseText,
            aiSuggestion: translations.aiSuggestion,
            status: translations.status,
            ...suggestionSelects,
            confidenceScore: translations.confidenceScore,
            version: translations.version,
            lastEditedBy: translations.lastEditedBy,
            updatedAt: translations.updatedAt,
            fileId: projectFiles.id,
            fileSlug: projectFiles.slug,
            fileTitle: projectFiles.title,
          })
          .from(translations)
          .leftJoin(lot51StringSources, eq(translations.sourceId, lot51StringSources.id))
          .leftJoin(projectFiles, eq(translations.fileId, projectFiles.id))
          .$dynamic();
        const rowsQuery = withVisibilityJoin(rowsBase, translations.instanceId)
          .where(approvedWhere)
          .orderBy(
            ...visibilityOrder(translations.sourceScopeKey, translations.englishText),
            asc(translations.sourceScopeKey),
            asc(translations.instanceId),
            asc(translations.id)
          )
          .limit(pageSize + 1)
          .offset(offset);

        const [rows, filteredCountRows] = deferCounts
          ? [await rowsQuery, []]
          : await Promise.all([
              rowsQuery,
              db.select({ total: count() }).from(translations).leftJoin(lot51StringSources, eq(translations.sourceId, lot51StringSources.id)).where(approvedWhere),
            ]);

        const visibleRows = rows.slice(0, pageSize);
        const hasMore = rows.length > pageSize;
        const inferredTotal = offset + visibleRows.length + (hasMore ? 1 : 0);
        const filteredTotal = deferCounts ? inferredTotal : Number(filteredCountRows[0]?.total ?? 0);
        const lastRow = visibleRows.at(-1);
        const nextCursor = hasMore && visibilitySort
          ? String(offset + visibleRows.length)
          : hasMore && lastRow?.sourcePack && lastRow.sourceInstanceId && lastRow.dictionarySourceId
          ? encodeWorkspaceSourceCursor({
              pack: lastRow.sourcePack,
              instanceId: lastRow.sourceInstanceId,
              sourceId: lastRow.dictionarySourceId,
            })
          : null;

        return {
          resolvedScope,
          data: visibleRows.map(toWorkspaceListItem),
          nextCursor,
          hasMore,
          page,
          pageSize,
          total: filteredTotal,
          scopeTotal: filteredTotal,
          filteredTotal,
          emptyReason: filteredTotal > 0 ? 'none' : 'filtered',
          totalPages: deferCounts ? Math.max(page, page + (hasMore ? 1 : 0)) : Math.max(1, Math.ceil(filteredTotal / pageSize)),
          countsDeferred: deferCounts,
        };
      }

      const sourceLangs = await getPresentSourceLangs();
      const baseSourceWhere = buildVanillaSourceWhereClause({ resolvedScope, sourceLangs, packs: options.packs });
      const visibleWhere = buildVanillaSourceWhereClause({
        resolvedScope,
        sourceLangs,
        packs: options.packs,
        status: options.status,
        sourceState: options.sourceState,
        aiScore: options.aiScore,
        content: options.content,
        search: options.search,
        searchSourceIds,
      });
      const decodedCursor = decodeWorkspaceSourceCursor(options.cursor);
      const cursorWhere = buildWorkspaceSourceCursorWhere(decodedCursor);
      const visibleWithCursor = cursorWhere ? and(visibleWhere, cursorWhere) : visibleWhere;
      const pageOffset = decodedCursor ? 0 : offset;

      // Without target-side filters, pick the page's source ids first, so translations and the
      // per-row subqueries are joined for one page instead of every string in the packs.
      const sourceOnlyFilters =
        !options.status && !options.sourceState && !options.aiScore && !options.content && !options.search?.trim();
      // Known cost: the visibility sort scores every row of the scope (about 1.2 s a page on 167k rows), so it cannot
      // pick the page's source ids first; a stored score would fix that.
      const pageSourceIds = sourceOnlyFilters && !visibilitySort
        ? (
            await db
              .select({ id: lot51StringSources.id })
              .from(lot51StringSources)
              .innerJoin(projectFiles, buildVanillaSourceFileJoin(resolvedScope))
              .where(visibleWithCursor)
              .orderBy(asc(lot51StringSources.pack), asc(lot51StringSources.instanceId), asc(lot51StringSources.id))
              .limit(pageSize + 1)
              .offset(pageOffset)
          ).map((row) => row.id)
        : null;

      const rowsBase = db
        .select({
          id: translations.id,
          sourceId: translations.sourceId,
          dictionarySourceId: lot51StringSources.id,
          entryKey: translations.entryKey,
          entryPack: translations.entryPack,
          sourceInstanceId: lot51StringSources.instanceId,
          instanceId: translations.instanceId,
          sourcePack: lot51StringSources.pack,
          dlcTag: translations.dlcTag,
          sourceScopeKind: translations.sourceScopeKind,
          sourceScopeKey: translations.sourceScopeKey,
          sourceLabel: sql<string | null>`coalesce(${translations.sourceLabel}, ${projectFiles.title})`,
          stringKey: translations.stringKey,
          sourceText: lot51StringSources.value,
          sourceTextAtLastReview: translations.sourceTextAtLastReview,
          sourceLifecycle: lot51StringSources.sourceLifecycle,
          sourceImportState: lot51StringSources.lastImportState,
          targetImportState: translations.lastTargetImportState,
          sourceMissingSince: lot51StringSources.missingSince,
          sourceContentChanged: sql<boolean>`case
            when ${translations.id} is null then false
            when ${translations.sourceContentHashAtLastEdit} is null then false
            else ${translations.sourceContentHashAtLastEdit} <> ${lot51StringSources.contentHash}
          end`,
          englishText: translations.englishText,
          vietnameseText: translations.vietnameseText,
          aiSuggestion: translations.aiSuggestion,
          status: translations.status,
          ...suggestionSelects,
          confidenceScore: translations.confidenceScore,
          version: translations.version,
          lastEditedBy: translations.lastEditedBy,
          updatedAt: translations.updatedAt,
          fileId: projectFiles.id,
          fileSlug: projectFiles.slug,
          fileTitle: projectFiles.title,
        })
        .from(lot51StringSources)
        .innerJoin(projectFiles, buildVanillaSourceFileJoin(resolvedScope))
        .leftJoin(translations, buildVanillaTargetJoinForSource(resolvedScope))
        .$dynamic();
      const rowsQuery = withVisibilityJoin(rowsBase, lot51StringSources.instanceId)
        .where(pageSourceIds ? inArray(lot51StringSources.id, pageSourceIds) : visibleWithCursor)
        .orderBy(
          ...visibilityOrder(lot51StringSources.pack, lot51StringSources.value),
          asc(lot51StringSources.pack),
          asc(lot51StringSources.instanceId),
          asc(lot51StringSources.id)
        )
        .limit(pageSize + 1)
        .offset(pageSourceIds ? 0 : pageOffset);

      const [rows, scopeCountRows, filteredCountRows] = deferCounts
        ? [await rowsQuery, [], []]
        : await Promise.all([
            rowsQuery,
            db
              .select({ total: count() })
              .from(lot51StringSources)
              .innerJoin(projectFiles, buildVanillaSourceFileJoin(resolvedScope))
              .leftJoin(translations, buildVanillaTargetJoinForSource(resolvedScope))
              .where(baseSourceWhere),
            db
              .select({ total: count() })
              .from(lot51StringSources)
              .innerJoin(projectFiles, buildVanillaSourceFileJoin(resolvedScope))
              .leftJoin(translations, buildVanillaTargetJoinForSource(resolvedScope))
              .where(visibleWhere),
          ]);

      const visibleRows = rows.slice(0, pageSize);
      const hasMore = rows.length > pageSize;
      const inferredTotal = offset + visibleRows.length + (hasMore ? 1 : 0);
      const scopeTotal = deferCounts ? inferredTotal : Number(scopeCountRows[0]?.total ?? 0);
      const filteredTotal = deferCounts ? inferredTotal : Number(filteredCountRows[0]?.total ?? 0);
      const total = filteredTotal;
      const lastRow = visibleRows.at(-1);
      const nextCursor = hasMore && visibilitySort
        ? String(offset + visibleRows.length)
        : hasMore && lastRow
        ? encodeWorkspaceSourceCursor({
            pack: lastRow.sourcePack,
            instanceId: lastRow.sourceInstanceId,
            sourceId: lastRow.dictionarySourceId,
          })
        : null;
      const hasFilters =
        Boolean(options.status) ||
        Boolean(options.sourceState) ||
        Boolean(options.aiScore && options.aiScore !== 'all') ||
        Boolean(options.content && options.content !== 'all') ||
        Boolean(options.search?.trim());
      const emptyReason: WorkspaceEmptyReason =
        filteredTotal > 0
          ? 'none'
          : scopeTotal > 0
            ? 'filtered'
            : hasFilters
              ? 'filtered'
              : 'truly_empty';

      return {
        resolvedScope,
        data: visibleRows.map(toWorkspaceListItem),
        nextCursor,
        hasMore,
        page,
        pageSize,
        total,
        scopeTotal,
        filteredTotal,
        emptyReason,
        totalPages: deferCounts ? Math.max(page, page + (hasMore ? 1 : 0)) : Math.max(1, Math.ceil(total / pageSize)),
        countsDeferred: deferCounts,
      };
    }

    const baseScopeWhere = buildWorkspaceScopeWhere(resolvedScope);
    const visibleWhere = buildWorkspaceWhereClause({
      resolvedScope,
      status: options.status,
      sourceState: options.sourceState,
      aiScore: options.aiScore,
      content: options.content,
      search: options.search,
    });

    const legacyCursor = options.cursor ? Number(options.cursor) : null;
    const legacyOffset = legacyCursor && Number.isFinite(legacyCursor) ? Math.max(0, legacyCursor) : offset;

    const deferCounts = options.deferCounts === true;
    const rowsBase = db
      .select({
        id: translations.id,
        sourceId: translations.sourceId,
        entryKey: translations.entryKey,
        entryPack: translations.entryPack,
        instanceId: translations.instanceId,
        dlcTag: translations.dlcTag,
        sourceScopeKind: translations.sourceScopeKind,
        sourceScopeKey: translations.sourceScopeKey,
        sourceLabel: translations.sourceLabel,
        stringKey: translations.stringKey,
        sourceText: sql<string>`coalesce(${lot51StringSources.value}, ${translations.englishText})`,
        sourceTextAtLastReview: translations.sourceTextAtLastReview,
        sourceLifecycle: sql<string>`coalesce(${lot51StringSources.sourceLifecycle}, ${projectSourceStrings.sourceLifecycle}, 'active')`,
        sourceImportState: sql<string | null>`coalesce(${lot51StringSources.lastImportState}, ${projectSourceStrings.lastImportState})`,
        targetImportState: translations.lastTargetImportState,
        sourceMissingSince: sql<Date | null>`coalesce(${lot51StringSources.missingSince}, ${projectSourceStrings.missingSince})`,
        sourceContentChanged: sql<boolean>`case
          when ${translations.sourceContentHashAtLastEdit} is null then false
          when coalesce(${lot51StringSources.contentHash}, ${projectSourceStrings.contentHash}) is null then false
          else ${translations.sourceContentHashAtLastEdit} <> coalesce(${lot51StringSources.contentHash}, ${projectSourceStrings.contentHash})
        end`,
        englishText: translations.englishText,
        vietnameseText: translations.vietnameseText,
        aiSuggestion: translations.aiSuggestion,
        status: translations.status,
        ...suggestionSelects,
        confidenceScore: translations.confidenceScore,
        version: translations.version,
        lastEditedBy: translations.lastEditedBy,
        updatedAt: translations.updatedAt,
        fileId: translations.fileId,
        fileSlug: projectFiles.slug,
        fileTitle: projectFiles.title,
      })
      .from(translations)
      .leftJoin(lot51StringSources, eq(translations.sourceId, lot51StringSources.id))
      .leftJoin(
        projectSourceStrings,
        and(
          eq(projectSourceStrings.fileId, translations.fileId),
          eq(projectSourceStrings.instanceId, translations.instanceId),
          eq(projectSourceStrings.sourceScopeKind, translations.sourceScopeKind),
          eq(projectSourceStrings.sourceScopeKey, translations.sourceScopeKey)
        )
      )
      .leftJoin(projectFiles, eq(translations.fileId, projectFiles.id))
      .$dynamic();
    const rowsQuery = withVisibilityJoin(rowsBase, translations.instanceId)
      .where(visibleWhere)
      .orderBy(
        ...visibilityOrder(translations.sourceScopeKey, translations.englishText),
        asc(translations.id)
      )
      .limit(pageSize + (deferCounts ? 1 : 0))
      .offset(legacyOffset);
    const [rows, scopeCountRows, filteredCountRows] = deferCounts
      ? [await rowsQuery, [], []]
      : await Promise.all([
          rowsQuery,
          db.select({ total: count() }).from(translations).where(baseScopeWhere),
          db
            .select({ total: count() })
            .from(translations)
            .leftJoin(lot51StringSources, eq(translations.sourceId, lot51StringSources.id))
            .leftJoin(
              projectSourceStrings,
              and(
                eq(projectSourceStrings.fileId, translations.fileId),
                eq(projectSourceStrings.instanceId, translations.instanceId),
                eq(projectSourceStrings.sourceScopeKind, translations.sourceScopeKind),
                eq(projectSourceStrings.sourceScopeKey, translations.sourceScopeKey)
              )
            )
            .where(visibleWhere),
        ]);

    const trimmedRows = rows.slice(0, pageSize);
    const nextOffset = legacyOffset + trimmedRows.length;
    const inferredTotal = nextOffset + (rows.length > pageSize ? 1 : 0);
    const scopeTotal = deferCounts ? inferredTotal : Number(scopeCountRows[0]?.total ?? 0);
    const filteredTotal = deferCounts ? inferredTotal : Number(filteredCountRows[0]?.total ?? 0);
    const total = filteredTotal;
    const hasMore = deferCounts ? rows.length > pageSize : nextOffset < filteredTotal;
    const nextCursor = hasMore ? String(nextOffset) : null;
    const hasFilters =
      Boolean(options.status) ||
      Boolean(options.sourceState) ||
      Boolean(options.aiScore && options.aiScore !== 'all') ||
      Boolean(options.content && options.content !== 'all') ||
      Boolean(options.search?.trim());
    const emptyReason: WorkspaceEmptyReason =
      filteredTotal > 0
        ? 'none'
        : scopeTotal > 0
          ? 'filtered'
          : hasFilters
            ? 'filtered'
            : resolvedScope.workspaceKind === 'vanilla'
              ? 'unsynced'
              : 'truly_empty';

    return {
      resolvedScope,
      data: trimmedRows.map(toWorkspaceListItem),
      nextCursor,
      hasMore,
      page,
      pageSize,
      total,
      scopeTotal,
      filteredTotal,
      emptyReason,
      totalPages: deferCounts ? Math.max(page, page + (hasMore ? 1 : 0)) : Math.max(1, Math.ceil(total / pageSize)),
      countsDeferred: deferCounts,
    };
  } catch (error) {
    throw new DatabaseError('Failed to list workspace strings', error);
  }
}

export async function countWorkspaceStrings(options: WorkspaceListOptions = {}): Promise<{
  resolvedScope: ResolvedWorkspaceScope;
  total: number;
  scopeTotal: number;
  filteredTotal: number;
  emptyReason: WorkspaceEmptyReason;
  totalPages: number;
  pageSize: number;
}> {
  const pageSize = getPageSize(options.limit ?? options.pageSize);

  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`set local max_parallel_workers_per_gather = 0`);

      const resolvedScope = await resolveWorkspaceAssignment({
        projectId: options.projectId,
        fileId: options.fileId,
      });

      if (resolvedScope.workspaceKind === 'vanilla' && resolvedScope.sourceScopeKind === 'pack') {
        const sourceLangs = await getPresentSourceLangs(tx);
        const baseSourceWhere = buildVanillaSourceWhereClause({ resolvedScope, sourceLangs, packs: options.packs });
        const visibleWhere = buildVanillaSourceWhereClause({
          resolvedScope,
          sourceLangs,
          packs: options.packs,
          status: options.status,
          sourceState: options.sourceState,
          aiScore: options.aiScore,
          content: options.content,
          search: options.search,
          searchSourceIds: await findSearchSourceIds(options.search, tx),
        });
        const useTargetJoin = vanillaCountNeedsTargetJoin(options);
        const hasVisibleFilter = vanillaCountHasVisibleFilter(options);
        const sourceCountQuery = (whereClause: SQL | undefined) =>
          tx
            .select({ total: count() })
            .from(lot51StringSources)
            .innerJoin(projectFiles, buildVanillaSourceFileJoin(resolvedScope))
            .where(whereClause);
        const targetCountQuery = (whereClause: SQL | undefined) =>
          tx
            .select({ total: count() })
            .from(lot51StringSources)
            .innerJoin(projectFiles, buildVanillaSourceFileJoin(resolvedScope))
            .leftJoin(translations, buildVanillaTargetJoinForSource(resolvedScope))
            .where(whereClause);

        const scopeCountRows = useTargetJoin ? await targetCountQuery(baseSourceWhere) : await sourceCountQuery(baseSourceWhere);
        const filteredCountRows = hasVisibleFilter
          ? useTargetJoin
            ? await targetCountQuery(visibleWhere)
            : await sourceCountQuery(visibleWhere)
          : scopeCountRows;

        const scopeTotal = Number(scopeCountRows[0]?.total ?? 0);
        const filteredTotal = Number(filteredCountRows[0]?.total ?? 0);
        const total = filteredTotal;
        const hasFilters =
          Boolean(options.status) ||
          Boolean(options.sourceState) ||
          Boolean(options.aiScore && options.aiScore !== 'all') ||
          Boolean(options.content && options.content !== 'all') ||
          Boolean(options.search?.trim());
        const emptyReason: WorkspaceEmptyReason =
          filteredTotal > 0
            ? 'none'
            : scopeTotal > 0
              ? 'filtered'
              : hasFilters
                ? 'filtered'
                : 'truly_empty';

        return {
          resolvedScope,
          total,
          scopeTotal,
          filteredTotal,
          emptyReason,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
          pageSize,
        };
      }

      const baseScopeWhere = buildWorkspaceScopeWhere(resolvedScope);
      const visibleWhere = buildWorkspaceWhereClause({
        resolvedScope,
        status: options.status,
        sourceState: options.sourceState,
        aiScore: options.aiScore,
        content: options.content,
        search: options.search,
      });

      const scopeCountRows = await tx.select({ total: count() }).from(translations).where(baseScopeWhere);
      const hasFilters =
        Boolean(options.status) ||
        Boolean(options.sourceState) ||
        Boolean(options.aiScore && options.aiScore !== 'all') ||
        Boolean(options.content && options.content !== 'all') ||
        Boolean(options.search?.trim());
      const filteredCountRows = hasFilters
        ? await tx
            .select({ total: count() })
            .from(translations)
            .leftJoin(lot51StringSources, eq(translations.sourceId, lot51StringSources.id))
            .leftJoin(
              projectSourceStrings,
              and(
                eq(projectSourceStrings.fileId, translations.fileId),
                eq(projectSourceStrings.instanceId, translations.instanceId),
                eq(projectSourceStrings.sourceScopeKind, translations.sourceScopeKind),
                eq(projectSourceStrings.sourceScopeKey, translations.sourceScopeKey)
              )
            )
            .where(visibleWhere)
        : scopeCountRows;

      const scopeTotal = Number(scopeCountRows[0]?.total ?? 0);
      const filteredTotal = Number(filteredCountRows[0]?.total ?? 0);
      const total = filteredTotal;
      const emptyReason: WorkspaceEmptyReason =
        filteredTotal > 0
          ? 'none'
          : scopeTotal > 0
            ? 'filtered'
            : hasFilters
              ? 'filtered'
              : resolvedScope.workspaceKind === 'vanilla'
                ? 'unsynced'
                : 'truly_empty';

      return {
        resolvedScope,
        total,
        scopeTotal,
        filteredTotal,
        emptyReason,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
        pageSize,
      };
    });
  } catch (error) {
    throw new DatabaseError('Failed to count workspace strings', error);
  }
}

export async function listWorkspaceTranslationIdsForBulkScope(
  filters: WorkspaceBulkFilterInput = {},
  pagination: { offset?: number; limit?: number } = {}
): Promise<WorkspaceBulkTranslationIdPage> {
  const offset = Math.max(0, Math.floor(pagination.offset ?? 0));
  const limit = getPageSize(pagination.limit ?? 1000);

  try {
    const resolvedScope = await resolveWorkspaceAssignment({
      projectId: filters.projectId,
      fileId: filters.fileId,
    });

    if (resolvedScope.workspaceKind === 'vanilla' && resolvedScope.sourceScopeKind === 'pack') {
      const visibleWhere = buildVanillaSourceWhereClause({
        resolvedScope,
        sourceLangs: await getPresentSourceLangs(),
        packs: filters.packs,
        status: filters.status,
        sourceState: filters.sourceState,
        aiScore: filters.aiScore,
        content: filters.content,
        search: filters.search,
      });
      const eligibleWhere = and(visibleWhere, isNotNull(translations.id));
      const [rows, countRows] = await Promise.all([
        db
          .select({ id: translations.id })
          .from(lot51StringSources)
          .innerJoin(projectFiles, buildVanillaSourceFileJoin(resolvedScope))
          .leftJoin(translations, buildVanillaTargetJoinForSource(resolvedScope))
          .where(eligibleWhere)
          .orderBy(asc(lot51StringSources.pack), asc(lot51StringSources.instanceId), asc(lot51StringSources.id))
          .limit(limit)
          .offset(offset),
        db
          .select({ total: count() })
          .from(lot51StringSources)
          .innerJoin(projectFiles, buildVanillaSourceFileJoin(resolvedScope))
          .leftJoin(translations, buildVanillaTargetJoinForSource(resolvedScope))
          .where(eligibleWhere),
      ]);

      const ids = rows
        .map((row) => row.id)
        .filter((id): id is number => id !== null && Number.isInteger(id) && id > 0);
      const total = Number(countRows[0]?.total ?? 0);
      const nextOffset = offset + rows.length < total ? offset + rows.length : null;

      return { resolvedScope, ids, total, offset, limit, nextOffset };
    }

    const visibleWhere = buildWorkspaceWhereClause({
      resolvedScope,
      status: filters.status,
      sourceState: filters.sourceState,
      aiScore: filters.aiScore,
      content: filters.content,
      search: filters.search,
    });
    const eligibleWhere = visibleWhere ? and(visibleWhere, isNotNull(translations.id)) : isNotNull(translations.id);
    const [rows, countRows] = await Promise.all([
      db
        .select({ id: translations.id })
        .from(translations)
        .leftJoin(lot51StringSources, eq(translations.sourceId, lot51StringSources.id))
        .leftJoin(
          projectSourceStrings,
          and(
            eq(projectSourceStrings.fileId, translations.fileId),
            eq(projectSourceStrings.instanceId, translations.instanceId),
            eq(projectSourceStrings.sourceScopeKind, translations.sourceScopeKind),
            eq(projectSourceStrings.sourceScopeKey, translations.sourceScopeKey)
          )
        )
        .where(eligibleWhere)
        .orderBy(asc(translations.id))
        .limit(limit)
        .offset(offset),
      db
        .select({ total: count() })
        .from(translations)
        .leftJoin(lot51StringSources, eq(translations.sourceId, lot51StringSources.id))
        .leftJoin(
          projectSourceStrings,
          and(
            eq(projectSourceStrings.fileId, translations.fileId),
            eq(projectSourceStrings.instanceId, translations.instanceId),
            eq(projectSourceStrings.sourceScopeKind, translations.sourceScopeKind),
            eq(projectSourceStrings.sourceScopeKey, translations.sourceScopeKey)
          )
        )
        .where(eligibleWhere),
    ]);

    const ids = rows
      .map((row) => row.id)
      .filter((id): id is number => id !== null && Number.isInteger(id) && id > 0);
    const total = Number(countRows[0]?.total ?? 0);
    const nextOffset = offset + rows.length < total ? offset + rows.length : null;

    return { resolvedScope, ids, total, offset, limit, nextOffset };
  } catch (error) {
    throw new DatabaseError('Failed to resolve workspace translation ids for bulk queueing', error);
  }
}
