import { createHash, randomUUID } from 'node:crypto';
import { and, asc, count, eq, gt, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  auditLog,
  lot51StringSources,
  projectFiles,
  projects,
  sourceImportRuns,
  translations,
  translationVersions,
  translationSuggestions,
} from '@/db/schema';
import { containsPattern, isTooShortToSearch, MIN_DICTIONARY_QUERY_LENGTH } from '@/lib/like-pattern';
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
import { decodeSimsText } from '@/lib/textUtils';
import { isProtectedStatus } from '@/domain/translation-status';
import { env } from '@/lib/env';
import { scheduleSemanticRemoval } from './semantic-memory.service';
import {
  scheduleDictionaryReferenceSync,
  shouldVectorIndexDictionaryReferenceLocale,
} from './dictionary-reference-memory.service';
import { DEFAULT_PROJECT_KEY, ensureDefaultWorkspaceAssignment } from './project.service';

const DICTIONARY_UPLOAD_CHUNK_SIZE = 1_000;
const SIMPLE_VIETNAMESE_IMPORT_SAMPLE_LIMIT = 20;
const ROOT_ARRAY_KEYS = ['items', 'data', 'strings', 'results'] as const;
const TARGET_LOCALE_NAME = 'Vietnamese';

function shouldAutoIndexDictionaryReferencesOnUpload(): boolean {
  return env.DICTIONARY_REFERENCE_AUTO_INDEX_ON_UPLOAD === '1';
}

type UnknownRecord = Record<string, unknown>;
type TranslationInsert = typeof translations.$inferInsert;

export interface DictionaryUploadOptions {
  fallbackLocale?: string;
  fallbackPackTag?: string;
  importRunId?: string;
  chunkIndex?: number;
  totalChunks?: number;
  mode?: 'merge' | 'merge_mark_missing';
  snapshot?: {
    fullSnapshot?: boolean;
    shape?: 'single' | 'multipart';
    fileNames?: string[];
  } | null;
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
  targetUnchangedCount: number;
  protectedApprovedCount: number;
  candidateAddedCount: number;
  staleMarkedCount: number;
  missingCount: number;
  changedCount: number;
  unchangedCount: number;
  pendingVectorRefresh: boolean;
  orphanCount: number;
  invalidCount: number;
  errorsSample: Array<{ index: number; reason: string }>;
}

export interface DictionarySourceSnapshotPreviewInputRow {
  Key?: unknown;
  key?: unknown;
  instanceId?: unknown;
  instance_id?: unknown;
  Pack?: unknown;
  pack?: unknown;
  Locale?: unknown;
  locale?: unknown;
  lang?: unknown;
}

export interface DictionarySourceSnapshotPreviewInputScope {
  Pack?: unknown;
  pack?: unknown;
  Locale?: unknown;
  locale?: unknown;
  lang?: unknown;
  Keys?: unknown;
  keys?: unknown;
}

export interface DictionarySourceSnapshotKey {
  instanceId: string;
  instanceIdShort: string;
  pack: string;
  lang: string;
}

export interface DictionarySourceSnapshotMissingSample {
  instanceId: string;
  instanceIdShort: string;
  pack: string;
  locale: string;
}

export interface DictionarySourceSnapshotScopePreview {
  pack: string;
  locale: string;
  incomingCount: number;
  activeCount: number;
  missingCount: number;
}

export interface DictionarySourceSnapshotPreviewResult {
  totalIncomingRows: number;
  incomingSourceRows: number;
  uniqueIncomingKeys: number;
  scopeCount: number;
  activeRowCount: number;
  missingCount: number;
  scopes: DictionarySourceSnapshotScopePreview[];
  missingSamples: DictionarySourceSnapshotMissingSample[];
}

export interface DictionarySearchOptions {
  q?: string;
  locales?: string[];
  packs?: string[];
  cursor?: string;
  page?: number;
  limit?: number;
  /** With a search text, matches are counted up to this many: counting 800,000 rows for "an" took seconds. */
  countLimit?: number;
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
  /** There are more matches than `total` (and `totalPages`) says; `hasMore` and `nextCursor` go on past it. */
  totalCapped: boolean;
  page: number;
  limit: number;
  totalPages: number;
  nextCursor: string | null;
  hasMore: boolean;
  availableFilters: {
    locales: string[];
    packs: string[];
  };
  /** Present when `q` was too short to search: nothing was read, so the items and filter lists are empty. */
  minQueryLength?: number;
}

function isObject(value: unknown): value is UnknownRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeString(value: unknown): string {
  return String(value ?? '').trim();
}

function preserveRawString(value: unknown): string {
  return value === undefined || value === null ? '' : String(value);
}

function normalizeText(value: unknown): string {
  return String(value ?? '').replace(/\r\n/g, '\n').trim();
}

function normalizeSuggestionTextKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

export function normalizeImportedVietnameseText(value: unknown): string {
  return normalizeText(decodeSimsText(String(value ?? '')));
}

export type ImportSuggestionCreatedBySource = 'vietnamese-simple-import' | 'dictionary-import';

export function getImportSuggestionCreatedBy(
  text: string,
  importSource: ImportSuggestionCreatedBySource = 'vietnamese-simple-import'
): string {
  return `${importSource}:${computeContentHash(text).slice(0, 16)}`;
}

function mergeUniqueTexts(target: string[], texts: string[]) {
  const seen = new Set(target.map((value) => normalizeSuggestionTextKey(value)));

  for (const text of texts) {
    const key = normalizeSuggestionTextKey(text);
    if (!key || seen.has(key)) {
      continue;
    }

    seen.add(key);
    target.push(text);
  }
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

function getEnglishSourcePriority(lang: string): number {
  if (lang === DEFAULT_LOCALE_NAME) {
    return 0;
  }

  return normalizeLocaleName(lang) === DEFAULT_LOCALE_NAME ? 1 : 2;
}

function getInstancePackKey(instanceId: string, pack: string): string {
  return `${instanceId}|${normalizePackTag(pack) || pack}`;
}

function dedupeEnglishSourceRows<T extends { instanceId: string; pack: string; lang: string }>(rows: T[]): T[] {
  const byInstancePack = new Map<string, T>();

  for (const row of rows) {
    const key = getInstancePackKey(row.instanceId, row.pack);
    const existing = byInstancePack.get(key);
    if (!existing || getEnglishSourcePriority(row.lang) < getEnglishSourcePriority(existing.lang)) {
      byInstancePack.set(key, row);
    }
  }

  return [...byInstancePack.values()];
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

function normalizeImportRunId(value?: string): string {
  return value?.trim() || randomUUID();
}

function isFinalImportChunk(options: DictionaryUploadOptions): boolean {
  if (!options.chunkIndex || !options.totalChunks) {
    return true;
  }

  return options.chunkIndex >= options.totalChunks;
}

export function shouldMarkMissingSources(options: DictionaryUploadOptions): boolean {
  if (options.chunkIndex && options.totalChunks && !options.importRunId) {
    return false;
  }

  return options.mode === 'merge_mark_missing' && isFinalImportChunk(options);
}

async function ensureSourceImportRun(input: {
  id: string;
  sourceKind: 'dictionary' | 'project' | 'translation_target' | 'knowledge';
  mode?: string;
  scopeKey: string;
  receivedCount: number;
  processedCount: number;
  summary?: Record<string, unknown>;
}) {
  const now = new Date();
  await db
    .insert(sourceImportRuns)
    .values({
      id: input.id,
      sourceKind: input.sourceKind,
      mode: input.mode ?? 'merge',
      scopeKey: input.scopeKey,
      receivedCount: input.receivedCount,
      processedCount: input.processedCount,
      summary: input.summary ?? {},
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: sourceImportRuns.id,
      set: {
        receivedCount: sql`${sourceImportRuns.receivedCount} + ${input.receivedCount}`,
        processedCount: sql`${sourceImportRuns.processedCount} + ${input.processedCount}`,
        updatedAt: now,
      },
    });
}

async function updateSourceImportRunSummary(
  id: string,
  input: {
    insertedCount?: number;
    changedCount?: number;
    unchangedCount?: number;
    missingCount?: number;
    staleTranslationsCount?: number;
    orphanCount?: number;
    pendingVectorRefresh?: boolean;
    summary?: Record<string, unknown>;
  }
) {
  const now = new Date();
  const summary = input.summary
    ? mergeImportRunSummary(
        (await db
          .select({ summary: sourceImportRuns.summary })
          .from(sourceImportRuns)
          .where(eq(sourceImportRuns.id, id))
          .limit(1))[0]?.summary,
        input.summary
      )
    : undefined;
  await db
    .update(sourceImportRuns)
    .set({
      insertedCount: sql`${sourceImportRuns.insertedCount} + ${input.insertedCount ?? 0}`,
      changedCount: sql`${sourceImportRuns.changedCount} + ${input.changedCount ?? 0}`,
      unchangedCount: sql`${sourceImportRuns.unchangedCount} + ${input.unchangedCount ?? 0}`,
      missingCount: sql`${sourceImportRuns.missingCount} + ${input.missingCount ?? 0}`,
      staleTranslationsCount: sql`${sourceImportRuns.staleTranslationsCount} + ${input.staleTranslationsCount ?? 0}`,
      orphanCount: sql`${sourceImportRuns.orphanCount} + ${input.orphanCount ?? 0}`,
      pendingVectorRefresh: input.pendingVectorRefresh ? true : sql`${sourceImportRuns.pendingVectorRefresh}`,
      summary: summary ?? sql`${sourceImportRuns.summary}`,
      updatedAt: now,
    })
    .where(eq(sourceImportRuns.id, id));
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
  options: Pick<DictionaryUploadOptions, 'fallbackLocale' | 'fallbackPackTag'>
): { record?: DictionaryUploadRecord; error?: string } {
  if (!isObject(raw)) {
    return { error: 'Item is not a JSON object.' };
  }

  const source = isObject(raw._source) ? raw._source : null;

  const rawInstanceId = normalizeString(
    getFieldFromItem(raw, source, ['instance_id', 'instanceId', 'key', 'Key', 'id'])
  );
  const rawTextValue = getFieldFromItem(raw, source, ['text', 'value', 'Value']);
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

  const resolvedPack = normalizePackTag(rawPack || options.fallbackPackTag) || DEFAULT_PACK_TAG;
  const resolvedLocale = normalizeLocaleName(rawLocale || options.fallbackLocale) || DEFAULT_LOCALE_NAME;
  const resolvedText = isVietnameseLocale(resolvedLocale)
    ? normalizeImportedVietnameseText(rawTextValue)
    : preserveRawString(rawTextValue);
  const instanceIdShort = providedShort ? toHexShort(providedShort) : toHexShort(rawInstanceId);

  if (!resolvedText.trim()) {
    return { error: 'Missing text.' };
  }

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
      value: resolvedText,
      pack: resolvedPack,
      lang: resolvedLocale,
      contentHash: computeContentHash(resolvedText),
      sourceHash: '',
    },
  };
}

function getPreviewRowValue(
  row: object,
  keys: string[]
): unknown {
  for (const key of keys) {
    const value = (row as Record<string, unknown>)[key];
    if (value !== undefined && value !== null) {
      return value;
    }
  }

  return undefined;
}

function normalizeDictionarySourceSnapshotPreviewRows(
  rows: DictionarySourceSnapshotPreviewInputRow[]
): DictionarySourceSnapshotKey[] {
  const normalizedRows: DictionarySourceSnapshotKey[] = [];

  for (const row of rows) {
    const rawInstanceId = normalizeString(getPreviewRowValue(row, ['Key', 'key', 'instanceId', 'instance_id']));
    const rawPack = normalizeString(getPreviewRowValue(row, ['Pack', 'pack']));
    const rawLocale = normalizeString(getPreviewRowValue(row, ['Locale', 'locale', 'lang']));
    const pack = normalizePackTag(rawPack) || DEFAULT_PACK_TAG;
    const lang = normalizeLocaleName(rawLocale) || DEFAULT_LOCALE_NAME;
    const instanceIdShort = toHexShort(rawInstanceId);

    if (!rawInstanceId || !instanceIdShort || isVietnameseLocale(lang)) {
      continue;
    }

    normalizedRows.push({
      instanceId: toHexDisplay(rawInstanceId),
      instanceIdShort,
      pack,
      lang,
    });
  }

  return normalizedRows;
}

function getSnapshotScopeKey(row: Pick<DictionarySourceSnapshotKey, 'pack' | 'lang'>): string {
  return `${row.pack}\u0000${row.lang}`;
}

function getSnapshotNaturalKey(row: DictionarySourceSnapshotKey): string {
  return `${row.instanceId}\u0000${row.pack}\u0000${row.lang}`;
}

function incrementCounter(map: Map<string, number>, key: string) {
  map.set(key, (map.get(key) ?? 0) + 1);
}

type DictionarySnapshotPreviewIndex = {
  totalIncomingRows: number;
  incomingSourceRows: number;
  scopeLookup: Map<string, { pack: string; lang: string }>;
  incomingKeys: Set<string>;
  incomingByScope: Map<string, number>;
};

function buildDictionarySnapshotPreviewIndex(
  incomingRows: DictionarySourceSnapshotKey[],
  totalIncomingRows = incomingRows.length
): DictionarySnapshotPreviewIndex {
  const scopeLookup = new Map<string, { pack: string; lang: string }>();
  const incomingKeys = new Set<string>();
  const incomingByScope = new Map<string, number>();

  for (const row of incomingRows) {
    const scopeKey = getSnapshotScopeKey(row);
    const naturalKey = getSnapshotNaturalKey(row);
    scopeLookup.set(scopeKey, { pack: row.pack, lang: row.lang });

    if (!incomingKeys.has(naturalKey)) {
      incomingKeys.add(naturalKey);
      incrementCounter(incomingByScope, scopeKey);
    }
  }

  return {
    totalIncomingRows,
    incomingSourceRows: incomingRows.length,
    scopeLookup,
    incomingKeys,
    incomingByScope,
  };
}

function buildDictionarySnapshotPreviewIndexFromScopes(
  scopes: DictionarySourceSnapshotPreviewInputScope[]
): DictionarySnapshotPreviewIndex {
  const scopeLookup = new Map<string, { pack: string; lang: string }>();
  const incomingKeys = new Set<string>();
  const incomingByScope = new Map<string, number>();
  let incomingSourceRows = 0;

  for (const scope of scopes) {
    const rawPack = normalizeString(getPreviewRowValue(scope, ['Pack', 'pack']));
    const rawLocale = normalizeString(getPreviewRowValue(scope, ['Locale', 'locale', 'lang']));
    const rawKeys = String(getPreviewRowValue(scope, ['Keys', 'keys']) ?? '');
    const pack = normalizePackTag(rawPack) || DEFAULT_PACK_TAG;
    const lang = normalizeLocaleName(rawLocale) || DEFAULT_LOCALE_NAME;

    if (isVietnameseLocale(lang)) {
      continue;
    }

    const scopeKey = getSnapshotScopeKey({ pack, lang });
    scopeLookup.set(scopeKey, { pack, lang });

    for (const rawKey of rawKeys.split(/\r?\n/)) {
      const trimmedKey = rawKey.trim();
      const instanceIdShort = toHexShort(trimmedKey);
      if (!trimmedKey || !instanceIdShort) {
        continue;
      }

      incomingSourceRows += 1;
      const row = {
        instanceId: toHexDisplay(trimmedKey),
        instanceIdShort,
        pack,
        lang,
      };
      const naturalKey = getSnapshotNaturalKey(row);
      if (!incomingKeys.has(naturalKey)) {
        incomingKeys.add(naturalKey);
        incrementCounter(incomingByScope, scopeKey);
      }
    }
  }

  return {
    totalIncomingRows: incomingSourceRows,
    incomingSourceRows,
    scopeLookup,
    incomingKeys,
    incomingByScope,
  };
}

function buildDictionarySourceSnapshotPreviewResultFromIndex(
  index: DictionarySnapshotPreviewIndex,
  activeRows: DictionarySourceSnapshotKey[],
  sampleLimit = 20
): DictionarySourceSnapshotPreviewResult {
  const activeByScope = new Map<string, number>();
  const missingByScope = new Map<string, number>();
  const activeKeys = new Set<string>();
  const missingSamples: DictionarySourceSnapshotMissingSample[] = [];
  let missingCount = 0;
  let activeRowCount = 0;

  for (const row of activeRows) {
    const scopeKey = getSnapshotScopeKey(row);
    const naturalKey = getSnapshotNaturalKey(row);
    if (!index.scopeLookup.has(scopeKey) || activeKeys.has(naturalKey)) {
      continue;
    }

    activeKeys.add(naturalKey);
    activeRowCount += 1;
    incrementCounter(activeByScope, scopeKey);

    if (!index.incomingKeys.has(naturalKey)) {
      missingCount += 1;
      incrementCounter(missingByScope, scopeKey);
      if (missingSamples.length < sampleLimit) {
        missingSamples.push({
          instanceId: row.instanceId,
          instanceIdShort: row.instanceIdShort,
          pack: row.pack,
          locale: row.lang,
        });
      }
    }
  }

  const scopes = [...index.scopeLookup.entries()]
    .map(([scopeKey, scope]) => ({
      pack: scope.pack,
      locale: scope.lang,
      incomingCount: index.incomingByScope.get(scopeKey) ?? 0,
      activeCount: activeByScope.get(scopeKey) ?? 0,
      missingCount: missingByScope.get(scopeKey) ?? 0,
    }))
    .sort((left, right) => left.pack.localeCompare(right.pack) || left.locale.localeCompare(right.locale));

  return {
    totalIncomingRows: index.totalIncomingRows,
    incomingSourceRows: index.incomingSourceRows,
    uniqueIncomingKeys: index.incomingKeys.size,
    scopeCount: index.scopeLookup.size,
    activeRowCount,
    missingCount,
    scopes,
    missingSamples,
  };
}

export function buildDictionarySourceSnapshotPreviewResult(
  incomingRows: DictionarySourceSnapshotKey[],
  activeRows: DictionarySourceSnapshotKey[],
  totalIncomingRows = incomingRows.length,
  sampleLimit = 20
): DictionarySourceSnapshotPreviewResult {
  return buildDictionarySourceSnapshotPreviewResultFromIndex(
    buildDictionarySnapshotPreviewIndex(incomingRows, totalIncomingRows),
    activeRows,
    sampleLimit
  );
}

async function loadActiveDictionarySnapshotRows(
  scopes: Iterable<{ pack: string; lang: string }>
): Promise<DictionarySourceSnapshotKey[]> {
  const scopeValues = [...scopes];
  const packs = [...new Set(scopeValues.map((scope) => scope.pack).filter(Boolean))];
  const langs = [...new Set(scopeValues.map((scope) => scope.lang).filter(Boolean))];
  if (packs.length === 0 || langs.length === 0) {
    return [];
  }

  return await db
    .select({
      instanceId: lot51StringSources.instanceId,
      instanceIdShort: lot51StringSources.instanceIdShort,
      pack: lot51StringSources.pack,
      lang: lot51StringSources.lang,
    })
    .from(lot51StringSources)
    .where(
      and(
        inArray(lot51StringSources.pack, packs),
        inArray(lot51StringSources.lang, langs),
        eq(lot51StringSources.sourceLifecycle, 'active')
      )
    );
}

export async function previewDictionarySourceSnapshot(
  rows: DictionarySourceSnapshotPreviewInputRow[]
): Promise<DictionarySourceSnapshotPreviewResult> {
  const incomingRows = normalizeDictionarySourceSnapshotPreviewRows(rows);
  if (incomingRows.length === 0) {
    throw new ValidationError('No source rows were available for full snapshot preview.');
  }

  const activeRows = await loadActiveDictionarySnapshotRows(
    new Map(incomingRows.map((row) => [getSnapshotScopeKey(row), row])).values()
  );

  return buildDictionarySourceSnapshotPreviewResult(incomingRows, activeRows, rows.length);
}

export async function previewDictionarySourceSnapshotScopes(
  scopes: DictionarySourceSnapshotPreviewInputScope[]
): Promise<DictionarySourceSnapshotPreviewResult> {
  const index = buildDictionarySnapshotPreviewIndexFromScopes(scopes);
  if (index.incomingSourceRows === 0) {
    throw new ValidationError('No source rows were available for full snapshot preview.');
  }

  const activeRows = await loadActiveDictionarySnapshotRows(index.scopeLookup.values());
  return buildDictionarySourceSnapshotPreviewResultFromIndex(index, activeRows);
}

function dedupeByNaturalKey(records: DictionaryUploadRecord[]): DictionaryUploadRecord[] {
  const byKey = new Map<string, DictionaryUploadRecord>();

  for (const record of records) {
    const baseKey = `${record.instanceId}|${record.pack}|${record.lang}`;
    const dedupeKey = isVietnameseLocale(record.lang)
      ? `${baseKey}|${normalizeSuggestionTextKey(record.value)}`
      : baseKey;
    byKey.set(dedupeKey, record);
  }

  return [...byKey.values()];
}

async function markTranslationsStaleForChangedSources(
  changedRecords: DictionaryUploadRecord[],
  options: {
    reason?: string;
    auditAction?: string;
  } = {}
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
          evaluationReason: options.reason ?? 'Source English changed; translation requires review.',
          updatedAt: now,
        })
        .where(inArray(translations.id, staleIds));

      await tx.insert(auditLog).values(
        matchingTranslations.map((row) => ({
          action: options.auditAction ?? 'translation.source_changed',
          entityType: 'translations',
          entityId: row.id,
          details: {
            instanceId: row.instanceId,
            dlcTag: row.dlcTag,
            previousStatus: row.status,
            newStatus: row.status,
            reason: options.reason ?? 'Source English changed; translation requires review.',
            preservedScores: true,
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

async function markMissingDictionarySourcesForRun(importRunId: string): Promise<{
  missingCount: number;
  staleMarkedCount: number;
}> {
  const now = new Date();
  const scopes = await db
    .select({
      pack: lot51StringSources.pack,
      lang: lot51StringSources.lang,
    })
    .from(lot51StringSources)
    .where(eq(lot51StringSources.lastImportRunId, importRunId))
    .groupBy(lot51StringSources.pack, lot51StringSources.lang);

  let missingCount = 0;
  const missingRecords: DictionaryUploadRecord[] = [];

  for (const scope of scopes) {
    const missingRows = await db
      .update(lot51StringSources)
      .set({
        sourceLifecycle: 'missing',
        missingSince: now,
        lastImportState: 'missing',
        updatedAt: now,
      })
      .where(
        and(
          eq(lot51StringSources.pack, scope.pack),
          eq(lot51StringSources.lang, scope.lang),
          eq(lot51StringSources.sourceLifecycle, 'active'),
          or(
            ne(lot51StringSources.lastImportRunId, importRunId),
            sql`${lot51StringSources.lastImportRunId} is null`
          )
        )
      )
      .returning({
        instanceId: lot51StringSources.instanceId,
        instanceIdShort: lot51StringSources.instanceIdShort,
        value: lot51StringSources.value,
        pack: lot51StringSources.pack,
        lang: lot51StringSources.lang,
        contentHash: lot51StringSources.contentHash,
        sourceHash: lot51StringSources.sourceHash,
      });

    missingCount += missingRows.length;
    missingRecords.push(...missingRows);
  }

  const staleMarkedCount = await markTranslationsStaleForChangedSources(missingRecords, {
    reason: 'Source English is missing from the latest upload; translation requires review before reuse.',
    auditAction: 'translation.source_missing',
  });

  return { missingCount, staleMarkedCount };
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
    const wildcard = containsPattern(q);
    // No condition on instance_id_short: it is the end of instance_id, and it has no trigram index, so one more OR on it
    // makes Postgres read the whole table (3.4 million rows) for every search.
    clauses.push(or(ilike(lot51StringSources.instanceId, wildcard), ilike(lot51StringSources.value, wildcard))!);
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

export async function upsertDictionaryRecords(
  records: DictionaryUploadRecord[],
  options: DictionaryUploadOptions = {}
): Promise<{
  insertedCount: number;
  updatedCount: number;
  sourceInsertedCount: number;
  sourceUpdatedCount: number;
  changedCount: number;
  unchangedCount: number;
  missingCount: number;
  targetInsertedCount: number;
  targetUpdatedCount: number;
  targetUnchangedCount: number;
  protectedApprovedCount: number;
  candidateAddedCount: number;
  staleMarkedCount: number;
  pendingVectorRefresh: boolean;
  orphanCount: number;
  errorsSample: Array<{ index: number; reason: string }>;
}> {
  if (records.length === 0) {
    return {
      insertedCount: 0,
      updatedCount: 0,
      sourceInsertedCount: 0,
      sourceUpdatedCount: 0,
      changedCount: 0,
      unchangedCount: 0,
      missingCount: 0,
      targetInsertedCount: 0,
      targetUpdatedCount: 0,
      targetUnchangedCount: 0,
      protectedApprovedCount: 0,
      candidateAddedCount: 0,
      staleMarkedCount: 0,
      pendingVectorRefresh: false,
      orphanCount: 0,
      errorsSample: [],
    };
  }

  let sourceInsertedCount = 0;
  let sourceUpdatedCount = 0;
  let changedCount = 0;
  let unchangedCount = 0;
  let missingCount = 0;
  let targetInsertedCount = 0;
  let targetUpdatedCount = 0;
  let targetUnchangedCount = 0;
  let protectedApprovedCount = 0;
  let candidateAddedCount = 0;
  let staleMarkedCount = 0;
  let orphanCount = 0;
  let pendingVectorRefresh = false;
  const errorsSample: Array<{ index: number; reason: string }> = [];
  const changedRecords: DictionaryUploadRecord[] = [];
  const importRunId = normalizeImportRunId(options.importRunId);

  try {
    const sourceRecords = records.filter((record) => !isVietnameseLocale(record.lang));
    const targetRecords = records.filter((record) => isVietnameseLocale(record.lang));
    if (sourceRecords.length > 0) {
      await ensureSourceImportRun({
        id: importRunId,
        sourceKind: 'dictionary',
        mode: options.mode,
        scopeKey: 'dictionary:source',
        receivedCount: sourceRecords.length,
        processedCount: sourceRecords.length,
        summary: {
          chunkIndex: options.chunkIndex ?? null,
          totalChunks: options.totalChunks ?? null,
          snapshot: options.snapshot ?? null,
        },
      });
    }
    if (targetRecords.length > 0) {
      await ensureSourceImportRun({
        id: importRunId,
        sourceKind: 'translation_target',
        mode: 'merge_only',
        scopeKey: 'dictionary:target:Vietnamese',
        receivedCount: targetRecords.length,
        processedCount: targetRecords.length,
        summary: {
          chunkIndex: options.chunkIndex ?? null,
          totalChunks: options.totalChunks ?? null,
        },
      });
    }
    const chunks = chunkArray(sourceRecords, DICTIONARY_UPLOAD_CHUNK_SIZE);

    for (const chunk of chunks) {
      const uniqueInstanceIds = [...new Set(chunk.map((record) => record.instanceId))];
      const sourceRowsToIndex: Array<Pick<DictionaryUploadRecord, 'instanceId' | 'pack' | 'lang'>> = [];

      const existingRows = await db
        .select({
          instanceId: lot51StringSources.instanceId,
          pack: lot51StringSources.pack,
          lang: lot51StringSources.lang,
          contentHash: lot51StringSources.contentHash,
          lastChangedAt: lot51StringSources.lastChangedAt,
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
        let lastImportState: 'new' | 'changed' | 'unchanged';

        if (existing) {
          sourceUpdatedCount += 1;
          if (existing.contentHash !== record.contentHash) {
            changedCount += 1;
            changedRecords.push(record);
            sourceRowsToIndex.push(record);
            lastImportState = 'changed';
          } else {
            unchangedCount += 1;
            lastImportState = 'unchanged';
          }
        } else {
          sourceInsertedCount += 1;
          pendingVectorRefresh = pendingVectorRefresh || shouldVectorIndexDictionaryReferenceLocale(record.lang);
          sourceRowsToIndex.push(record);
          lastImportState = 'new';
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
          sourceLifecycle: 'active',
          missingSince: null,
          lastImportRunId: importRunId,
          lastImportState,
          lastChangedAt: lastImportState === 'unchanged' ? existing?.lastChangedAt ?? null : now,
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
            sourceLifecycle: 'active',
            missingSince: null,
            lastImportRunId: sql`excluded.last_import_run_id`,
            lastImportState: sql`excluded.last_import_state`,
            lastChangedAt: sql`case
              when excluded.last_import_state in ('new', 'changed') then excluded.last_changed_at
              else ${lot51StringSources.lastChangedAt}
            end`,
            updatedAt: sql`excluded.updated_at`,
            lastSyncRunId: null,
          },
        });

      pendingVectorRefresh =
        pendingVectorRefresh ||
        sourceRowsToIndex.some((record) => shouldVectorIndexDictionaryReferenceLocale(record.lang));

      if (shouldAutoIndexDictionaryReferencesOnUpload()) {
        const indexKeys = new Set(sourceRowsToIndex.map((record) => `${record.instanceId}|${record.pack}|${record.lang}`));
        const rowsToIndex = indexKeys.size > 0
          ? await db
              .select({
                id: lot51StringSources.id,
                instanceId: lot51StringSources.instanceId,
                pack: lot51StringSources.pack,
                lang: lot51StringSources.lang,
              })
              .from(lot51StringSources)
              .where(inArray(lot51StringSources.instanceId, [...new Set(chunk.map((record) => record.instanceId))]))
          : [];

        const indexableRows = rowsToIndex.filter(
          (row) =>
            indexKeys.has(`${row.instanceId}|${row.pack}|${row.lang}`) &&
            shouldVectorIndexDictionaryReferenceLocale(row.lang)
        );
        const cappedRowsToIndex = indexableRows.slice(
          0,
          env.DICTIONARY_REFERENCE_AUTO_INDEX_MAX_JOBS_PER_CHUNK
        );

        if (indexableRows.length > cappedRowsToIndex.length) {
          console.info(
            `[Dictionary] Auto-index on upload capped at ${cappedRowsToIndex.length}/${indexableRows.length} ` +
              'dictionary reference jobs for this chunk. Use Queue Reindex for full vector coverage.'
          );
        }

        await Promise.all(cappedRowsToIndex.map((row) => scheduleDictionaryReferenceSync(row.id)));
      }
    }

    staleMarkedCount = await markTranslationsStaleForChangedSources(changedRecords);

    if (sourceRecords.length > 0 && shouldMarkMissingSources(options)) {
      const missing = await markMissingDictionarySourcesForRun(importRunId);
      missingCount = missing.missingCount;
      staleMarkedCount += missing.staleMarkedCount;
    }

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
              inArray(lot51StringSources.lang, getLocaleQueryValues(DEFAULT_LOCALE_NAME)),
              eq(lot51StringSources.sourceLifecycle, 'active')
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
        const upsertTargetsByKey = new Map<
          string,
          TranslationInsert & {
            allTexts: string[];
          }
        >();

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

          const targetKey = `${source.id}|${file.id}|${TARGET_LOCALE_NAME}`;
          const normalizedVietnameseText = normalizeImportedVietnameseText(record.value);

          const existingTarget = upsertTargetsByKey.get(targetKey);
          if (existingTarget) {
            existingTarget.vietnameseText = normalizedVietnameseText;
            existingTarget.lastEditedAt = now;
            existingTarget.updatedAt = now;
            mergeUniqueTexts(existingTarget.allTexts, [normalizedVietnameseText]);
            continue;
          }

          upsertTargetsByKey.set(targetKey, {
            sourceId: source.id,
            entryKey: source.instanceId,
            entryPack: source.pack,
            targetLocale: TARGET_LOCALE_NAME,
            sourceContentHashAtLastEdit: source.contentHash,
            sourceTextAtLastReview: source.value,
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
            vietnameseText: normalizedVietnameseText,
            status: 'needs_review' as const,
            version: 1,
            lastEditedBy: 'dictionary-import',
            lastEditedAt: now,
            lastTargetImportRunId: importRunId,
            lastTargetImportState: 'new',
            lastTargetImportedAt: now,
            updatedAt: now,
            allTexts: [normalizedVietnameseText],
          });
        }

        const upsertTargets = [...upsertTargetsByKey.values()];
        if (upsertTargets.length === 0) {
          continue;
        }

        const upsertSourceIds = upsertTargets
          .map((row) => row.sourceId)
          .filter((value): value is string => typeof value === 'string');
        const upsertFileIds = upsertTargets
          .map((row) => row.fileId)
          .filter((value): value is string => typeof value === 'string');

        await db.transaction(async (tx) => {
          const existingTargets = await tx
            .select({
              id: translations.id,
              sourceId: translations.sourceId,
              fileId: translations.fileId,
              targetLocale: translations.targetLocale,
              status: translations.status,
              vietnameseText: translations.vietnameseText,
            })
            .from(translations)
            .where(
              and(
                inArray(translations.sourceId, upsertSourceIds),
                inArray(translations.fileId, upsertFileIds),
                eq(translations.targetLocale, TARGET_LOCALE_NAME)
              )
            );
          const existingTargetMap = new Map(
            existingTargets.map((row) => [`${row.sourceId}|${row.fileId}|${row.targetLocale}`, row])
          );

          const finalUpsertTargets: TranslationInsert[] = [];
          const suggestionsByTranslation = new Map<number, string[]>();

          for (const row of upsertTargets) {
            const targetKey = `${row.sourceId}|${row.fileId}|${row.targetLocale}`;
            const existing = existingTargetMap.get(targetKey);
            const candidateTexts = row.allTexts;

            if (existing) {
              const currentTextKey = normalizeSuggestionTextKey(existing.vietnameseText);
              const incomingTextKey = normalizeSuggestionTextKey(row.vietnameseText);

              if (currentTextKey === incomingTextKey) {
                targetUnchangedCount += 1;
                await tx
                  .update(translations)
                  .set({
                    lastTargetImportRunId: importRunId,
                    lastTargetImportState: 'unchanged',
                    lastTargetImportedAt: now,
                  })
                  .where(eq(translations.id, existing.id));
                continue;
              }
            }

            // An ingest never overwrites a protected row: the imported text becomes a candidate instead.
            if (existing && isProtectedStatus(existing.status)) {
              protectedApprovedCount += 1;
              candidateAddedCount += 1;
              if (candidateTexts.length > 0) {
                const texts = suggestionsByTranslation.get(existing.id) ?? [];
                mergeUniqueTexts(texts, candidateTexts);
                suggestionsByTranslation.set(existing.id, texts);
              }
              await tx
                .update(translations)
                .set({
                  lastTargetImportRunId: importRunId,
                  lastTargetImportState: 'candidate_added',
                  lastTargetImportedAt: now,
                })
                .where(eq(translations.id, existing.id));
              continue;
            }

            if (existing) {
              targetUpdatedCount += 1;
              if (candidateTexts.length > 0) {
                const texts = suggestionsByTranslation.get(existing.id) ?? [];
                mergeUniqueTexts(texts, candidateTexts);
                suggestionsByTranslation.set(existing.id, texts);
              }
            } else {
              targetInsertedCount += 1;
            }

            const dbRow = { ...row };
            delete (dbRow as { allTexts?: string[] }).allTexts;
            finalUpsertTargets.push(dbRow);
          }

          const savedTargets = finalUpsertTargets.length > 0
            ? await tx
                .insert(translations)
                .values(finalUpsertTargets)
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
                    sourceTextAtLastReview: sql`excluded.source_text_at_last_review`,
                    status: 'needs_review',
                    candidateScores: null,
                    confidenceScore: null,
                    evaluationReason: null,
                    evaluatedAt: null,
                    version: sql`${translations.version} + 1`,
                    lastEditedBy: 'dictionary-import',
                    lastEditedAt: sql`excluded.last_edited_at`,
                    lastTargetImportRunId: sql`excluded.last_target_import_run_id`,
                    lastTargetImportState: 'changed',
                    lastTargetImportedAt: sql`excluded.last_target_imported_at`,
                    updatedAt: sql`excluded.updated_at`,
                  },
                })
                .returning({
                  id: translations.id,
                  sourceId: translations.sourceId,
                  fileId: translations.fileId,
                  version: translations.version,
                  vietnameseText: translations.vietnameseText,
                })
            : [];

          if (savedTargets.length > 0) {
            await tx
              .insert(translationVersions)
              .values(
                savedTargets.map((target) => ({
                  translationId: target.id,
                  version: target.version,
                  vietnameseText: target.vietnameseText,
                  editedBy: 'dictionary-import',
                  editSource: 'dictionary_import',
                  createdAt: now,
                }))
              )
              .onConflictDoNothing();

            for (const target of savedTargets) {
              const targetKey = `${target.sourceId}|${target.fileId}|${TARGET_LOCALE_NAME}`;
              const targetConfig = upsertTargetsByKey.get(targetKey);

              if (targetConfig?.allTexts.length) {
                const texts = suggestionsByTranslation.get(target.id) ?? [];
                mergeUniqueTexts(texts, targetConfig.allTexts);
                suggestionsByTranslation.set(target.id, texts);
              }
            }
          }

          const suggestionsToInsert = [...suggestionsByTranslation.entries()].flatMap(([translationId, suggestedTexts]) =>
            suggestedTexts.map((suggestedText) => ({
              translationId,
              suggestedText,
              source: 'human' as const,
              status: 'ready' as const,
              errorMessage: null,
              completedAt: now,
              createdBy: getImportSuggestionCreatedBy(suggestedText, 'dictionary-import'),
              createdAt: now,
              updatedAt: now,
            }))
          );

          if (suggestionsToInsert.length > 0) {
            const existingSuggestions = await tx
              .select({
                translationId: translationSuggestions.translationId,
                suggestedText: translationSuggestions.suggestedText,
              })
              .from(translationSuggestions)
              .where(
                and(
                  inArray(translationSuggestions.translationId, suggestionsToInsert.map((suggestion) => suggestion.translationId)),
                    eq(translationSuggestions.source, 'human')
                )
              );
            const existingKeys = new Set(
              existingSuggestions.map(
                (suggestion) =>
                  `${suggestion.translationId}|${normalizeSuggestionTextKey(suggestion.suggestedText)}`
              )
            );
            const newSuggestions = suggestionsToInsert.filter(
              (suggestion) => !existingKeys.has(
                `${suggestion.translationId}|${normalizeSuggestionTextKey(suggestion.suggestedText)}`
              )
            );

            if (newSuggestions.length > 0) {
              await tx.insert(translationSuggestions).values(newSuggestions).onConflictDoNothing();
            }
          }
        });
      }
    }

    const insertedCount = sourceInsertedCount + targetInsertedCount;
    const updatedCount = sourceUpdatedCount + targetUpdatedCount;

    if (sourceRecords.length > 0) {
      await updateSourceImportRunSummary(importRunId, {
        insertedCount: sourceInsertedCount,
        changedCount,
        unchangedCount,
        missingCount,
        staleTranslationsCount: staleMarkedCount,
        orphanCount,
        pendingVectorRefresh,
        summary: {
          chunkIndex: options.chunkIndex ?? null,
          totalChunks: options.totalChunks ?? null,
          finalized: shouldMarkMissingSources(options),
          snapshot: options.snapshot ?? null,
        },
      });
    }
    if (targetRecords.length > 0) {
      await updateSourceImportRunSummary(importRunId, {
        insertedCount: targetInsertedCount,
        changedCount: targetUpdatedCount + candidateAddedCount,
        unchangedCount: targetUnchangedCount,
        orphanCount,
        summary: {
          chunkIndex: options.chunkIndex ?? null,
          totalChunks: options.totalChunks ?? null,
          protectedApprovedCount,
          candidateAddedCount,
          targetImportMode: 'merge_only',
        },
      });
    }

    return {
      insertedCount,
      updatedCount,
      sourceInsertedCount,
      sourceUpdatedCount,
      changedCount,
      unchangedCount,
      missingCount,
      targetInsertedCount,
      targetUpdatedCount,
      targetUnchangedCount,
      protectedApprovedCount,
      candidateAddedCount,
      staleMarkedCount,
      pendingVectorRefresh,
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

  const upsert = await upsertDictionaryRecords(parsed.records, options);

  return {
    receivedCount: parsed.receivedCount,
    processedCount: parsed.processedCount,
    insertedCount: upsert.insertedCount,
    updatedCount: upsert.updatedCount,
    sourceInsertedCount: upsert.sourceInsertedCount,
    sourceUpdatedCount: upsert.sourceUpdatedCount,
    changedCount: upsert.changedCount,
    unchangedCount: upsert.unchangedCount,
    missingCount: upsert.missingCount,
    targetInsertedCount: upsert.targetInsertedCount,
    targetUpdatedCount: upsert.targetUpdatedCount,
    targetUnchangedCount: upsert.targetUnchangedCount,
    protectedApprovedCount: upsert.protectedApprovedCount,
    candidateAddedCount: upsert.candidateAddedCount,
    staleMarkedCount: upsert.staleMarkedCount,
    pendingVectorRefresh: upsert.pendingVectorRefresh,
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
    changedCount: upsert.changedCount,
    unchangedCount: upsert.unchangedCount,
    missingCount: upsert.missingCount,
    targetInsertedCount: upsert.targetInsertedCount,
    targetUpdatedCount: upsert.targetUpdatedCount,
    targetUnchangedCount: upsert.targetUnchangedCount,
    protectedApprovedCount: upsert.protectedApprovedCount,
    candidateAddedCount: upsert.candidateAddedCount,
    staleMarkedCount: upsert.staleMarkedCount,
    pendingVectorRefresh: upsert.pendingVectorRefresh,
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

  const sourceRecords = parsed.records.filter((record) => !isVietnameseLocale(record.lang));
  const upsert = await upsertDictionaryRecords(sourceRecords, options);

  return buildLocaleSpecificUploadResult(
    parsed,
    sourceRecords,
    'Skipped Vietnamese target row for source ingest',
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
  const upsert = await upsertDictionaryRecords(targetRecords, options);

  return buildLocaleSpecificUploadResult(
    parsed,
    targetRecords,
    'Skipped non-Vietnamese row for translation ingest',
    upsert
  );
}

/** Distinct values of a column that starts an index. Steps through that index, where GROUP BY would read every row. */
async function listIndexedValues(column: typeof lot51StringSources.lang | typeof lot51StringSources.pack): Promise<string[]> {
  const rows = await db.execute<{ value: string }>(sql`
    with recursive steps(value) as (
      select min(${column}) from ${lot51StringSources}
      union all
      select (select min(${column}) from ${lot51StringSources} where ${column} > steps.value) from steps where steps.value is not null
    )
    select value from steps where value is not null`);
  return rows.map((row) => row.value);
}

export async function searchDictionary(options: DictionarySearchOptions = {}): Promise<DictionarySearchResult> {
  const page = normalizePage(options.page);
  const limit = normalizeLimit(options.limit);
  const offset = (page - 1) * limit;
  if (isTooShortToSearch(options.q)) {
    return {
      items: [],
      total: 0,
      totalCapped: false,
      page,
      limit,
      totalPages: 1,
      nextCursor: null,
      hasMore: false,
      availableFilters: { locales: [], packs: [] },
      minQueryLength: MIN_DICTIONARY_QUERY_LENGTH,
    };
  }
  const whereExpr = buildDictionaryWhereClause(options);
  const countLimit = normalizeString(options.q) ? (options.countLimit ?? 10_000) : null;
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
    const [rows, totalRows, storedLocales, storedPacks] = await Promise.all([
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
      countLimit === null
        ? db.select({ total: count() }).from(lot51StringSources).where(whereExpr)
        : db.select({ total: count() }).from(
            db.select({ id: lot51StringSources.id }).from(lot51StringSources).where(whereExpr).limit(countLimit + 1).as('matches')
          ),
      listIndexedValues(lot51StringSources.lang),
      listIndexedValues(lot51StringSources.pack),
    ]);

    const countedRows = Number(totalRows[0]?.total ?? 0);
    const totalCapped = countLimit !== null && countedRows > countLimit;
    const total = totalCapped ? countLimit : countedRows;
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
    const normalizedLocaleFilters = [...new Set(storedLocales.map(getLocaleDisplayName).filter(Boolean))].sort(
      (left, right) => {
        const leftOrder = localeOrder.get(left) ?? Number.MAX_SAFE_INTEGER;
        const rightOrder = localeOrder.get(right) ?? Number.MAX_SAFE_INTEGER;
        if (leftOrder !== rightOrder) {
          return leftOrder - rightOrder;
        }
        return left.localeCompare(right);
      }
    );
    const normalizedPackFilters = [...new Set(storedPacks.map((pack) => normalizePackTag(pack)).filter(Boolean))].sort(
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
      totalCapped,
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

export interface SimpleVietnameseUploadRow {
  Key: string;
  'Translated Text': string;
}

export interface SimpleVietnameseUploadResult {
  receivedCount: number;
  processedCount: number;
  targetInsertedCount: number;
  targetUpdatedCount: number;
  targetUnchangedCount: number;
  protectedApprovedCount: number;
  candidateAddedCount: number;
  matchedSourceCount: number;
  orphanCount: number;
  invalidCount: number;
  errorsSample: Array<{ index: number; reason: string }>;
  exactDuplicateSkippedCount: number;
  keysWithVariantCount: number;
  variantRecordCount: number;
  diagnostics: SimpleVietnameseImportDiagnostics;
}

export interface SimpleVietnameseUploadOptions {
  importRunId?: string;
  chunkIndex?: number;
  totalChunks?: number;
  mode?: 'merge_only' | 'full_snapshot';
}

export type ParsedSimpleVietnameseRow = {
  index: number;
  instanceId: string;
  instanceIdShort: string;
  text: string;
};

type SimpleVietnameseOrphanReason = 'missing_english_source' | 'missing_workspace_pack_file';

export type SimpleVietnameseImportSample = {
  index?: number;
  translationId?: number;
  instanceId: string;
  pack?: string | null;
  reason?: SimpleVietnameseOrphanReason;
  message?: string;
  importedText?: string;
  existingText?: string | null;
  previousText?: string | null;
  variantCount?: number;
  variants?: string[];
};

export type SimpleVietnameseImportDiagnostics = {
  orphanReasonCounts: Record<SimpleVietnameseOrphanReason, number>;
  orphanSamples: SimpleVietnameseImportSample[];
  protectedApprovedSamples: SimpleVietnameseImportSample[];
  updatedSamples: SimpleVietnameseImportSample[];
  candidateSamples: SimpleVietnameseImportSample[];
  variantSamples: SimpleVietnameseImportSample[];
};

function createSimpleVietnameseImportDiagnostics(): SimpleVietnameseImportDiagnostics {
  return {
    orphanReasonCounts: {
      missing_english_source: 0,
      missing_workspace_pack_file: 0,
    },
    orphanSamples: [],
    protectedApprovedSamples: [],
    updatedSamples: [],
    candidateSamples: [],
    variantSamples: [],
  };
}

function pushSimpleVietnameseSample(
  target: SimpleVietnameseImportSample[],
  sample: SimpleVietnameseImportSample
) {
  if (target.length >= SIMPLE_VIETNAMESE_IMPORT_SAMPLE_LIMIT) {
    return;
  }

  target.push(sample);
}

function previewImportedText(value: string | null | undefined): string {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > 160 ? `${text.slice(0, 157)}...` : text;
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function mergeSampleArrays<T>(left: T[], right: T[]): T[] {
  return [...left, ...right].slice(0, SIMPLE_VIETNAMESE_IMPORT_SAMPLE_LIMIT);
}

function asNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function normalizeSimpleVietnameseDiagnostics(value: unknown): SimpleVietnameseImportDiagnostics {
  const diagnostics = createSimpleVietnameseImportDiagnostics();
  if (!isRecordValue(value)) {
    return diagnostics;
  }

  const orphanReasonCounts = isRecordValue(value.orphanReasonCounts) ? value.orphanReasonCounts : {};
  diagnostics.orphanReasonCounts.missing_english_source = asNumber(orphanReasonCounts.missing_english_source);
  diagnostics.orphanReasonCounts.missing_workspace_pack_file = asNumber(orphanReasonCounts.missing_workspace_pack_file);
  for (const key of ['orphanSamples', 'protectedApprovedSamples', 'updatedSamples', 'candidateSamples', 'variantSamples'] as const) {
    const samples = Array.isArray(value[key]) ? value[key] : [];
    diagnostics[key] = samples.filter(isRecordValue).slice(0, SIMPLE_VIETNAMESE_IMPORT_SAMPLE_LIMIT) as SimpleVietnameseImportSample[];
  }

  return diagnostics;
}

function mergeSimpleVietnameseDiagnostics(
  existingValue: unknown,
  incomingValue: unknown
): SimpleVietnameseImportDiagnostics {
  const existing = normalizeSimpleVietnameseDiagnostics(existingValue);
  const incoming = normalizeSimpleVietnameseDiagnostics(incomingValue);
  return {
    orphanReasonCounts: {
      missing_english_source:
        existing.orphanReasonCounts.missing_english_source + incoming.orphanReasonCounts.missing_english_source,
      missing_workspace_pack_file:
        existing.orphanReasonCounts.missing_workspace_pack_file + incoming.orphanReasonCounts.missing_workspace_pack_file,
    },
    orphanSamples: mergeSampleArrays(existing.orphanSamples, incoming.orphanSamples),
    protectedApprovedSamples: mergeSampleArrays(existing.protectedApprovedSamples, incoming.protectedApprovedSamples),
    updatedSamples: mergeSampleArrays(existing.updatedSamples, incoming.updatedSamples),
    candidateSamples: mergeSampleArrays(existing.candidateSamples, incoming.candidateSamples),
    variantSamples: mergeSampleArrays(existing.variantSamples, incoming.variantSamples),
  };
}

function mergeImportRunSummary(
  existingValue: Record<string, unknown> | null | undefined,
  incomingValue: Record<string, unknown>
): Record<string, unknown> {
  const existing = isRecordValue(existingValue) ? existingValue : {};
  const merged: Record<string, unknown> = { ...existing, ...incomingValue };

  for (const key of [
    'protectedApprovedCount',
    'candidateAddedCount',
    'exactDuplicateSkippedCount',
    'keysWithVariantCount',
    'variantRecordCount',
  ]) {
    if (key in incomingValue || key in existing) {
      merged[key] = asNumber(existing[key]) + asNumber(incomingValue[key]);
    }
  }

  if ('diagnostics' in incomingValue || 'diagnostics' in existing) {
    merged.diagnostics = mergeSimpleVietnameseDiagnostics(existing.diagnostics, incomingValue.diagnostics);
  }

  return merged;
}

export function parseSimpleVietnameseRows(rows: SimpleVietnameseUploadRow[]): {
  receivedCount: number;
  invalidCount: number;
  errorsSample: Array<{ index: number; reason: string }>;
  exactDuplicateSkippedCount: number;
  keysWithVariantCount: number;
  variantRecordCount: number;
  variantSamples: SimpleVietnameseImportSample[];
  records: ParsedSimpleVietnameseRow[];
} {
  const errorsSample: Array<{ index: number; reason: string }> = [];
  const validRows: ParsedSimpleVietnameseRow[] = [];

  rows.forEach((row, index) => {
    const key = normalizeString(row.Key);
    const text = normalizeImportedVietnameseText(row['Translated Text']);
    const instanceIdShort = toHexShort(key);

    if (!key || !instanceIdShort) {
      if (errorsSample.length < 20) {
        errorsSample.push({ index, reason: 'Key is required.' });
      }
      return;
    }

    if (!text) {
      if (errorsSample.length < 20) {
        errorsSample.push({ index, reason: 'Translated Text is required.' });
      }
      return;
    }

    validRows.push({
      index,
      instanceId: toHexDisplay(instanceIdShort),
      instanceIdShort,
      text,
    });
  });

  const dedupedByKey = new Map<string, ParsedSimpleVietnameseRow>();
  for (const row of validRows) {
    dedupedByKey.set(row.instanceId + '|' + row.text, row);
  }
  const dedupedRows = [...dedupedByKey.values()];
  const variantsByInstanceId = new Map<string, ParsedSimpleVietnameseRow[]>();
  for (const row of dedupedRows) {
    const rowsForKey = variantsByInstanceId.get(row.instanceId) ?? [];
    rowsForKey.push(row);
    variantsByInstanceId.set(row.instanceId, rowsForKey);
  }
  const variantGroups = [...variantsByInstanceId.entries()].filter(([, rowsForKey]) => rowsForKey.length > 1);
  const variantSamples = variantGroups.slice(0, SIMPLE_VIETNAMESE_IMPORT_SAMPLE_LIMIT).map(([instanceId, rowsForKey]) => ({
    index: rowsForKey[0]?.index,
    instanceId,
    variantCount: rowsForKey.length,
    variants: rowsForKey.slice(0, 5).map((row) => previewImportedText(row.text)),
  }));

  return {
    receivedCount: rows.length,
    invalidCount: rows.length - validRows.length,
    errorsSample,
    exactDuplicateSkippedCount: validRows.length - dedupedRows.length,
    keysWithVariantCount: variantGroups.length,
    variantRecordCount: variantGroups.reduce((sum, [, rowsForKey]) => sum + rowsForKey.length, 0),
    variantSamples,
    records: dedupedRows,
  };
}

export async function ingestSimpleVietnameseTranslations(
  rows: SimpleVietnameseUploadRow[],
  options: SimpleVietnameseUploadOptions = {}
): Promise<SimpleVietnameseUploadResult> {
  const parsed = parseSimpleVietnameseRows(rows);
  const importRunId = normalizeImportRunId(options.importRunId);
  const diagnostics = createSimpleVietnameseImportDiagnostics();
  diagnostics.variantSamples = parsed.variantSamples;

  if (parsed.receivedCount === 0 || (parsed.records.length === 0 && parsed.invalidCount > 0)) {
    return {
      receivedCount: parsed.receivedCount,
      processedCount: 0,
      targetInsertedCount: 0,
      targetUpdatedCount: 0,
      targetUnchangedCount: 0,
      protectedApprovedCount: 0,
      candidateAddedCount: 0,
      matchedSourceCount: 0,
      orphanCount: parsed.records.length,
      invalidCount: parsed.invalidCount,
      errorsSample: parsed.errorsSample,
      exactDuplicateSkippedCount: parsed.exactDuplicateSkippedCount,
      keysWithVariantCount: parsed.keysWithVariantCount,
      variantRecordCount: parsed.variantRecordCount,
      diagnostics,
    };
  }

  if (parsed.records.length === 0) {
    return {
      receivedCount: parsed.receivedCount,
      processedCount: 0,
      targetInsertedCount: 0,
      targetUpdatedCount: 0,
      targetUnchangedCount: 0,
      protectedApprovedCount: 0,
      candidateAddedCount: 0,
      matchedSourceCount: 0,
      orphanCount: 0,
      invalidCount: parsed.invalidCount,
      errorsSample: parsed.errorsSample,
      exactDuplicateSkippedCount: parsed.exactDuplicateSkippedCount,
      keysWithVariantCount: parsed.keysWithVariantCount,
      variantRecordCount: parsed.variantRecordCount,
      diagnostics,
    };
  }

  let targetInsertedCount = 0;
  let targetUpdatedCount = 0;
  let targetUnchangedCount = 0;
  let protectedApprovedCount = 0;
  let candidateAddedCount = 0;
  let matchedSourceCount = 0;
  let orphanCount = 0;
  const errorsSample = [...parsed.errorsSample];

  try {
    await ensureSourceImportRun({
      id: importRunId,
      sourceKind: 'translation_target',
      mode: options.mode ?? 'merge_only',
      scopeKey: 'vietnamese-simple:target',
      receivedCount: rows.length,
      processedCount: parsed.records.length,
      summary: {
        chunkIndex: options.chunkIndex ?? null,
        totalChunks: options.totalChunks ?? null,
      },
    });

    const recordsByInstanceId = new Map<string, ParsedSimpleVietnameseRow[]>();
    for (const record of parsed.records) {
      const arr = recordsByInstanceId.get(record.instanceId) ?? [];
      arr.push(record);
      recordsByInstanceId.set(record.instanceId, arr);
    }

    const instanceIds = [...recordsByInstanceId.keys()];

    const sourceRows = await db
      .select({
        id: lot51StringSources.id,
        instanceId: lot51StringSources.instanceId,
        instanceIdShort: lot51StringSources.instanceIdShort,
        pack: lot51StringSources.pack,
        lang: lot51StringSources.lang,
        value: lot51StringSources.value,
        contentHash: lot51StringSources.contentHash,
      })
      .from(lot51StringSources)
      .where(
        and(
          inArray(lot51StringSources.instanceId, instanceIds),
          inArray(lot51StringSources.lang, getLocaleQueryValues(DEFAULT_LOCALE_NAME)),
          eq(lot51StringSources.sourceLifecycle, 'active')
        )
      );
    const canonicalSourceRows = dedupeEnglishSourceRows(sourceRows);

    await ensureDefaultWorkspaceAssignment();
    const [vanillaProject] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.key, DEFAULT_PROJECT_KEY))
      .limit(1);

    if (!vanillaProject) {
      throw new DatabaseError('Default vanilla workspace project was not found.');
    }

    const sourceRowsByKey = new Map<string, typeof sourceRows>();
    for (const source of canonicalSourceRows) {
      const bucket = sourceRowsByKey.get(source.instanceId) ?? [];
      bucket.push(source);
      sourceRowsByKey.set(source.instanceId, bucket);
    }

    const sourcePacks = [...new Set(canonicalSourceRows.map((row) => normalizePackTag(row.pack)).filter(Boolean))];
    const fileRows = sourcePacks.length > 0
      ? await db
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
              inArray(projectFiles.sourceScopeKey, sourcePacks)
            )
          )
      : [];
    const fileByPack = new Map(fileRows.map((row) => [row.sourceScopeKey, row]));

    const now = new Date();
    const upsertTargets: Array<TranslationInsert & { allRecords: ParsedSimpleVietnameseRow[] }> = [];

    for (const [instanceId, records] of recordsByInstanceId.entries()) {
      const matches = sourceRowsByKey.get(instanceId) ?? [];

      if (matches.length === 0) {
        orphanCount += 1;
        diagnostics.orphanReasonCounts.missing_english_source += 1;
        pushSimpleVietnameseSample(diagnostics.orphanSamples, {
          index: records[0].index,
          instanceId,
          reason: 'missing_english_source',
          message: `No English source row found for key ${instanceId}.`,
          importedText: previewImportedText(records.at(-1)?.text),
        });
        if (errorsSample.length < 20) {
          errorsSample.push({
            index: records[0].index,
            reason: `No English source row found for key ${instanceId}.`,
          });
        }
        continue;
      }

      for (const source of matches) {
        const pack = normalizePackTag(source.pack) || source.pack;
        const file = fileByPack.get(pack);

        if (!file) {
          orphanCount += 1;
          diagnostics.orphanReasonCounts.missing_workspace_pack_file += 1;
          pushSimpleVietnameseSample(diagnostics.orphanSamples, {
            index: records[0].index,
            instanceId,
            pack,
            reason: 'missing_workspace_pack_file',
            message: `No vanilla workspace file exists for ${instanceId}/${pack}.`,
            importedText: previewImportedText(records.at(-1)?.text),
          });
          if (errorsSample.length < 20) {
            errorsSample.push({
              index: records[0].index,
              reason: `No vanilla workspace file exists for ${instanceId}/${pack}.`,
            });
          }
          continue;
        }

        matchedSourceCount += 1;
        const lastRecord = records[records.length - 1];
        upsertTargets.push({
          sourceId: source.id,
          entryKey: source.instanceId,
          entryPack: pack,
          targetLocale: TARGET_LOCALE_NAME,
          sourceContentHashAtLastEdit: source.contentHash,
          sourceTextAtLastReview: source.value,
          instanceId: source.instanceId,
          projectId: vanillaProject.id,
          fileId: file.id,
          dlcTag: pack,
          sourceScopeKind: 'pack' as const,
          sourceScopeKey: pack,
          sourceLabel: file.title,
          categoryTag: null,
          stringKey: source.instanceId,
          englishText: source.value,
          vietnameseText: lastRecord.text,
          status: 'needs_review' as const,
          version: 1,
          lastEditedBy: 'vietnamese-simple-import',
          lastEditedAt: now,
          lastTargetImportRunId: importRunId,
          lastTargetImportState: 'new',
          lastTargetImportedAt: now,
          updatedAt: now,
          allRecords: records,
        });
      }
    }

    if (upsertTargets.length === 0) {
      await updateSourceImportRunSummary(importRunId, {
        orphanCount,
        summary: {
          chunkIndex: options.chunkIndex ?? null,
          totalChunks: options.totalChunks ?? null,
          targetImportMode: options.mode ?? 'merge_only',
          exactDuplicateSkippedCount: parsed.exactDuplicateSkippedCount,
          keysWithVariantCount: parsed.keysWithVariantCount,
          variantRecordCount: parsed.variantRecordCount,
          diagnostics,
        },
      });
      return {
        receivedCount: parsed.receivedCount,
        processedCount: parsed.records.length,
        targetInsertedCount,
        targetUpdatedCount,
        targetUnchangedCount,
        protectedApprovedCount,
        candidateAddedCount,
        matchedSourceCount,
        orphanCount,
        invalidCount: parsed.invalidCount,
        errorsSample,
        exactDuplicateSkippedCount: parsed.exactDuplicateSkippedCount,
        keysWithVariantCount: parsed.keysWithVariantCount,
        variantRecordCount: parsed.variantRecordCount,
        diagnostics,
      };
    }

    const upsertSourceIds = upsertTargets
      .map((row) => row.sourceId)
      .filter((value): value is string => typeof value === 'string');
    const upsertFileIds = upsertTargets
      .map((row) => row.fileId)
      .filter((value): value is string => typeof value === 'string');
    const upsertInstanceIds = [...new Set(upsertTargets.map((row) => row.instanceId))];
    const upsertScopeKeys = [
      ...new Set(upsertTargets.map((row) => row.sourceScopeKey).filter((value): value is string => typeof value === 'string')),
    ];

    await db.transaction(async (tx) => {
      const existingTargets = await tx
        .select({
          id: translations.id,
          sourceId: translations.sourceId,
          fileId: translations.fileId,
          targetLocale: translations.targetLocale,
          instanceId: translations.instanceId,
          sourceScopeKind: translations.sourceScopeKind,
          sourceScopeKey: translations.sourceScopeKey,
          vietnameseText: translations.vietnameseText,
          status: translations.status,
        })
        .from(translations)
        .where(
          and(
            eq(translations.targetLocale, TARGET_LOCALE_NAME),
            inArray(translations.fileId, upsertFileIds),
            or(
              inArray(translations.sourceId, upsertSourceIds),
              and(
                inArray(translations.instanceId, upsertInstanceIds),
                eq(translations.sourceScopeKind, 'pack'),
                inArray(translations.sourceScopeKey, upsertScopeKeys)
              )!
            )!
          )
        );
      const existingTargetBySourceKey = new Map(
        existingTargets.map((row) => [`${row.sourceId}|${row.fileId}|${row.targetLocale}`, row])
      );
      const existingTargetByWorkspaceKey = new Map(
        existingTargets.map((row) => [
          `${row.instanceId}|${row.sourceScopeKind}|${row.sourceScopeKey}|${row.fileId}|${row.targetLocale}`,
          row,
        ])
      );

      const finalUpsertTargets: TranslationInsert[] = [];
      const updatedExistingTargets: Array<{
        id: number;
        sourceId: string | null;
        fileId: string | null;
        version: number;
        vietnameseText: string;
      }> = [];
      const suggestionRecordsByTargetKey = new Map<string, ParsedSimpleVietnameseRow[]>();
      const suggestionRecordsByTranslationId = new Map<number, ParsedSimpleVietnameseRow[]>();

      for (const row of upsertTargets) {
        const targetKey = `${row.sourceId}|${row.fileId}|${row.targetLocale}`;
        const workspaceKey = `${row.instanceId}|${row.sourceScopeKind}|${row.sourceScopeKey}|${row.fileId}|${row.targetLocale}`;
        const existing = existingTargetBySourceKey.get(targetKey) ?? existingTargetByWorkspaceKey.get(workspaceKey);

        if (existing) {
          const currentTextKey = normalizeSuggestionTextKey(existing.vietnameseText);
          const incomingTextKey = normalizeSuggestionTextKey(row.vietnameseText);
          if (currentTextKey === incomingTextKey) {
            targetUnchangedCount += 1;
            await tx
              .update(translations)
              .set({
                lastTargetImportRunId: importRunId,
                lastTargetImportState: 'unchanged',
                lastTargetImportedAt: now,
              })
              .where(eq(translations.id, existing.id));
            continue;
          }

          if (isProtectedStatus(existing.status)) {
            protectedApprovedCount += 1;
            candidateAddedCount += 1;
            suggestionRecordsByTranslationId.set(existing.id, row.allRecords);
            pushSimpleVietnameseSample(diagnostics.protectedApprovedSamples, {
              translationId: existing.id,
              instanceId: row.instanceId,
              pack: row.sourceScopeKey,
              existingText: previewImportedText(existing.vietnameseText),
              importedText: previewImportedText(row.vietnameseText),
              message: 'Approved translation preserved; imported text added as a candidate.',
            });
            pushSimpleVietnameseSample(diagnostics.candidateSamples, {
              translationId: existing.id,
              instanceId: row.instanceId,
              pack: row.sourceScopeKey,
              importedText: previewImportedText(row.vietnameseText),
              message: 'Candidate added for approved translation.',
            });
            await tx
              .update(translations)
              .set({
                lastTargetImportRunId: importRunId,
                lastTargetImportState: 'candidate_added',
                lastTargetImportedAt: now,
              })
              .where(eq(translations.id, existing.id));
            continue;
          }

          targetUpdatedCount += 1;
          suggestionRecordsByTranslationId.set(existing.id, row.allRecords);
          pushSimpleVietnameseSample(diagnostics.updatedSamples, {
            translationId: existing.id,
            instanceId: row.instanceId,
            pack: row.sourceScopeKey,
            previousText: previewImportedText(existing.vietnameseText),
            importedText: previewImportedText(row.vietnameseText),
            message: 'Existing needs-review translation updated from import.',
          });
          pushSimpleVietnameseSample(diagnostics.candidateSamples, {
            translationId: existing.id,
            instanceId: row.instanceId,
            pack: row.sourceScopeKey,
            importedText: previewImportedText(row.vietnameseText),
            message: 'Human import candidate attached to updated translation.',
          });
          const [updatedTarget] = await tx
            .update(translations)
            .set({
              sourceId: row.sourceId,
              entryKey: row.entryKey,
              entryPack: row.entryPack,
              targetLocale: row.targetLocale,
              sourceContentHashAtLastEdit: row.sourceContentHashAtLastEdit,
              sourceTextAtLastReview: row.sourceTextAtLastReview,
              projectId: row.projectId,
              fileId: row.fileId,
              dlcTag: row.dlcTag,
              sourceScopeKind: row.sourceScopeKind,
              sourceScopeKey: row.sourceScopeKey,
              sourceLabel: row.sourceLabel,
              categoryTag: row.categoryTag,
              stringKey: row.stringKey,
              englishText: row.englishText,
              vietnameseText: row.vietnameseText,
              status: 'needs_review',
              candidateScores: null,
              confidenceScore: null,
              evaluationReason: null,
              evaluatedAt: null,
              version: sql`${translations.version} + 1`,
              lastEditedBy: 'vietnamese-simple-import',
              lastEditedAt: now,
              lastTargetImportRunId: importRunId,
              lastTargetImportState: 'changed',
              lastTargetImportedAt: now,
              updatedAt: now,
            })
            .where(eq(translations.id, existing.id))
            .returning({
              id: translations.id,
              sourceId: translations.sourceId,
              fileId: translations.fileId,
              version: translations.version,
              vietnameseText: translations.vietnameseText,
            });

          if (updatedTarget) {
            updatedExistingTargets.push(updatedTarget);
            suggestionRecordsByTranslationId.set(updatedTarget.id, row.allRecords);
          }
        } else {
          targetInsertedCount += 1;
          const dbRow = { ...row };
          delete (dbRow as { allRecords?: unknown }).allRecords;
          finalUpsertTargets.push(dbRow);
          suggestionRecordsByTargetKey.set(targetKey, row.allRecords);
        }
      }

      const insertedTargets =
        finalUpsertTargets.length > 0
          ? await tx
              .insert(translations)
              .values(finalUpsertTargets)
              .onConflictDoUpdate({
                target: [
                  translations.instanceId,
                  translations.sourceScopeKind,
                  translations.sourceScopeKey,
                  translations.fileId,
                ],
                set: {
                  sourceId: sql`excluded.source_id`,
                  entryKey: sql`excluded.entry_key`,
                  entryPack: sql`excluded.entry_pack`,
                  targetLocale: sql`excluded.target_locale`,
                  instanceId: sql`excluded.instance_id`,
                  dlcTag: sql`excluded.dlc_tag`,
                  sourceScopeKind: sql`excluded.source_scope_kind`,
                  sourceScopeKey: sql`excluded.source_scope_key`,
                  sourceLabel: sql`excluded.source_label`,
                  stringKey: sql`excluded.string_key`,
                  englishText: sql`excluded.english_text`,
                  vietnameseText: sql`excluded.vietnamese_text`,
                  sourceContentHashAtLastEdit: sql`excluded.source_content_hash_at_last_edit`,
                  sourceTextAtLastReview: sql`excluded.source_text_at_last_review`,
                  status: 'needs_review',
                  candidateScores: null,
                  confidenceScore: null,
                  evaluationReason: null,
                  evaluatedAt: null,
                  version: sql`${translations.version} + 1`,
                  lastEditedBy: 'vietnamese-simple-import',
                  lastEditedAt: sql`excluded.last_edited_at`,
                  lastTargetImportRunId: sql`excluded.last_target_import_run_id`,
                  lastTargetImportState: 'changed',
                  lastTargetImportedAt: sql`excluded.last_target_imported_at`,
                  updatedAt: sql`excluded.updated_at`,
                },
              })
              .returning({
                id: translations.id,
                sourceId: translations.sourceId,
                fileId: translations.fileId,
                version: translations.version,
                vietnameseText: translations.vietnameseText,
              })
          : [];
      const translationsForVersions = [...updatedExistingTargets, ...insertedTargets];

      if (translationsForVersions.length > 0) {
        await tx
          .insert(translationVersions)
          .values(
            translationsForVersions.map((target) => ({
              translationId: target.id,
              version: target.version,
              vietnameseText: target.vietnameseText,
              editedBy: 'vietnamese-simple-import',
              editSource: 'vietnamese_simple_import',
              createdAt: now,
            }))
          )
          .onConflictDoNothing();

        for (const target of translationsForVersions) {
          const records = suggestionRecordsByTargetKey.get(
            `${target.sourceId}|${target.fileId}|${TARGET_LOCALE_NAME}`
          );

          if (records) {
            suggestionRecordsByTranslationId.set(target.id, records);
          }
        }
      }

      const suggestionsToInsert: Array<{
        translationId: number;
        suggestedText: string;
        source: 'human';
        status: 'ready';
        errorMessage: null;
        completedAt: Date;
        createdBy: string;
        createdAt: Date;
        updatedAt: Date;
      }> = [];

      for (const [translationId, records] of suggestionRecordsByTranslationId.entries()) {
        const seenSuggestionTexts = new Set<string>();

        for (const record of records) {
          const normalizedTextKey = normalizeSuggestionTextKey(record.text);
          if (!normalizedTextKey || seenSuggestionTexts.has(normalizedTextKey)) {
            continue;
          }

          seenSuggestionTexts.add(normalizedTextKey);
          suggestionsToInsert.push({
            translationId,
            suggestedText: record.text,
            source: 'human' as const,
            status: 'ready' as const,
            errorMessage: null,
            completedAt: now,
            createdBy: getImportSuggestionCreatedBy(record.text, 'vietnamese-simple-import'),
            createdAt: now,
            updatedAt: now,
          });
        }
      }

      if (suggestionsToInsert.length > 0) {
        const translationIds = [...new Set(suggestionsToInsert.map((suggestion) => suggestion.translationId))];
        const existingSuggestions = await tx
          .select({
            translationId: translationSuggestions.translationId,
            suggestedText: translationSuggestions.suggestedText,
          })
          .from(translationSuggestions)
          .where(
            and(
              inArray(translationSuggestions.translationId, translationIds),
              eq(translationSuggestions.source, 'human')
            )
          );
        const existingKeys = new Set(
          existingSuggestions.map(
            (suggestion) =>
              `${suggestion.translationId}|${normalizeSuggestionTextKey(suggestion.suggestedText)}`
          )
        );
        const newSuggestions = suggestionsToInsert.filter(
          (suggestion) =>
            !existingKeys.has(
              `${suggestion.translationId}|${normalizeSuggestionTextKey(suggestion.suggestedText)}`
            )
        );

        if (newSuggestions.length > 0) {
          const chunks = [];
          for (let i = 0; i < newSuggestions.length; i += 500) {
            chunks.push(newSuggestions.slice(i, i + 500));
          }
          for (const chunk of chunks) {
            await tx.insert(translationSuggestions).values(chunk).onConflictDoNothing();
          }
        }
      }
    });

    await updateSourceImportRunSummary(importRunId, {
      insertedCount: targetInsertedCount,
      changedCount: targetUpdatedCount + candidateAddedCount,
      unchangedCount: targetUnchangedCount,
      orphanCount,
      summary: {
        chunkIndex: options.chunkIndex ?? null,
        totalChunks: options.totalChunks ?? null,
        protectedApprovedCount,
        candidateAddedCount,
        targetImportMode: options.mode ?? 'merge_only',
        exactDuplicateSkippedCount: parsed.exactDuplicateSkippedCount,
        keysWithVariantCount: parsed.keysWithVariantCount,
        variantRecordCount: parsed.variantRecordCount,
        diagnostics,
      },
    });

    return {
      receivedCount: parsed.receivedCount,
      processedCount: parsed.records.length,
      targetInsertedCount,
      targetUpdatedCount,
      targetUnchangedCount,
      protectedApprovedCount,
      candidateAddedCount,
      matchedSourceCount,
      orphanCount,
      invalidCount: parsed.invalidCount,
      errorsSample,
      exactDuplicateSkippedCount: parsed.exactDuplicateSkippedCount,
      keysWithVariantCount: parsed.keysWithVariantCount,
      variantRecordCount: parsed.variantRecordCount,
      diagnostics,
    };
  } catch (error) {
    throw new DatabaseError('Failed to ingest simple Vietnamese translations', error);
  }
}
