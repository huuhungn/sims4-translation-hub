import { createHash } from 'node:crypto';
import { and, asc, count, eq, gt, ilike, inArray, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { auditLog, lot51StringSources, projectFiles, projects, translations } from '@/db/schema';
import { DatabaseError, ValidationError } from '@/lib/errors';
import {
  DEFAULT_LOCALE_NAME,
  DEFAULT_PACK_TAG,
  getLocaleDisplayName,
  getLocaleQueryValues,
  LOCALE_OPTIONS,
  normalizeLocaleName,
  normalizePackTag,
  PACK_OPTIONS,
} from '@/lib/sims-reference';
import { scheduleSemanticRemoval } from './semantic-memory.service';
import { DEFAULT_PROJECT_KEY, ensureDefaultWorkspaceAssignment } from './project.service';

const DICTIONARY_UPLOAD_CHUNK_SIZE = 1_000;
const ROOT_ARRAY_KEYS = ['items', 'data', 'strings', 'results'] as const;
const TARGET_LOCALE_NAME = 'Vietnamese';

type UnknownRecord = Record<string, unknown>;

export interface DictionaryUploadOptions {
  fallbackLocale?: string;
  fallbackPackTag?: string;
}

export interface DictionaryUploadRecord {
  instanceId: string;
  instanceIdShort: string;
  value: string;
  pack: string;
  lang: string;
  contentHash: string;
  sourceHash: string;
}

export interface DictionaryUploadParseResult {
  receivedCount: number;
  processedCount: number;
  invalidCount: number;
  errorsSample: Array<{ index: number; reason: string }>;
  records: DictionaryUploadRecord[];
}

export interface DictionaryUploadResult {
  receivedCount: number;
  processedCount: number;
  insertedCount: number;
  updatedCount: number;
  sourceInsertedCount: number;
  sourceUpdatedCount: number;
  targetInsertedCount: number;
  targetUpdatedCount: number;
  staleMarkedCount: number;
  orphanCount: number;
  invalidCount: number;
  errorsSample: Array<{ index: number; reason: string }>;
}

export interface DictionarySearchOptions {
  q?: string;
  locales?: string[];
  packs?: string[];
  cursor?: string;
  page?: number;
  limit?: number;
}

export interface DictionarySearchItem {
  sourceId: string;
  instanceId: string;
  instanceIdShort: string;
  hexKey: string;
  text: string;
  pack: string;
  locale: string;
}

export interface DictionarySearchResult {
  items: DictionarySearchItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  nextCursor: string | null;
  hasMore: boolean;
  availableFilters: {
    locales: string[];
    packs: string[];
  };
}

function isObject(value: unknown): value is UnknownRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeString(value: unknown): string {
  return String(value ?? '').trim();
}

function normalizeText(value: unknown): string {
  return String(value ?? '').replace(/\r\n/g, '\n').trim();
}

function toHexShort(value: string): string {
  const normalized = value.trim().toUpperCase();
  const withoutPrefix = normalized.startsWith('0X') ? normalized.slice(2) : normalized;
  const compact = withoutPrefix.replace(/[^0-9A-F]/g, '');
  return compact.length > 0 ? compact : withoutPrefix;
}

function toHexDisplay(value: string): string {
  const short = toHexShort(value);
  if (!short) {
    return '0x0';
  }

  return `0x${short}`;
}

function computeSourceHash(record: DictionaryUploadRecord): string {
  return createHash('sha256')
    .update(`${record.instanceId}|${record.pack}|${record.lang}|${record.value}`)
    .digest('hex');
}

function computeContentHash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function isEnglishLocale(value: string): boolean {
  return normalizeLocaleName(value) === DEFAULT_LOCALE_NAME;
}

function isVietnameseLocale(value: string): boolean {
  const normalized = String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  return normalized === 'vietnamese' || normalized === 'vi' || normalized === 'vivn';
}

function normalizePage(value?: number): number {
  if (!value || Number.isNaN(value) || value < 1) {
    return 1;
  }

  return Math.floor(value);
}

function normalizeLimit(value?: number): number {
  if (!value || Number.isNaN(value) || value < 1) {
    return 100;
  }

  return Math.min(Math.floor(value), 1000);
}

function chunkArray<T>(items: T[], chunkSize: number): T[][] {
  const chunks: T[][] = [];

  for (let index = 0; index < items.length; index += chunkSize) {
    chunks.push(items.slice(index, index + chunkSize));
  }

  return chunks;
}

type DictionaryCursor = {
  instanceId: string;
  sourceId: string;
};

function encodeDictionaryCursor(row: DictionaryCursor): string {
  return Buffer.from(JSON.stringify(row), 'utf8').toString('base64url');
}

function decodeDictionaryCursor(cursor?: string | null): DictionaryCursor | null {
  if (!cursor) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Partial<DictionaryCursor>;
    if (!parsed.instanceId || !parsed.sourceId) {
      return null;
    }
    return { instanceId: parsed.instanceId, sourceId: parsed.sourceId };
  } catch {
    return null;
  }
}

function getFieldFromItem(
  raw: UnknownRecord,
  source: UnknownRecord | null,
  candidates: string[]
): unknown {
  for (const field of candidates) {
    if (field in raw && raw[field] !== undefined && raw[field] !== null) {
      return raw[field];
    }
  }

  if (!source) {
    return undefined;
  }

  for (const field of candidates) {
    if (field in source && source[field] !== undefined && source[field] !== null) {
      return source[field];
    }
  }

  return undefined;
}

function resolveFallbackLocale(payload: unknown, options?: DictionaryUploadOptions): string {
  if (options?.fallbackLocale && options.fallbackLocale.trim().length > 0) {
    return normalizeLocaleName(options.fallbackLocale);
  }

  if (isObject(payload)) {
    const inferred = normalizeString(payload.fallbackLocale ?? payload.fallback_locale);
    if (inferred) {
      return normalizeLocaleName(inferred);
    }
  }

  return DEFAULT_LOCALE_NAME;
}

function resolveFallbackPackTag(payload: unknown, options?: DictionaryUploadOptions): string {
  if (options?.fallbackPackTag && options.fallbackPackTag.trim().length > 0) {
    return normalizePackTag(options.fallbackPackTag);
  }

  if (isObject(payload)) {
    const inferred = normalizeString(
      payload.fallbackPackTag ?? payload.fallback_pack_tag ?? payload.fallbackPack ?? payload.fallback_pack
    );
    if (inferred) {
      return normalizePackTag(inferred);
    }
  }

  return DEFAULT_PACK_TAG;
}

function extractRawItems(payload: unknown, depth = 0): unknown[] | null {
  if (Array.isArray(payload)) {
    return payload;
  }

  if (!isObject(payload) || depth > 4) {
    return null;
  }

  for (const key of ROOT_ARRAY_KEYS) {
    const value = payload[key];
    if (Array.isArray(value)) {
      return value;
    }
  }

  const hitsContainer = payload.hits;
  if (isObject(hitsContainer) && Array.isArray(hitsContainer.hits)) {
    return hitsContainer.hits;
  }

  for (const key of [...ROOT_ARRAY_KEYS, 'hits']) {
    const nested = extractRawItems(payload[key], depth + 1);
    if (nested) {
      return nested;
    }
  }

  return null;
}

function parseInputRecord(
  raw: unknown,
  index: number,
  options: Required<DictionaryUploadOptions>
): { record?: DictionaryUploadRecord; error?: string } {
  if (!isObject(raw)) {
    return { error: 'Item is not a JSON object.' };
  }

  const source = isObject(raw._source) ? raw._source : null;

  const rawInstanceId = normalizeString(
    getFieldFromItem(raw, source, ['instance_id', 'instanceId', 'key', 'Key', 'id'])
  );
  const rawText = normalizeText(
    getFieldFromItem(raw, source, ['text', 'value', 'Value'])
  );
  const rawPack = normalizeString(
    getFieldFromItem(raw, source, ['pack', 'Pack', 'pack_tag', 'packTag', 'dlc_tag', 'dlcTag'])
  );
  const rawLocale = normalizeString(
    getFieldFromItem(raw, source, ['locale', 'Locale', 'lang', 'language', 'Language'])
  );
  const providedShort = normalizeString(
    getFieldFromItem(raw, source, ['instance_id_short', 'instanceIdShort'])
  );

  if (!rawInstanceId) {
    return { error: 'Missing instance_id.' };
  }

  if (!rawText) {
    return { error: 'Missing text.' };
  }

  const resolvedPack = normalizePackTag(rawPack || options.fallbackPackTag) || DEFAULT_PACK_TAG;
  const resolvedLocale = normalizeLocaleName(rawLocale || options.fallbackLocale) || DEFAULT_LOCALE_NAME;
  const instanceIdShort = providedShort ? toHexShort(providedShort) : toHexShort(rawInstanceId);

  if (!instanceIdShort) {
    return { error: 'Unable to derive instance_id_short.' };
  }

  if (index < 0) {
    return { error: 'Unexpected parse index.' };
  }

  return {
    record: {
      instanceId: toHexDisplay(rawInstanceId),
      instanceIdShort,
      value: rawText,
      pack: resolvedPack,
      lang: resolvedLocale,
      contentHash: computeContentHash(rawText),
      sourceHash: '',
    },
  };
}

function dedupeByNaturalKey(records: DictionaryUploadRecord[]): DictionaryUploadRecord[] {
  const byKey = new Map<string, DictionaryUploadRecord>();

  for (const record of records) {
    byKey.set(`${record.instanceId}|${record.pack}|${record.lang}`, record);
  }

  return [...byKey.values()];
}

async function markTranslationsStaleForChangedSources(
  changedRecords: DictionaryUploadRecord[]
): Promise<number> {
  if (changedRecords.length === 0) {
    return 0;
  }

  const englishChanges = changedRecords.filter((record) => normalizeLocaleName(record.lang) === DEFAULT_LOCALE_NAME);
  if (englishChanges.length === 0) {
    return 0;
  }

  try {
    const instanceIds = [...new Set(englishChanges.map((record) => record.instanceId))];
    const dlcTags = [...new Set(englishChanges.map((record) => record.pack))];
    const changedKeys = new Set(englishChanges.map((record) => `${record.instanceId}|${record.pack}`));
    const sourceRows = await db
      .select({
        id: lot51StringSources.id,
        instanceId: lot51StringSources.instanceId,
        pack: lot51StringSources.pack,
      })
      .from(lot51StringSources)
      .where(
        and(
          inArray(lot51StringSources.instanceId, instanceIds),
          inArray(lot51StringSources.pack, dlcTags),
          inArray(lot51StringSources.lang, getLocaleQueryValues(DEFAULT_LOCALE_NAME))
        )
      );
    const changedSourceIds = sourceRows
      .filter((row) => changedKeys.has(`${row.instanceId}|${row.pack}`))
      .map((row) => row.id);
    const staleLookupClauses = [
      and(
        inArray(translations.instanceId, instanceIds),
        inArray(translations.dlcTag, dlcTags)
      ),
      and(
        inArray(translations.entryKey, instanceIds),
        inArray(translations.entryPack, dlcTags)
      ),
    ];

    if (changedSourceIds.length > 0) {
      staleLookupClauses.unshift(inArray(translations.sourceId, changedSourceIds));
    }

    const existingTranslations = await db
      .select({
        id: translations.id,
        sourceId: translations.sourceId,
        instanceId: translations.instanceId,
        dlcTag: translations.dlcTag,
        entryKey: translations.entryKey,
        entryPack: translations.entryPack,
        status: translations.status,
      })
      .from(translations)
      .where(or(...staleLookupClauses));

    const matchingTranslations = existingTranslations.filter((row) =>
      (row.sourceId ? changedSourceIds.includes(row.sourceId) : false) ||
      changedKeys.has(`${row.instanceId}|${row.dlcTag}`) ||
      changedKeys.has(`${row.entryKey}|${row.entryPack}`)
    );

    if (matchingTranslations.length === 0) {
      return 0;
    }

    const approvedIds = matchingTranslations
      .filter((row) => row.status === 'approved')
      .map((row) => row.id);
    const staleIds = matchingTranslations.map((row) => row.id);
    const now = new Date();

    await db.transaction(async (tx) => {
      await tx
        .update(translations)
        .set({
          status: 'pending',
          candidateScores: null,
          confidenceScore: null,
          evaluationReason: 'Source English changed; translation requires review.',
          evaluatedAt: null,
          updatedAt: now,
        })
        .where(inArray(translations.id, staleIds));

      await tx.insert(auditLog).values(
        matchingTranslations.map((row) => ({
          action: 'translation.source_changed',
          entityType: 'translations',
          entityId: row.id,
          details: {
            instanceId: row.instanceId,
            dlcTag: row.dlcTag,
            previousStatus: row.status,
            newStatus: 'pending',
          },
          performedBy: 'system',
          createdAt: now,
        }))
      );
    });

    await Promise.all(approvedIds.map((translationId) => scheduleSemanticRemoval(translationId)));
    return staleIds.length;
  } catch (error) {
    throw new DatabaseError('Failed to mark translations stale after source changes', error);
  }
}

function buildDictionaryWhereClause(input: DictionarySearchOptions) {
  const clauses = [];
  const q = normalizeString(input.q);
  const locales = [...new Set((input.locales ?? []).flatMap((value) => getLocaleQueryValues(value)).filter(Boolean))];
  const packs = (input.packs ?? [])
    .map((value) => normalizePackTag(normalizeString(value)))
    .filter(Boolean);

  if (locales.length > 0) {
    clauses.push(inArray(lot51StringSources.lang, locales));
  }

  if (packs.length > 0) {
    clauses.push(inArray(lot51StringSources.pack, packs));
  }

  if (q) {
    const wildcard = `%${q}%`;
    clauses.push(
      or(
        ilike(lot51StringSources.instanceId, wildcard),
        ilike(lot51StringSources.instanceIdShort, wildcard),
        ilike(lot51StringSources.value, wildcard)
      )!
    );
  }

  if (clauses.length === 0) {
    return undefined;
  }

  if (clauses.length === 1) {
    return clauses[0];
  }

  return and(...clauses);
}

export function parseDictionaryUploadPayload(
  payload: unknown,
  options: DictionaryUploadOptions = {}
): DictionaryUploadParseResult {
  const rawItems = extractRawItems(payload);
  const resolvedFallbackLocale = resolveFallbackLocale(payload, options);
  const resolvedFallbackPackTag = resolveFallbackPackTag(payload, options);

  if (!rawItems) {
    return {
      receivedCount: 0,
      processedCount: 0,
      invalidCount: 1,
      errorsSample: [{ index: -1, reason: 'Payload must contain an array, envelope array, or hits.hits source.' }],
      records: [],
    };
  }

  const errorsSample: Array<{ index: number; reason: string }> = [];
  const validRecords: DictionaryUploadRecord[] = [];

  rawItems.forEach((raw, index) => {
    const parsed = parseInputRecord(raw, index, {
      fallbackLocale: resolvedFallbackLocale,
      fallbackPackTag: resolvedFallbackPackTag,
    });
    if (parsed.record) {
      validRecords.push({
        ...parsed.record,
        sourceHash: computeSourceHash(parsed.record),
      });
      return;
    }

    if (errorsSample.length < 20) {
      errorsSample.push({
        index,
        reason: parsed.error ?? 'Invalid item.',
      });
    }
  });

  const dedupedRecords = dedupeByNaturalKey(validRecords);

  return {
    receivedCount: rawItems.length,
    processedCount: dedupedRecords.length,
    invalidCount: rawItems.length - validRecords.length,
    errorsSample,
    records: dedupedRecords,
  };
}

export async function upsertDictionaryRecords(records: DictionaryUploadRecord[]): Promise<{
  insertedCount: number;
  updatedCount: number;
  sourceInsertedCount: number;
  sourceUpdatedCount: number;
  targetInsertedCount: number;
  targetUpdatedCount: number;
  staleMarkedCount: number;
  orphanCount: number;
  errorsSample: Array<{ index: number; reason: string }>;
}> {
  if (records.length === 0) {
    return {
      insertedCount: 0,
      updatedCount: 0,
      sourceInsertedCount: 0,
      sourceUpdatedCount: 0,
      targetInsertedCount: 0,
      targetUpdatedCount: 0,
      staleMarkedCount: 0,
      orphanCount: 0,
      errorsSample: [],
    };
  }

  let sourceInsertedCount = 0;
  let sourceUpdatedCount = 0;
  let targetInsertedCount = 0;
  let targetUpdatedCount = 0;
  let staleMarkedCount = 0;
  let orphanCount = 0;
  const errorsSample: Array<{ index: number; reason: string }> = [];
  const changedRecords: DictionaryUploadRecord[] = [];

  try {
    const sourceRecords = records.filter((record) => isEnglishLocale(record.lang));
    const targetRecords = records.filter((record) => isVietnameseLocale(record.lang));
    const unsupportedRecords = records.filter(
      (record) => !isEnglishLocale(record.lang) && !isVietnameseLocale(record.lang)
    );

    for (const [index, record] of unsupportedRecords.entries()) {
      if (errorsSample.length < 20) {
        errorsSample.push({
          index,
          reason: `Unsupported locale "${record.lang}". Only English source rows and Vietnamese target rows are accepted.`,
        });
      }
    }

    const chunks = chunkArray(sourceRecords, DICTIONARY_UPLOAD_CHUNK_SIZE);

    for (const chunk of chunks) {
      const uniqueInstanceIds = [...new Set(chunk.map((record) => record.instanceId))];

      const existingRows = await db
        .select({
          instanceId: lot51StringSources.instanceId,
          pack: lot51StringSources.pack,
          lang: lot51StringSources.lang,
          contentHash: lot51StringSources.contentHash,
        })
        .from(lot51StringSources)
        .where(inArray(lot51StringSources.instanceId, uniqueInstanceIds));

      const existingByKey = new Map(
        existingRows.map((row) => [`${row.instanceId}|${row.pack}|${row.lang}`, row])
      );

      const now = new Date();
      const upsertRows = chunk.map((record) => {
        const key = `${record.instanceId}|${record.pack}|${record.lang}`;
        const existing = existingByKey.get(key);

        if (existing) {
          sourceUpdatedCount += 1;
          if (existing.contentHash !== record.contentHash) {
            changedRecords.push(record);
          }
        } else {
          sourceInsertedCount += 1;
        }

        return {
          instanceId: record.instanceId,
          instanceIdShort: record.instanceIdShort,
          value: record.value,
          pack: record.pack,
          lang: record.lang,
          contentHash: record.contentHash,
          sourceHash: record.sourceHash,
          lastSeenAt: now,
          updatedAt: now,
          lastSyncRunId: null,
        };
      });

      await db
        .insert(lot51StringSources)
        .values(upsertRows)
        .onConflictDoUpdate({
          target: [lot51StringSources.instanceId, lot51StringSources.pack, lot51StringSources.lang],
          set: {
            instanceIdShort: sql`excluded.instance_id_short`,
            value: sql`excluded.value`,
            contentHash: sql`excluded.content_hash`,
            sourceHash: sql`excluded.source_hash`,
            lastSeenAt: sql`excluded.last_seen_at`,
            updatedAt: sql`excluded.updated_at`,
            lastSyncRunId: null,
          },
        });
    }

    staleMarkedCount = await markTranslationsStaleForChangedSources(changedRecords);

    if (targetRecords.length > 0) {
      await ensureDefaultWorkspaceAssignment();
      const [vanillaProject] = await db
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.key, DEFAULT_PROJECT_KEY))
        .limit(1);

      if (!vanillaProject) {
        throw new DatabaseError('Default vanilla workspace project was not found.');
      }

      const targetChunks = chunkArray(targetRecords, DICTIONARY_UPLOAD_CHUNK_SIZE);

      for (const chunk of targetChunks) {
        const instanceIds = [...new Set(chunk.map((record) => record.instanceId))];
        const packs = [...new Set(chunk.map((record) => record.pack))];
        const sourceRows = await db
          .select({
            id: lot51StringSources.id,
            instanceId: lot51StringSources.instanceId,
            instanceIdShort: lot51StringSources.instanceIdShort,
            pack: lot51StringSources.pack,
            value: lot51StringSources.value,
            contentHash: lot51StringSources.contentHash,
          })
          .from(lot51StringSources)
          .where(
            and(
              inArray(lot51StringSources.instanceId, instanceIds),
              inArray(lot51StringSources.pack, packs),
              inArray(lot51StringSources.lang, getLocaleQueryValues(DEFAULT_LOCALE_NAME))
            )
          );
        const sourceByKey = new Map(sourceRows.map((row) => [`${row.instanceId}|${row.pack}`, row]));

        const fileRows = await db
          .select({
            id: projectFiles.id,
            title: projectFiles.title,
            sourceScopeKey: projectFiles.sourceScopeKey,
          })
          .from(projectFiles)
          .where(
            and(
              eq(projectFiles.projectId, vanillaProject.id),
              eq(projectFiles.sourceScopeKind, 'pack'),
              inArray(projectFiles.sourceScopeKey, packs)
            )
          );
        const fileByPack = new Map(fileRows.map((row) => [row.sourceScopeKey, row]));

        const now = new Date();
        const upsertTargets = [];

        for (const record of chunk) {
          const source = sourceByKey.get(`${record.instanceId}|${record.pack}`);
          const file = fileByPack.get(record.pack);

          if (!source || !file) {
            orphanCount += 1;
            if (errorsSample.length < 20) {
              errorsSample.push({
                index: orphanCount - 1,
                reason: `Vietnamese row ${record.instanceId}/${record.pack} skipped because no English source row exists.`,
              });
            }
            continue;
          }

          upsertTargets.push({
            sourceId: source.id,
            entryKey: source.instanceId,
            entryPack: source.pack,
            targetLocale: TARGET_LOCALE_NAME,
            sourceContentHashAtLastEdit: source.contentHash,
            instanceId: source.instanceId,
            projectId: vanillaProject.id,
            fileId: file.id,
            dlcTag: source.pack,
            sourceScopeKind: 'pack' as const,
            sourceScopeKey: source.pack,
            sourceLabel: file.title,
            categoryTag: null,
            stringKey: source.instanceId,
            englishText: source.value,
            vietnameseText: record.value,
            status: 'human_edited' as const,
            version: 1,
            lastEditedBy: 'dictionary-import',
            lastEditedAt: now,
            updatedAt: now,
          });
        }

        if (upsertTargets.length === 0) {
          continue;
        }

        const existingTargets = await db
          .select({
            sourceId: translations.sourceId,
            fileId: translations.fileId,
            targetLocale: translations.targetLocale,
          })
          .from(translations)
          .where(
            and(
              inArray(translations.sourceId, upsertTargets.map((row) => row.sourceId)),
              inArray(translations.fileId, upsertTargets.map((row) => row.fileId)),
              eq(translations.targetLocale, TARGET_LOCALE_NAME)
            )
          );
        const existingTargetKeys = new Set(
          existingTargets.map((row) => `${row.sourceId}|${row.fileId}|${row.targetLocale}`)
        );

        for (const row of upsertTargets) {
          if (existingTargetKeys.has(`${row.sourceId}|${row.fileId}|${row.targetLocale}`)) {
            targetUpdatedCount += 1;
          } else {
            targetInsertedCount += 1;
          }
        }

        await db
          .insert(translations)
          .values(upsertTargets)
          .onConflictDoUpdate({
            target: [translations.sourceId, translations.fileId, translations.targetLocale],
            set: {
              entryKey: sql`excluded.entry_key`,
              entryPack: sql`excluded.entry_pack`,
              instanceId: sql`excluded.instance_id`,
              dlcTag: sql`excluded.dlc_tag`,
              sourceScopeKind: sql`excluded.source_scope_kind`,
              sourceScopeKey: sql`excluded.source_scope_key`,
              sourceLabel: sql`excluded.source_label`,
              stringKey: sql`excluded.string_key`,
              englishText: sql`excluded.english_text`,
              vietnameseText: sql`excluded.vietnamese_text`,
              sourceContentHashAtLastEdit: sql`excluded.source_content_hash_at_last_edit`,
              status: sql`case when ${translations.status} = 'approved' then ${translations.status} else 'human_edited' end`,
              lastEditedBy: 'dictionary-import',
              lastEditedAt: sql`excluded.last_edited_at`,
              updatedAt: sql`excluded.updated_at`,
            },
          });
      }
    }

    const insertedCount = sourceInsertedCount + targetInsertedCount;
    const updatedCount = sourceUpdatedCount + targetUpdatedCount;

    return {
      insertedCount,
      updatedCount,
      sourceInsertedCount,
      sourceUpdatedCount,
      targetInsertedCount,
      targetUpdatedCount,
      staleMarkedCount,
      orphanCount,
      errorsSample,
    };
  } catch (error) {
    throw new DatabaseError('Failed to upsert dictionary records', error);
  }
}

export async function ingestDictionaryPayload(
  payload: unknown,
  options: DictionaryUploadOptions = {}
): Promise<DictionaryUploadResult> {
  const parsed = parseDictionaryUploadPayload(payload, options);

  if (parsed.receivedCount === 0 && parsed.processedCount === 0) {
    throw new ValidationError(parsed.errorsSample[0]?.reason ?? 'Invalid upload payload.');
  }

  const upsert = await upsertDictionaryRecords(parsed.records);

  return {
    receivedCount: parsed.receivedCount,
    processedCount: parsed.processedCount,
    insertedCount: upsert.insertedCount,
    updatedCount: upsert.updatedCount,
    sourceInsertedCount: upsert.sourceInsertedCount,
    sourceUpdatedCount: upsert.sourceUpdatedCount,
    targetInsertedCount: upsert.targetInsertedCount,
    targetUpdatedCount: upsert.targetUpdatedCount,
    staleMarkedCount: upsert.staleMarkedCount,
    orphanCount: upsert.orphanCount,
    invalidCount: parsed.invalidCount + upsert.errorsSample.length,
    errorsSample: [...parsed.errorsSample, ...upsert.errorsSample].slice(0, 20),
  };
}

function buildLocaleSpecificUploadResult(
  parsed: DictionaryUploadParseResult,
  acceptedRecords: DictionaryUploadRecord[],
  rejectedReason: string,
  upsert: Awaited<ReturnType<typeof upsertDictionaryRecords>>
): DictionaryUploadResult {
  const acceptedKeys = new Set(acceptedRecords.map((record) => `${record.instanceId}|${record.pack}|${record.lang}`));
  const rejectedSamples = parsed.records
    .filter((record) => !acceptedKeys.has(`${record.instanceId}|${record.pack}|${record.lang}`))
    .slice(0, Math.max(0, 20 - parsed.errorsSample.length))
    .map((record, index) => ({
      index,
      reason: `${rejectedReason}: ${record.instanceId}/${record.pack}/${record.lang}`,
    }));
  const rejectedCount = parsed.records.length - acceptedRecords.length;

  return {
    receivedCount: parsed.receivedCount,
    processedCount: acceptedRecords.length,
    insertedCount: upsert.insertedCount,
    updatedCount: upsert.updatedCount,
    sourceInsertedCount: upsert.sourceInsertedCount,
    sourceUpdatedCount: upsert.sourceUpdatedCount,
    targetInsertedCount: upsert.targetInsertedCount,
    targetUpdatedCount: upsert.targetUpdatedCount,
    staleMarkedCount: upsert.staleMarkedCount,
    orphanCount: upsert.orphanCount,
    invalidCount: parsed.invalidCount + rejectedCount + upsert.errorsSample.length,
    errorsSample: [...parsed.errorsSample, ...rejectedSamples, ...upsert.errorsSample].slice(0, 20),
  };
}

export async function ingestSourceDictionaryPayload(
  payload: unknown,
  options: DictionaryUploadOptions = {}
): Promise<DictionaryUploadResult> {
  const parsed = parseDictionaryUploadPayload(payload, options);

  if (parsed.receivedCount === 0 && parsed.processedCount === 0) {
    throw new ValidationError(parsed.errorsSample[0]?.reason ?? 'Invalid source upload payload.');
  }

  const sourceRecords = parsed.records.filter((record) => isEnglishLocale(record.lang));
  const upsert = await upsertDictionaryRecords(sourceRecords);

  return buildLocaleSpecificUploadResult(
    parsed,
    sourceRecords,
    'Skipped non-English row for source ingest',
    upsert
  );
}

export async function ingestTranslationDictionaryPayload(
  payload: unknown,
  options: DictionaryUploadOptions = {}
): Promise<DictionaryUploadResult> {
  const parsed = parseDictionaryUploadPayload(payload, options);

  if (parsed.receivedCount === 0 && parsed.processedCount === 0) {
    throw new ValidationError(parsed.errorsSample[0]?.reason ?? 'Invalid translation upload payload.');
  }

  const targetRecords = parsed.records.filter((record) => isVietnameseLocale(record.lang));
  const upsert = await upsertDictionaryRecords(targetRecords);

  return buildLocaleSpecificUploadResult(
    parsed,
    targetRecords,
    'Skipped non-Vietnamese row for translation ingest',
    upsert
  );
}

export async function searchDictionary(options: DictionarySearchOptions = {}): Promise<DictionarySearchResult> {
  const page = normalizePage(options.page);
  const limit = normalizeLimit(options.limit);
  const offset = (page - 1) * limit;
  const whereExpr = buildDictionaryWhereClause(options);
  const cursor = decodeDictionaryCursor(options.cursor);
  const cursorWhere = cursor
    ? or(
        gt(lot51StringSources.instanceId, cursor.instanceId),
        and(
          eq(lot51StringSources.instanceId, cursor.instanceId),
          gt(lot51StringSources.id, cursor.sourceId)
        )
      )
    : undefined;
  const visibleWhere = cursorWhere && whereExpr ? and(whereExpr, cursorWhere) : (cursorWhere ?? whereExpr);

  try {
    const [rows, totalRows, localeRows, packRows] = await Promise.all([
      db
        .select({
          sourceId: lot51StringSources.id,
          instanceId: lot51StringSources.instanceId,
          instanceIdShort: lot51StringSources.instanceIdShort,
          value: lot51StringSources.value,
          pack: lot51StringSources.pack,
          lang: lot51StringSources.lang,
        })
        .from(lot51StringSources)
        .where(visibleWhere)
        .orderBy(asc(lot51StringSources.instanceId), asc(lot51StringSources.id))
        .limit(limit + 1)
        .offset(options.cursor ? 0 : offset),
      db.select({ total: count() }).from(lot51StringSources).where(whereExpr),
      db
        .select({ locale: lot51StringSources.lang })
        .from(lot51StringSources)
        .groupBy(lot51StringSources.lang)
        .orderBy(asc(lot51StringSources.lang)),
      db
        .select({ pack: lot51StringSources.pack })
        .from(lot51StringSources)
        .groupBy(lot51StringSources.pack)
        .orderBy(asc(lot51StringSources.pack)),
    ]);

    const total = Number(totalRows[0]?.total ?? 0);
    const totalPages = total === 0 ? 1 : Math.ceil(total / limit);
    const visibleRows = rows.slice(0, limit);
    const hasMore = rows.length > limit;
    const lastRow = visibleRows.at(-1);
    const nextCursor = hasMore && lastRow
      ? encodeDictionaryCursor({
          instanceId: lastRow.instanceId,
          sourceId: lastRow.sourceId,
        })
      : null;
    const localeOrder = new Map(LOCALE_OPTIONS.map((option, index) => [option.name, index]));
    const packOrder = new Map(PACK_OPTIONS.map((option, index) => [option.tag, index]));
    const normalizedLocaleFilters = [...new Set(localeRows.map((row) => getLocaleDisplayName(row.locale)).filter(Boolean))].sort(
      (left, right) => {
        const leftOrder = localeOrder.get(left) ?? Number.MAX_SAFE_INTEGER;
        const rightOrder = localeOrder.get(right) ?? Number.MAX_SAFE_INTEGER;
        if (leftOrder !== rightOrder) {
          return leftOrder - rightOrder;
        }
        return left.localeCompare(right);
      }
    );
    const normalizedPackFilters = [...new Set(packRows.map((row) => normalizePackTag(row.pack)).filter(Boolean))].sort(
      (left, right) => {
        const leftOrder = packOrder.get(left) ?? Number.MAX_SAFE_INTEGER;
        const rightOrder = packOrder.get(right) ?? Number.MAX_SAFE_INTEGER;
        if (leftOrder !== rightOrder) {
          return leftOrder - rightOrder;
        }
        return left.localeCompare(right);
      }
    );

    return {
      items: visibleRows.map((row) => ({
        sourceId: row.sourceId,
        instanceId: row.instanceId,
        instanceIdShort: row.instanceIdShort,
        hexKey: toHexDisplay(row.instanceId),
        text: row.value,
        pack: normalizePackTag(row.pack) || row.pack,
        locale: getLocaleDisplayName(row.lang),
      })),
      total,
      page,
      limit,
      totalPages,
      nextCursor,
      hasMore,
      availableFilters: {
        locales: normalizedLocaleFilters,
        packs: normalizedPackFilters,
      },
    };
  } catch (error) {
    throw new DatabaseError('Failed to search dictionary strings', error);
  }
}

export function formatHexDictionaryKey(value: string): string {
  return toHexDisplay(value);
}
